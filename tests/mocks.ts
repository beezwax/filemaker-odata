import { vi } from "vitest";
import { FileMaker, NullLogger } from "../src/index";
import type {
  IRequest,
  IResponse,
  IResponseHeaders,
  RequestOptions,
} from "../src/request";

// Lets queued work (p-limit starts it asynchronously) run before asserting.
export const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

type Resolve = (response: Response) => void;
type Reject = (error: unknown) => void;

// A Response with a JSON body and a JSON content type.
export const jsonResponse = (
  data: unknown,
  init: { status?: number; headers?: Record<string, string> } = {},
) =>
  new Response(JSON.stringify(data), {
    status: init.status,
    headers: { "Content-Type": "application/json", ...init.headers },
  });

// A Response whose body the test writes chunk by chunk, or fails. Given to a
// `pendingFetch` call that has a signal, its body errors when the signal
// aborts, as real fetch's does.
export const streamingResponse = (init?: ResponseInit) => {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start: (c) => {
      controller = c;
    },
  });
  return {
    response: new Response(body, init),
    push: (text: string) => controller.enqueue(new TextEncoder().encode(text)),
    close: () => controller.close(),
    error: (error: unknown) => controller.error(error),
  };
};

// The fetch rejection for a network failure in Node: a TypeError whose cause
// carries the error code.
export const fetchFailure = (code: string, message = `connect ${code}`) =>
  new TypeError("fetch failed", {
    cause: Object.assign(new Error(message), { code }),
  });

// `response` with a body that errors with the signal's reason when it aborts,
// as real fetch's body does.
const abortable = (response: Response, signal: AbortSignal) => {
  if (!response.body) return response;
  const reader = response.body.getReader();
  const body = new ReadableStream<Uint8Array>({
    start: (controller) => {
      signal.addEventListener(
        "abort",
        () => {
          controller.error(signal.reason);
          reader.cancel(signal.reason).catch(() => undefined);
        },
        { once: true },
      );
    },
    pull: async (controller) => {
      try {
        const { done, value } = await reader.read();
        if (signal.aborted) return;
        if (done) controller.close();
        else controller.enqueue(value);
      } catch (error) {
        if (!signal.aborted) controller.error(error);
      }
    },
    cancel: (reason) => reader.cancel(reason),
  });
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
};

type FetchSpy = { mock: { calls: unknown[][] } };

// The RequestInit fetch received on its first call.
export const configOf = (spy: FetchSpy) =>
  (spy.mock.calls[0]![1] ?? {}) as RequestInit & { dispatcher?: unknown };

type PendingCall = {
  method: "GET" | "POST";
  url: string;
  init: RequestInit;
  resolve: Resolve;
  reject: Reject;
};

// What a call sent, without the handles that settle it.
export const sent = ({ url, init }: PendingCall) => [url, init];

// Replaces fetch with calls that stay pending until the test resolves (or
// rejects) them. `calls` holds every call in order; `get()` and `post()` are
// the calls of that method, in order. A call whose init carries a signal
// rejects with the signal's reason when it aborts, and errors the body of the
// response it resolved with, as real fetch does.
export const pendingFetch = () => {
  const calls: PendingCall[] = [];

  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(
    (input, init = {}) =>
      new Promise<Response>((resolve, reject) => {
        const { signal } = init;
        calls.push({
          method: init.method === "POST" ? "POST" : "GET",
          url: String(input),
          init,
          resolve: (response) =>
            resolve(signal ? abortable(response, signal) : response),
          reject,
        });
        signal?.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        });
      }),
  );

  return {
    fetch,
    calls,
    get: () => calls.filter((call) => call.method === "GET"),
    post: () => calls.filter((call) => call.method === "POST"),
  };
};

// The test tsconfig has no Node types; tests run in Node, where Buffer exists.
export const NodeBuffer = (
  globalThis as unknown as {
    Buffer: {
      from(text: string): Uint8Array;
      isBuffer(value: unknown): boolean;
    };
  }
).Buffer;

type GetMock =
  | { kind: "response"; response: IResponse<unknown> }
  | { kind: "error"; error: Error };

export class MockRequest implements IRequest {
  private getMocks: Record<string, GetMock> = {};

  private postMocks: Record<string, IResponse<unknown>> = {};

  private getGate: Promise<void> | undefined;

  // Every request made, in order, with the response it was answered with
  // (none when the mock was an error).
  private calls: {
    response?: IResponse<unknown>;
    request: {
      type: "GET" | "POST";
      url: string;
      options?: RequestOptions;
      params?: unknown;
      headers?: IResponseHeaders;
    };
  }[] = [];

  mock<T>({
    type,
    url,
    data,
    headers,
  }: {
    type: "GET" | "POST";
    url: string;
    data: T;
    headers?: IResponseHeaders;
  }) {
    const response = { data, headers: headers ?? {} };

    if (type === "GET") this.getMocks[url] = { kind: "response", response };
    else this.postMocks[url] = response;
  }

  mockGetError(url: string, error: Error) {
    this.getMocks[url] = { kind: "error", error };
  }

  // Keeps every GET pending until the returned function is called. Requests
  // are still recorded the moment they are made.
  holdGets() {
    let release = () => {};
    this.getGate = new Promise<void>((resolve) => {
      release = () => {
        this.getGate = undefined;
        resolve();
      };
    });
    return release;
  }

  async get<T>(url: string, options?: RequestOptions) {
    const mock = this.getMocks[url];

    if (mock === undefined)
      throw new Error(`Could not find mock GET request: "${url}"`);

    // Store response for latest inspection if needed by tests
    this.calls.push({
      response: mock.kind === "response" ? mock.response : undefined,
      request: { type: "GET", url, options },
    });

    if (this.getGate !== undefined) await this.getGate;

    if (mock.kind === "error") throw mock.error;

    return mock.response as IResponse<T>;
  }

  latestRequest() {
    return this.calls.at(-1)?.request;
  }

  requestCount(url: string) {
    return this.calls.filter(({ request }) => request.url === url).length;
  }

  async post<T>(
    url: string,
    params: string | Record<string, unknown> | null,
    options?: RequestOptions,
  ): Promise<T> {
    const response = this.postMocks[url];

    if (response === undefined)
      throw new Error(`Could not find mock POST request: "${url}"`);

    // Store response for latest inspection if needed by tests
    this.calls.push({
      response,
      request: { type: "POST", url, params, options },
    });

    return response as T;
  }
}

export interface MockPersonRecord {
  ID: string;
  NAME: string;
  COMPANY: string;
}

// A FileMaker client wired to a MockRequest, for asserting on request URLs.
export const fixtures = () => {
  const request = new MockRequest();
  const logger = new NullLogger();
  const fm = new FileMaker({
    server: "demo.server.beezwax.net",
    database: "test",
    logger,
    request,
  });

  return { fm, request };
};

// Tests that are not about query serialization build URLs from these.
export const jsonFormat = "$format=application%2Fjson";
export const xmlFormat = "$format=application%2Fxml";
