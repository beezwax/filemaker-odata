import type { FileMakerCredentials } from "./credentials";

export type ResponseType = "json" | "text" | "arraybuffer";

export interface RequestOptions {
  headers?: Record<string, string>;
  responseType?: ResponseType;
}

// Why a request failed, as far as we can tell:
//   - "not-connected": the connection could not be made, so the request never
//     reached the server.
//   - "interrupted": the connection failed after the request may have been
//     sent, including while the response was still arriving.
//   - "response": the server, or a proxy in front of it, answered with an
//     error status.
//   - "other": anything else, such as a cancelled request.
export type RequestFailure =
  | "not-connected"
  | "interrupted"
  | "response"
  | "other";

export interface RequestErrorDetails {
  // HTTP status, when the server (or a proxy in front of it) responded.
  status?: number;
  // Lowercased Content-Type of the error response, when it had one. Only this
  // header is kept: the others may hold secrets, such as Set-Cookie, and
  // errors are often logged or serialized.
  contentType?: string;
  // Defaults to "other".
  failure?: RequestFailure;
}

export class RequestError extends Error {
  data?: unknown;
  status?: number;
  contentType?: string;
  failure: RequestFailure;

  constructor(message: string, data?: unknown, details?: RequestErrorDetails) {
    super(message);
    this.name = "RequestError";
    this.data = data;
    this.status = details?.status;
    this.contentType = details?.contentType;
    this.failure = details?.failure ?? "other";
  }
}

export class RequestTimeoutError extends RequestError {
  readonly timeout: number;

  constructor(timeout: number) {
    super(`Request timed out after ${timeout} ms`, undefined, {
      failure: "interrupted",
    });
    this.name = "RequestTimeoutError";
    this.timeout = timeout;
  }
}

export const isRequestError = (error: unknown): error is RequestError =>
  error instanceof RequestError;

export const isRequestTimeoutError = (
  error: unknown,
): error is RequestTimeoutError => error instanceof RequestTimeoutError;

// Response headers, with lowercase names.
export type IResponseHeaders = Record<string, string>;

export interface IResponse<T> {
  data: T;
  headers: IResponseHeaders;
}

export interface IRequest {
  get<T>(url: string, options?: RequestOptions): Promise<IResponse<T>>;
  post<T>(
    url: string,
    params: string | Record<string, unknown> | null,
    options?: RequestOptions,
  ): Promise<IResponse<T>>;
}

type PlainObject = Record<string, unknown>;

const isPlainObject = (val: unknown): val is PlainObject =>
  typeof val === "object" &&
  val !== null &&
  !Array.isArray(val) &&
  Object.getPrototypeOf(val) === Object.prototype;

// Recursively merges plain-object properties, mirroring lodash.merge behaviour:
// source wins on scalar/array conflicts; undefined source values are skipped.
export const mergeDeep = (
  target: PlainObject,
  source: PlainObject,
): PlainObject => {
  const result: PlainObject = { ...target };
  for (const key of Object.keys(source)) {
    const srcVal = source[key];
    if (srcVal === undefined) continue;
    const tgtVal = result[key];
    result[key] =
      isPlainObject(tgtVal) && isPlainObject(srcVal)
        ? mergeDeep(tgtVal, srcVal)
        : srcVal;
  }
  return result;
};

// Errors raised before a connection was made. Node's fetch (undici) puts the
// code on `error.cause`.
const NOT_CONNECTED_CODES = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
]);

// Connections that failed once the request may have been sent.
const INTERRUPTED_CODES = new Set([
  "ECONNRESET",
  "ECONNABORTED",
  "ETIMEDOUT",
  "EPIPE",
  "UND_ERR_SOCKET",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
]);

// The first known error code in the error or its chain of causes.
const knownCodeOf = (error: unknown): string | undefined => {
  const seen = new Set<unknown>();
  let current = error;
  while (typeof current === "object" && current !== null) {
    if (seen.has(current)) return undefined;
    seen.add(current);
    const { code, cause } = current as { code?: unknown; cause?: unknown };
    if (
      typeof code === "string" &&
      (NOT_CONNECTED_CODES.has(code) || INTERRUPTED_CODES.has(code))
    )
      return code;
    current = cause;
  }
  return undefined;
};

// Classifies an error fetch rejected with, before any response arrived.
const failureOf = (error: unknown): RequestFailure => {
  const code = knownCodeOf(error);
  if (code !== undefined)
    return NOT_CONNECTED_CODES.has(code) ? "not-connected" : "interrupted";
  // fetch rejects with a TypeError for network failures. Browsers report
  // every one of them that way, with no code, so we cannot tell whether the
  // request was sent. An aborted request is a DOMException, so it is "other".
  if (error instanceof TypeError) return "interrupted";
  return "other";
};

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

const headersOf = (headers: Headers): IResponseHeaders => {
  const result: IResponseHeaders = {};
  headers.forEach((value, name) => {
    result[name.toLowerCase()] = value;
  });
  return result;
};

const decodeText = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

// Parses JSON, keeping the raw text when it is empty or does not parse.
const parseJson = (text: string): unknown => {
  if (text === "") return text;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

// Just enough of Node's Buffer. The package has no Node types.
interface NodeBuffer {
  from(buffer: ArrayBufferLike, byteOffset: number, length: number): Uint8Array;
}

// Like axios: a Node Buffer in Node, an ArrayBuffer in browsers. `bytes` is
// the exact size of the body (see `concat`), so neither copies it.
const binary = (bytes: Uint8Array) => {
  const { Buffer } = globalThis as { Buffer?: NodeBuffer };
  return Buffer
    ? Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    : bytes.buffer;
};

const decode = (bytes: Uint8Array, responseType: ResponseType = "json") => {
  if (responseType === "arraybuffer") return binary(bytes);
  const text = decodeText(bytes);
  return responseType === "text" ? text : parseJson(text);
};

const concat = (chunks: Uint8Array[]) => {
  const bytes = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0));
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
};

// Fails a request with RequestTimeoutError when no response data is received
// for `ms` ms. fetch has no inactivity limit of its own, so we keep a timer
// that aborts the request. It counts from the moment the request is sent
// (upload time included) and restarts on every body chunk received. FileMaker
// request bodies are small.
const watchInactivity = (ms: number) => {
  const controller = new AbortController();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const restart = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, ms);
  };
  restart();

  // Rejects when the timer fires. Real fetch also errors the body stream on
  // abort, but a body we race against this cannot hang either way.
  const aborted = new Promise<never>((_resolve, reject) =>
    controller.signal.addEventListener("abort", () => reject(new Error()), {
      once: true,
    }),
  );
  aborted.catch(() => undefined);

  return {
    signal: controller.signal,
    restart,
    race: <T>(promise: Promise<T>) => Promise.race([promise, aborted]),
    get timedOut() {
      return timedOut;
    },
    stop: () => clearTimeout(timer),
  };
};

type Watch = ReturnType<typeof watchInactivity>;

// Reads the body chunk by chunk, so each chunk can restart the timer. The
// result owns its whole ArrayBuffer.
const readBody = async (response: Response, watch?: Watch) => {
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const read = reader.read();
      const { done, value } = await (watch ? watch.race(read) : read);
      if (done) return concat(chunks);
      chunks.push(value);
      watch?.restart();
    }
  } catch (error) {
    reader.cancel().catch(() => undefined);
    throw error;
  }
};

// The error for a non-2xx response. Only the Content-Type header is kept.
const responseError = (response: Response, bytes?: Uint8Array) => {
  const contentType = response.headers.get("content-type")?.toLowerCase();
  let data: unknown;
  if (bytes) {
    const text = decodeText(bytes);
    data = contentType?.includes("json") ? parseJson(text) : text;
  }
  return new RequestError(
    `Request failed with status code ${response.status}`,
    data,
    { status: response.status, contentType, failure: "response" },
  );
};

// Sets each of `source`'s headers on `target`, replacing any header of the
// same name in another case.
const setHeaders = (
  target: Record<string, string>,
  source: Record<string, string>,
) => {
  for (const [name, value] of Object.entries(source)) {
    for (const key of Object.keys(target))
      if (key.toLowerCase() === name.toLowerCase()) delete target[key];
    target[name] = value;
  }
  return target;
};

const hasHeader = (headers: Record<string, string>, name: string) =>
  Object.keys(headers).some((key) => key.toLowerCase() === name);

// The Accept header axios sent by default. fetch would send `*/*`.
const DEFAULT_ACCEPT = "application/json, text/plain, */*";

/**
 * An IRequest implementation using the global `fetch`
 */
export class Request implements IRequest {
  private credentials: FileMakerCredentials;
  private agent?: unknown;
  private timeout?: number;

  // `agent` is an undici dispatcher (Node only), passed to fetch as
  // `dispatcher`.
  constructor(
    credentials: FileMakerCredentials,
    agent?: unknown,
    timeout?: number,
  ) {
    this.credentials = credentials;
    this.agent = agent;
    this.timeout = timeout;
  }

  private init(
    method: "GET" | "POST",
    options: RequestOptions | undefined,
    params: string | Record<string, unknown> | null,
  ) {
    // The credentials' headers win over the caller's.
    const headers = setHeaders(
      { ...options?.headers },
      this.credentials.authorizationHeaders,
    );
    if (!hasHeader(headers, "accept")) headers.Accept = DEFAULT_ACCEPT;
    const init: RequestInit & { dispatcher?: unknown } = { method, headers };
    if (typeof params === "string") init.body = params;
    else if (params !== null) {
      init.body = JSON.stringify(params);
      if (!hasHeader(headers, "content-type"))
        headers["Content-Type"] = "application/json";
    }
    if (this.agent !== undefined) init.dispatcher = this.agent;
    return init;
  }

  private async send<T>(
    url: string,
    init: RequestInit,
    responseType: ResponseType | undefined,
  ): Promise<IResponse<T>> {
    const watch =
      this.timeout === undefined ? undefined : watchInactivity(this.timeout);
    try {
      return await this.fetch<T>(
        url,
        watch ? { ...init, signal: watch.signal } : init,
        responseType,
        watch,
      );
    } catch (error) {
      // Our timer aborting the request surfaces as some other error.
      if (watch?.timedOut) throw new RequestTimeoutError(this.timeout!);
      throw error;
    } finally {
      watch?.stop();
    }
  }

  private async fetch<T>(
    url: string,
    init: RequestInit,
    responseType: ResponseType | undefined,
    watch: Watch | undefined,
  ): Promise<IResponse<T>> {
    let response: Response;
    try {
      response = await globalThis.fetch(url, init);
    } catch (error) {
      throw new RequestError(messageOf(error), undefined, {
        failure: failureOf(error),
      });
    }

    let bytes: Uint8Array;
    try {
      bytes = await readBody(response, watch);
    } catch (error) {
      // The connection dropped while the body was arriving (undici reports
      // "terminated"). For an error status the status is what matters.
      if (!response.ok) throw responseError(response);
      throw new RequestError(messageOf(error), undefined, {
        failure: "interrupted",
      });
    }

    if (!response.ok) throw responseError(response, bytes);
    return {
      data: decode(bytes, responseType) as T,
      headers: headersOf(response.headers),
    };
  }

  async get<T>(url: string, options?: RequestOptions) {
    return this.send<T>(
      url,
      this.init("GET", options, null),
      options?.responseType,
    );
  }

  async post<T>(
    url: string,
    params: string | Record<string, unknown> | null,
    options?: RequestOptions,
  ) {
    return this.send<T>(
      url,
      this.init("POST", options, params),
      options?.responseType,
    );
  }
}
