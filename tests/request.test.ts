import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  FileMakerBasicCredentials,
  NullFileMakerCredentials,
} from "../src/credentials";
import {
  isRequestError,
  isRequestTimeoutError,
  RequestError,
  RequestTimeoutError,
} from "../src/index";
import { Request, type RequestFailure } from "../src/request";
import {
  configOf,
  fetchFailure,
  jsonResponse,
  NodeBuffer,
  pendingFetch,
  streamingResponse,
} from "./mocks";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const buildRequest = (timeout?: number) =>
  new Request(new NullFileMakerCredentials(), undefined, timeout);

const stubFetch = (response: Response = jsonResponse({})) =>
  vi.spyOn(globalThis, "fetch").mockResolvedValue(response);

const failFetch = (error: unknown) =>
  vi.spyOn(globalThis, "fetch").mockRejectedValue(error);

const send = (method: "get" | "post", timeout?: number) => {
  const request = buildRequest(timeout);
  return method === "get"
    ? request.get("http://x")
    : request.post("http://x", null);
};

const errorOf = (promise: Promise<unknown>) =>
  promise.catch((e: unknown) => e) as Promise<RequestError>;

describe("Request timeout config", () => {
  test.each(["get", "post"] as const)(
    "%s without a timeout sends no signal",
    async (method) => {
      const fetch = stubFetch();
      await send(method);
      expect("signal" in configOf(fetch)).toBe(false);
    },
  );

  test.each(["get", "post"] as const)(
    "%s with a timeout sends a signal",
    async (method) => {
      const fetch = stubFetch();
      await send(method, 5000);
      expect(configOf(fetch).signal).toBeInstanceOf(AbortSignal);
    },
  );
});

describe("Request inactivity timeout", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  // Tracks whether the promise has settled, and how.
  const track = (promise: Promise<unknown>) => {
    const state: { settled: boolean; error?: unknown; value?: unknown } = {
      settled: false,
    };
    promise.then(
      (value) => Object.assign(state, { settled: true, value }),
      (error: unknown) => Object.assign(state, { settled: true, error }),
    );
    return state;
  };

  test.each(["get", "post"] as const)(
    "%s rejects with a RequestTimeoutError after timeout ms with no response",
    async (method) => {
      pendingFetch();
      const state = track(send(method, 1000));

      await vi.advanceTimersByTimeAsync(999);
      expect(state.settled).toBe(false);

      await vi.advanceTimersByTimeAsync(1);
      expect(state.settled).toBe(true);
      const error = state.error as RequestTimeoutError;
      expect(isRequestTimeoutError(error)).toBe(true);
      expect(isRequestError(error)).toBe(true);
      expect(error).toBeInstanceOf(RequestTimeoutError);
      expect(error.message).toBe("Request timed out after 1000 ms");
      expect(error.timeout).toBe(1000);
      expect(error.name).toBe("RequestTimeoutError");
      expect(error.data).toBeUndefined();
    },
  );

  test("aborts the fetch signal when the timer fires", async () => {
    const { fetch } = pendingFetch();
    void send("get", 1000).catch(() => undefined);

    await vi.advanceTimersByTimeAsync(1000);

    expect(configOf(fetch).signal!.aborted).toBe(true);
  });

  test.each(["get", "post"] as const)(
    "%s: each body chunk restarts the deadline",
    async (method) => {
      const { getResolvers, postResolvers } = pendingFetch();
      const state = track(send(method, 1000));
      const body = streamingResponse();

      await vi.advanceTimersByTimeAsync(400);
      (method === "get" ? getResolvers : postResolvers)[0]!(body.response);
      await vi.advanceTimersByTimeAsync(500);
      body.push("{");

      await vi.advanceTimersByTimeAsync(900);
      expect(state.settled).toBe(false);

      await vi.advanceTimersByTimeAsync(100);
      expect(isRequestTimeoutError(state.error)).toBe(true);
    },
  );

  test("returns a body that finishes streaming before the deadline", async () => {
    const { getResolvers } = pendingFetch();
    const state = track(send("get", 1000));
    const body = streamingResponse({
      headers: { "Content-Type": "application/json" },
    });

    getResolvers[0]!(body.response);
    await vi.advanceTimersByTimeAsync(900);
    body.push('{"a":');
    await vi.advanceTimersByTimeAsync(900);
    body.push("1}");
    body.close();
    await vi.advanceTimersByTimeAsync(0);

    expect(state.value).toEqual({
      data: { a: 1 },
      headers: { "content-type": "application/json" },
    });
    expect(vi.getTimerCount()).toBe(0);
  });

  test.each(["get", "post"] as const)(
    "%s returns a response that arrives before the deadline and clears its timer",
    async (method) => {
      const { getResolvers, postResolvers } = pendingFetch();
      const state = track(send(method, 1000));

      await vi.advanceTimersByTimeAsync(500);
      (method === "get" ? getResolvers : postResolvers)[0]!(
        jsonResponse({ ok: 1 }),
      );
      await vi.advanceTimersByTimeAsync(0);

      expect(state.value).toEqual({
        data: { ok: 1 },
        headers: { "content-type": "application/json" },
      });
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  test.each(["get", "post"] as const)(
    "%s: an ETIMEDOUT not caused by our timer is a plain RequestError",
    async (method) => {
      const { getRejecters, postRejecters } = pendingFetch();
      const state = track(send(method, 1000));

      (method === "get" ? getRejecters : postRejecters)[0]!(
        fetchFailure("ETIMEDOUT"),
      );
      await vi.advanceTimersByTimeAsync(0);

      expect(state.error).toBeInstanceOf(RequestError);
      expect(isRequestTimeoutError(state.error)).toBe(false);
      expect((state.error as RequestError).failure).toBe("interrupted");
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  test("an error status stays a plain RequestError and clears its timer", async () => {
    const { getResolvers } = pendingFetch();
    const state = track(send("get", 1000));

    getResolvers[0]!(jsonResponse({ error: {} }, { status: 500 }));
    await vi.advanceTimersByTimeAsync(0);

    expect(state.error).toBeInstanceOf(RequestError);
    expect(isRequestTimeoutError(state.error)).toBe(false);
    expect((state.error as RequestError).status).toBe(500);
    expect(vi.getTimerCount()).toBe(0);
  });

  test("a body that fails mid-stream is interrupted and clears its timer", async () => {
    const { getResolvers } = pendingFetch();
    const state = track(send("get", 1000));
    const body = streamingResponse();

    getResolvers[0]!(body.response);
    body.push("{");
    body.error(new TypeError("terminated"));
    await vi.advanceTimersByTimeAsync(0);

    expect(state.error).toBeInstanceOf(RequestError);
    expect(isRequestTimeoutError(state.error)).toBe(false);
    expect((state.error as RequestError).failure).toBe("interrupted");
    expect(vi.getTimerCount()).toBe(0);
  });

  test("ETIMEDOUT without a configured timeout stays a RequestError", async () => {
    failFetch(fetchFailure("ETIMEDOUT"));
    const error = await errorOf(buildRequest().post("http://x", null));
    expect(isRequestError(error)).toBe(true);
    expect(isRequestTimeoutError(error)).toBe(false);
  });
});

describe("Request error details", () => {
  const getError = () => errorOf(buildRequest().get("http://x"));

  const bytes = (text: string) => new TextEncoder().encode(text);

  test("keeps the status, content type, failure and body of an error response", async () => {
    stubFetch(
      new Response(bytes("<html>"), {
        status: 500,
        headers: {
          "Content-Type": "Text/HTML",
          "Set-Cookie": "session=secret",
        },
      }),
    );

    const error = await getError();

    expect(error).toBeInstanceOf(RequestError);
    expect(error.message).toBe("Request failed with status code 500");
    expect(error.status).toBe(500);
    expect(error.contentType).toBe("text/html");
    expect(error.failure).toBe("response");
    expect(error.data).toBe("<html>");
    expect(JSON.stringify(error)).not.toContain("secret");
  });

  test("lowercases the whole content type", async () => {
    stubFetch(
      new Response(bytes("<html>"), {
        status: 500,
        headers: { "Content-Type": "text/HTML; charset=utf-8" },
      }),
    );

    expect((await getError()).contentType).toBe("text/html; charset=utf-8");
  });

  test("leaves the content type undefined when the response has none", async () => {
    stubFetch(new Response(bytes("oops"), { status: 500 }));

    const error = await getError();

    expect(error.status).toBe(500);
    expect(error.contentType).toBeUndefined();
    expect(error.data).toBe("oops");
  });

  test("parses a JSON error body", async () => {
    stubFetch(
      jsonResponse(
        { error: { code: "8309" } },
        {
          status: 400,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        },
      ),
    );

    const error = await getError();

    expect(error.message).toBe("Request failed with status code 400");
    expect(error.data).toEqual({ error: { code: "8309" } });
  });

  test("keeps the text of an error body with a JSON type that does not parse", async () => {
    stubFetch(
      new Response(bytes("not json"), {
        status: 502,
        headers: { "Content-Type": "application/json" },
      }),
    );

    expect((await getError()).data).toBe("not json");
  });

  test("classifies a transport error with no response", async () => {
    failFetch(fetchFailure("ECONNREFUSED"));

    const error = await errorOf(buildRequest().post("http://x", null));

    expect(error.failure).toBe("not-connected");
    expect(error.status).toBeUndefined();
    expect(error.contentType).toBeUndefined();
    expect(error.data).toBeUndefined();
  });

  test("leaves the details empty for a generic error", async () => {
    failFetch(new Error("boom"));

    const error = await getError();

    expect(error.message).toBe("boom");
    expect(error.status).toBeUndefined();
    expect(error.failure).toBe("other");
  });
});

describe("Request failure kind", () => {
  const nested = (code: string) =>
    new TypeError("fetch failed", {
      cause: new Error("outer", {
        cause: Object.assign(new Error("inner"), { code }),
      }),
    });

  type Case = [label: string, cause: unknown, failure: RequestFailure];

  test.each<Case>([
    ...[
      "ECONNREFUSED",
      "ENOTFOUND",
      "EAI_AGAIN",
      "EHOSTUNREACH",
      "ENETUNREACH",
      "UND_ERR_CONNECT_TIMEOUT",
      "EADDRNOTAVAIL",
      "ENETDOWN",
      "EHOSTDOWN",
    ].map((code): Case => [code, fetchFailure(code), "not-connected"]),
    ...[
      "ECONNRESET",
      "ECONNABORTED",
      "ETIMEDOUT",
      "EPIPE",
      "UND_ERR_SOCKET",
      "UND_ERR_HEADERS_TIMEOUT",
      "UND_ERR_BODY_TIMEOUT",
      "ENETRESET",
      "ENOBUFS",
    ].map((code): Case => [code, fetchFailure(code), "interrupted"]),
    ["a code in a nested cause", nested("ECONNREFUSED"), "not-connected"],
    [
      "a browser network error",
      new TypeError("Failed to fetch"),
      "interrupted",
    ],
    [
      "a fetch failure whose cause has no known code",
      new TypeError("fetch failed", {
        cause: new TypeError("agent.dispatch is not a function"),
      }),
      "other",
    ],
    [
      "a fetch failure whose cause has an unknown code",
      fetchFailure("ESOMETHING"),
      "other",
    ],
    [
      "a cancelled request",
      new DOMException("This operation was aborted", "AbortError"),
      "other",
    ],
    ["a generic error", new Error("boom"), "other"],
    ["a non-error", "boom", "other"],
  ])("classifies %s", async (_label, cause, failure) => {
    failFetch(cause);

    const error = await errorOf(buildRequest().get("http://x"));

    expect(error).toBeInstanceOf(RequestError);
    expect(error.failure).toBe(failure);
  });

  test.each([500, 404, 304])(
    "classifies a %i response as response",
    async (status) => {
      stubFetch(new Response(null, { status }));

      const error = await errorOf(buildRequest().get("http://x"));

      expect(error.failure).toBe("response");
      expect(error.status).toBe(status);
    },
  );

  test("classifies a 2xx body that stops arriving as interrupted", async () => {
    const body = streamingResponse();
    stubFetch(body.response);
    body.push("{");
    body.error(new TypeError("terminated"));

    const error = await errorOf(buildRequest().get("http://x"));

    expect(error.failure).toBe("interrupted");
  });

  test("classifies our inactivity timeout as interrupted", async () => {
    vi.useFakeTimers();
    pendingFetch();

    const failure = errorOf(buildRequest(1000).get("http://x"));
    await vi.advanceTimersByTimeAsync(1000);
    const error = await failure;

    expect(isRequestTimeoutError(error)).toBe(true);
    expect(error.failure).toBe("interrupted");
  });
});

describe("Request response", () => {
  test("lowercases the response header names", async () => {
    stubFetch(
      new Response("", {
        headers: { "X-FMS-Request-ID": "abc", "Content-Type": "text/plain" },
      }),
    );

    const { headers } = await buildRequest().get("http://x");

    expect(headers).toEqual({
      "x-fms-request-id": "abc",
      "content-type": "text/plain",
    });
  });

  test.each([
    ["undefined", undefined, '{"a":1}', { a: 1 }],
    ["json", "json", '{"a":1}', { a: 1 }],
    ["json", "json", "not json", "not json"],
    ["json", "json", "", ""],
    ["text", "text", '{"a":1}', '{"a":1}'],
  ] as const)(
    "reads a body with responseType %s",
    async (_label, responseType, body, data) => {
      stubFetch(new Response(body));

      const response = await buildRequest().get("http://x", { responseType });

      expect(response.data).toEqual(data);
    },
  );

  test("reads an arraybuffer body as a Buffer in Node", async () => {
    stubFetch(new Response(new Uint8Array([1, 2, 255])));

    const { data } = await buildRequest().get<Uint8Array>("http://x", {
      responseType: "arraybuffer",
    });

    expect(NodeBuffer.isBuffer(data)).toBe(true);
    expect([...data]).toEqual([1, 2, 255]);
  });

  test("reads an arraybuffer body as an ArrayBuffer without Buffer", async () => {
    vi.stubGlobal("Buffer", undefined);
    stubFetch(new Response(new Uint8Array([1, 2, 255])));

    const { data } = await buildRequest().get<ArrayBuffer>("http://x", {
      responseType: "arraybuffer",
    });

    expect(data).toBeInstanceOf(ArrayBuffer);
    expect([...new Uint8Array(data)]).toEqual([1, 2, 255]);
  });
});

describe("Request config", () => {
  test("sends GET with the method and URL", async () => {
    const fetch = stubFetch();
    await buildRequest().get("http://x/a");

    expect(fetch.mock.calls[0]![0]).toBe("http://x/a");
    expect(configOf(fetch).method).toBe("GET");
    expect("body" in configOf(fetch)).toBe(false);
  });

  test("passes the agent as the fetch dispatcher", async () => {
    const fetch = stubFetch();
    const agent = { dispatch: () => true };
    await new Request(new NullFileMakerCredentials(), agent).get("http://x");

    expect(configOf(fetch).dispatcher).toBe(agent);
  });

  test("sends no dispatcher without an agent", async () => {
    const fetch = stubFetch();
    await buildRequest().get("http://x");

    expect("dispatcher" in configOf(fetch)).toBe(false);
  });

  test("sends a string POST body as is", async () => {
    const fetch = stubFetch();
    await buildRequest().post("http://x", "--batch", {
      headers: { "Content-Type": "multipart/mixed; boundary=batch" },
    });

    const config = configOf(fetch);
    expect(config.method).toBe("POST");
    expect(config.body).toBe("--batch");
    expect(new Headers(config.headers).get("content-type")).toBe(
      "multipart/mixed; boundary=batch",
    );
  });

  test("sends an object POST body as JSON", async () => {
    const fetch = stubFetch();
    await buildRequest().post("http://x", { a: 1 });

    const config = configOf(fetch);
    expect(config.body).toBe('{"a":1}');
    expect(new Headers(config.headers).get("content-type")).toBe(
      "application/json",
    );
  });

  test("keeps the caller's content type for an object POST body", async () => {
    const fetch = stubFetch();
    await buildRequest().post(
      "http://x",
      { a: 1 },
      { headers: { "content-type": "application/json; odata=verbose" } },
    );

    expect(new Headers(configOf(fetch).headers).get("content-type")).toBe(
      "application/json; odata=verbose",
    );
  });

  test("sends no body for a null POST", async () => {
    const fetch = stubFetch();
    await buildRequest().post("http://x", null);

    expect(configOf(fetch).body).toBeUndefined();
  });

  test("sends the axios default Accept header", async () => {
    const fetch = stubFetch();
    await buildRequest().get("http://x");

    expect(new Headers(configOf(fetch).headers).get("accept")).toBe(
      "application/json, text/plain, */*",
    );
  });

  test("keeps the caller's Accept header in any case", async () => {
    const fetch = stubFetch();
    await buildRequest().post("http://x", null, {
      headers: { accept: "application/xml" },
    });

    expect(new Headers(configOf(fetch).headers).get("accept")).toBe(
      "application/xml",
    );
  });

  test("merges the caller's headers with the credentials', which win", async () => {
    const fetch = stubFetch();
    const request = new Request(
      new FileMakerBasicCredentials({ username: "u", password: "p" }),
    );
    await request.get("http://x", {
      headers: { authorization: "Bearer other", Accept: "text/plain" },
    });

    const headers = new Headers(configOf(fetch).headers);
    expect(headers.get("authorization")).toBe(`Basic ${btoa("u:p")}`);
    expect(headers.get("accept")).toBe("text/plain");
  });
});

// Just enough of node:http for a local server. The test tsconfig has no Node
// types; tests run in Node.
interface NodeHttp {
  createServer(
    handler: (
      req: unknown,
      res: {
        writeHead(status: number, headers: Record<string, string>): void;
        write(chunk: string, callback: () => void): void;
        end(chunk: string): void;
        destroy(): void;
      },
    ) => void,
  ): {
    listen(port: number, host: string, callback: () => void): void;
    once(event: "error", listener: (error: unknown) => void): void;
    address(): { port: number };
    close(): void;
    closeAllConnections(): void;
  };
}

describe("Request with the real fetch", () => {
  const withServer = async (
    handler: Parameters<NodeHttp["createServer"]>[0],
    run: (url: string) => Promise<void>,
  ) => {
    const moduleName = "node:http";
    const http = (await import(/* @vite-ignore */ moduleName)) as NodeHttp;
    const server = http.createServer(handler);
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    try {
      await run(`http://127.0.0.1:${server.address().port}/`);
    } finally {
      // Stalled responses keep sockets open, which would hang close().
      server.closeAllConnections();
      server.close();
    }
  };

  test("classifies a connection dropped mid-body as interrupted", async () => {
    // Sends the headers and part of the body, then drops the connection.
    await withServer(
      (_req, res) => {
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Content-Length": "100",
        });
        res.write("{", () => res.destroy());
      },
      async (url) => {
        const error = await errorOf(buildRequest().get(url));

        expect(error).toBeInstanceOf(RequestError);
        expect(error.failure).toBe("interrupted");
      },
    );
  });

  test("times out a response whose body stalls after the headers", async () => {
    await withServer(
      (_req, res) => {
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Content-Length": "100",
        });
        res.write("{", () => undefined);
      },
      async (url) => {
        const started = Date.now();
        const error = await errorOf(buildRequest(300).get(url));

        expect(error).toBeInstanceOf(RequestTimeoutError);
        expect(Date.now() - started).toBeLessThan(3000);
      },
    );
  });

  test("times out a server that never sends headers", async () => {
    await withServer(
      () => undefined,
      async (url) => {
        const started = Date.now();
        const error = await errorOf(buildRequest(300).get(url));

        expect(error).toBeInstanceOf(RequestTimeoutError);
        expect(Date.now() - started).toBeLessThan(3000);
      },
    );
  });

  test("fails a request through an https.Agent as other", async () => {
    // fetch needs an undici dispatcher; an https.Agent has no `dispatch`.
    const moduleName = "node:https";
    const https = (await import(/* @vite-ignore */ moduleName)) as {
      Agent: new () => unknown;
    };
    await withServer(
      (_req, res) => res.end("{}"),
      async (url) => {
        const request = new Request(
          new NullFileMakerCredentials(),
          new https.Agent(),
        );
        const error = await errorOf(request.get(url));

        expect(error).toBeInstanceOf(RequestError);
        expect(error.message).toBe("fetch failed");
        expect(error.failure).toBe("other");
      },
    );
  });

  test("captures a 500 JSON response", async () => {
    await withServer(
      (_req, res) => {
        res.writeHead(500, {
          "Content-Type": "application/json; charset=utf-8",
          "Set-Cookie": "session=secret",
        });
        res.end('{"error":{"code":"-1"}}');
      },
      async (url) => {
        const error = await errorOf(buildRequest().get(url));

        expect(error).toBeInstanceOf(RequestError);
        expect(error.message).toBe("Request failed with status code 500");
        expect(error.failure).toBe("response");
        expect(error.status).toBe(500);
        expect(error.contentType).toBe("application/json; charset=utf-8");
        expect(error.data).toEqual({ error: { code: "-1" } });
        expect(JSON.stringify(error)).not.toContain("secret");
      },
    );
  });
});
