import { afterEach, describe, expect, test, vi } from "vitest";
import {
  FileMakerClient,
  NullLogger,
  RequestTimeoutError,
  isRequestTimeoutError,
} from "../src/index";
import { configOf, flush, jsonResponse, pendingFetch } from "./mocks";

const emptyPage = () => jsonResponse({ value: [] });

const buildClient = (
  options: {
    timeout?: number;
    concurrency?: number;
    dedupe?: boolean;
    retries?: number;
  } = {},
) =>
  new FileMakerClient({
    server: "demo.server.beezwax.net",
    database: "test",
    logger: new NullLogger(),
    ...options,
  });

const basicAuth = { username: "user", password: "pass" };

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("FileMakerClient timeout", () => {
  describe("with a timeout", () => {
    test("sends it on a basic auth getRecords", async () => {
      const { fetch, getResolvers } = pendingFetch();
      const fm = buildClient({ timeout: 300000 }).withBasicAuth(basicAuth);

      const records = fm.getRecords("a");
      await flush();
      getResolvers[0]!(emptyPage());
      await records;

      expect(configOf(fetch).signal).toBeInstanceOf(AbortSignal);
    });

    test("sends it on an OAuth getRecords", async () => {
      const { fetch, getResolvers } = pendingFetch();
      const fm = buildClient({ timeout: 300000 }).withOAuth({
        requestId: "r",
        identifier: "i",
      });

      const records = fm.getRecords("a");
      await flush();
      getResolvers[0]!(emptyPage());
      await records;

      expect(configOf(fetch).signal).toBeInstanceOf(AbortSignal);
    });

    test("sends it on a script POST", async () => {
      const { fetch, postResolvers } = pendingFetch();
      const fm = buildClient({ timeout: 300000 }).withBasicAuth(basicAuth);

      const result = fm.script("MyScript");
      await flush();
      postResolvers[0]!(jsonResponse({}));
      await result.catch(() => undefined);

      expect(configOf(fetch).signal).toBeInstanceOf(AbortSignal);
    });

    test("sends it on getOAuthUrl", async () => {
      const { fetch, getResolvers } = pendingFetch();
      const result = buildClient({ timeout: 300000 }).getOAuthUrl({
        trackingId: "t",
        provider: "Google",
      });
      await flush();
      getResolvers[0]!(
        new Response("https://example.com", {
          headers: { "X-FMS-Request-ID": "abc" },
        }),
      );
      await result;

      expect(configOf(fetch).signal).toBeInstanceOf(AbortSignal);
    });

    test("sends it on getAuthTypes", async () => {
      const { fetch, getResolvers } = pendingFetch();
      const result = buildClient({ timeout: 300000 }).getAuthTypes();
      await flush();
      getResolvers[0]!(jsonResponse({}));
      await result;

      expect(configOf(fetch).signal).toBeInstanceOf(AbortSignal);
    });
  });

  describe.each([
    ["omitted", undefined],
    ["0", 0],
    ["Infinity", Infinity],
  ])("when timeout is %s", (_label, timeout) => {
    test("sends no timeout on a request", async () => {
      const { fetch, getResolvers } = pendingFetch();
      const fm = buildClient({ timeout }).withBasicAuth(basicAuth);

      const records = fm.getRecords("a");
      await flush();
      getResolvers[0]!(emptyPage());
      await records;

      expect("signal" in configOf(fetch)).toBe(false);
    });

    test("sends no timeout on getAuthTypes", async () => {
      const { fetch, getResolvers } = pendingFetch();
      const result = buildClient({ timeout }).getAuthTypes();
      await flush();
      getResolvers[0]!(jsonResponse({}));
      await result;

      expect("signal" in configOf(fetch)).toBe(false);
    });
  });

  test.each([-1, NaN, -Infinity, 2147483648, "5000" as unknown as number])(
    "throws a RangeError for timeout %j",
    (timeout) => {
      expect(() => buildClient({ timeout })).toThrow(
        new RangeError(
          "timeout must be a positive number up to 2147483647, 0 or Infinity",
        ),
      );
    },
  );

  test("accepts the largest timer delay, 2147483647", () => {
    expect(() => buildClient({ timeout: 2147483647 })).not.toThrow();
  });

  test("a timed-out request frees its concurrency slot for the next one", async () => {
    vi.useFakeTimers();
    const { getCalls } = pendingFetch();
    const fm = buildClient({
      timeout: 1000,
      concurrency: 1,
      retries: 0,
    }).withBasicAuth(basicAuth);

    const failure = fm.getRecords("a").catch((error: unknown) => error);
    void fm.getRecords("b").catch(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(getCalls).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(1000);
    const error = await failure;
    await vi.advanceTimersByTimeAsync(0);

    expect(isRequestTimeoutError(error)).toBe(true);
    expect(getCalls).toHaveLength(2);
  });

  test("shares a timeout failure with deduplicated callers, then sends a fresh request", async () => {
    vi.useFakeTimers();
    const { getCalls } = pendingFetch();
    const fm = buildClient({ timeout: 1000, retries: 0 }).withBasicAuth(
      basicAuth,
    );

    const first = fm.getRecords("a").catch((error: unknown) => error);
    const second = fm.getRecords("a").catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(0);
    expect(getCalls).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(1000);
    const errors = await Promise.all([first, second]);

    expect(errors[0]).toBeInstanceOf(RequestTimeoutError);
    expect(errors[1]).toBeInstanceOf(RequestTimeoutError);

    void fm.getRecords("a").catch(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(getCalls).toHaveLength(2);
  });
});
