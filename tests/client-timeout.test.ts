import { afterEach, describe, expect, test, vi } from "vitest";
import {
  FileMakerClient,
  NullLogger,
  isRequestTimeoutError,
} from "../src/index";
import { jsonResponse, pendingFetch } from "./mocks";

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
  // Every entry point that builds its own transport.
  const entryPoints = {
    "a basic auth getRecords": (client: FileMakerClient) =>
      client.withBasicAuth(basicAuth).getRecords("a"),
    "an OAuth getRecords": (client: FileMakerClient) =>
      client.withOAuth({ requestId: "r", identifier: "i" }).getRecords("a"),
    getOAuthUrl: (client: FileMakerClient) =>
      client.getOAuthUrl({ trackingId: "t", provider: "Google" }),
    getAuthTypes: (client: FileMakerClient) => client.getAuthTypes(),
  };

  test.each(Object.entries(entryPoints))(
    "times out %s",
    async (_label, call) => {
      vi.useFakeTimers();
      pendingFetch();

      const failure = call(buildClient({ timeout: 1000, retries: 0 })).catch(
        (error: unknown) => error,
      );
      await vi.advanceTimersByTimeAsync(1000);

      expect(isRequestTimeoutError(await failure)).toBe(true);
    },
  );

  test.each([
    ["omitted", undefined],
    ["0", 0],
    ["Infinity", Infinity],
  ])(
    "never times out a request when timeout is %s",
    async (_label, timeout) => {
      vi.useFakeTimers();
      const { get } = pendingFetch();
      const fm = buildClient({ timeout, retries: 0 }).withBasicAuth(basicAuth);

      const records = fm.getRecords("a");
      await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
      get()[0]!.resolve(emptyPage());

      await expect(records).resolves.toEqual([]);
    },
  );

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
    const { get } = pendingFetch();
    const fm = buildClient({
      timeout: 1000,
      concurrency: 1,
      retries: 0,
    }).withBasicAuth(basicAuth);

    const failure = fm.getRecords("a").catch((error: unknown) => error);
    void fm.getRecords("b").catch(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(get()).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(1000);
    const error = await failure;
    await vi.advanceTimersByTimeAsync(0);

    expect(isRequestTimeoutError(error)).toBe(true);
    expect(get()).toHaveLength(2);
  });
});
