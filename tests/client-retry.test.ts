import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  FileMakerClient,
  NullLogger,
  isRequestError,
  isRequestTimeoutError,
} from "../src/index";
import { jsonResponse, pendingFetch, sent } from "./mocks";

const emptyPage = () => jsonResponse({ value: [] });
const page = () => jsonResponse({ value: [{ id: 1 }] });

const buildClient = (
  options: { retries?: number; concurrency?: number; timeout?: number } = {},
) =>
  new FileMakerClient({
    server: "demo.server.beezwax.net",
    database: "test",
    logger: new NullLogger(),
    ...options,
  });

const basicAuth = { username: "user", password: "pass" };

// The generic error page a proxy in front of FileMaker returns.
const proxy500 = () =>
  new Response("<html>500</html>", {
    status: 500,
    headers: { "Content-Type": "text/html" },
  });
// A structured error from FileMaker itself.
const fileMaker500 = () =>
  jsonResponse(
    { error: {} },
    {
      status: 500,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    },
  );

// Runs every pending retry delay (at most 500 ms for the first retry).
const pastRetryDelay = () => vi.advanceTimersByTimeAsync(1000);

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("FileMakerClient retries", () => {
  test("retries a GET once by default after a proxy 500", async () => {
    const { get } = pendingFetch();
    const fm = buildClient().withBasicAuth(basicAuth);

    const records = fm.getRecords("a");
    await vi.advanceTimersByTimeAsync(0);
    get()[0]!.resolve(proxy500());
    await pastRetryDelay();
    expect(get()).toHaveLength(2);
    expect(get()[1]!.url).toBe(get()[0]!.url);

    get()[1]!.resolve(page());
    await expect(records).resolves.toEqual([{ id: 1 }]);
  });

  test("throws the second failure of a GET by default", async () => {
    const { get } = pendingFetch();
    const fm = buildClient().withBasicAuth(basicAuth);

    const failure = fm.getRecords("a").catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(0);
    get()[0]!.resolve(proxy500());
    await pastRetryDelay();
    get()[1]!.resolve(fileMaker500());
    const error = await failure;

    expect(get()).toHaveLength(2);
    expect(isRequestError(error)).toBe(true);
    expect(error).toMatchObject({ status: 500, data: { error: {} } });
  });

  test("retries a script POST after a proxy 500", async () => {
    const { post } = pendingFetch();
    const fm = buildClient().withBasicAuth(basicAuth);

    const result = fm.script("MyScript", { a: 1 });
    await vi.advanceTimersByTimeAsync(0);
    post()[0]!.resolve(proxy500());
    await pastRetryDelay();
    expect(post()).toHaveLength(2);
    expect(sent(post()[1]!)).toEqual(sent(post()[0]!));

    post()[1]!.resolve(
      jsonResponse({ scriptResult: { code: 0, resultParameter: "ok" } }),
    );
    await expect(result).resolves.toEqual({ success: true, data: "ok" });
  });

  test("does not retry a POST that FileMaker answered with a JSON error", async () => {
    const { post } = pendingFetch();
    const fm = buildClient().withBasicAuth(basicAuth);

    const failure = fm.script("MyScript").catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(0);
    post()[0]!.resolve(fileMaker500());
    await pastRetryDelay();

    expect(isRequestError(await failure)).toBe(true);
    expect(post()).toHaveLength(1);
  });

  const batchCreate = (fm: ReturnType<typeof buildClient>) =>
    fm
      .withBasicAuth(basicAuth)
      .batch()
      .create({ table: "T", record: { a: 1 } })
      .execute()
      .catch((error: unknown) => error);

  test("retries a batch POST after a proxy 500, with the same body", async () => {
    const { post } = pendingFetch();

    const result = batchCreate(buildClient());
    await vi.advanceTimersByTimeAsync(0);
    post()[0]!.resolve(proxy500());
    await pastRetryDelay();
    expect(post()).toHaveLength(2);
    expect(sent(post()[1]!)).toEqual(sent(post()[0]!));

    // An empty body fails to parse, which shows the second response was used.
    post()[1]!.resolve(new Response(""));
    expect(await result).toEqual(new Error("Could not find changeset"));
  });

  test("does not retry a POST that timed out", async () => {
    const { post } = pendingFetch();
    const fm = buildClient({ timeout: 1000 }).withBasicAuth(basicAuth);

    const failure = fm.script("MyScript").catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(1000);
    await pastRetryDelay();

    expect(isRequestTimeoutError(await failure)).toBe(true);
    expect(post()).toHaveLength(1);
  });

  test("retries a GET that timed out, with a fresh timeout", async () => {
    const { get } = pendingFetch();
    const fm = buildClient({ timeout: 1000 }).withBasicAuth(basicAuth);

    const records = fm.getRecords("a");
    await vi.advanceTimersByTimeAsync(1000);
    await pastRetryDelay();
    expect(get()).toHaveLength(2);

    get()[1]!.resolve(emptyPage());
    await expect(records).resolves.toEqual([]);
  });

  test("retries getAuthTypes", async () => {
    const { get } = pendingFetch();

    const result = buildClient().getAuthTypes();
    await vi.advanceTimersByTimeAsync(0);
    get()[0]!.resolve(proxy500());
    await pastRetryDelay();
    get()[1]!.resolve(jsonResponse({}));

    await expect(result).resolves.toEqual(["basic"]);
    expect(get()).toHaveLength(2);
  });

  test("retries getOAuthUrl", async () => {
    const { get } = pendingFetch();

    const result = buildClient().getOAuthUrl({
      trackingId: "t",
      provider: "Google",
    });
    await vi.advanceTimersByTimeAsync(0);
    get()[0]!.resolve(proxy500());
    await pastRetryDelay();
    get()[1]!.resolve(
      new Response("https://oauth/redirect", {
        headers: { "X-FMS-Request-ID": "abc" },
      }),
    );

    await expect(result).resolves.toEqual({
      redirectUrl: "https://oauth/redirect",
      requestId: "abc",
    });
    expect(get()).toHaveLength(2);
    expect(sent(get()[1]!)).toEqual(sent(get()[0]!));
  });

  test("retries: 0 turns retries off", async () => {
    const { get } = pendingFetch();
    const fm = buildClient({ retries: 0 }).withBasicAuth(basicAuth);

    const failure = fm.getRecords("a").catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(0);
    get()[0]!.resolve(proxy500());
    await pastRetryDelay();

    expect(isRequestError(await failure)).toBe(true);
    expect(get()).toHaveLength(1);
  });

  test("retries a GET as many times as `retries`", async () => {
    const { get } = pendingFetch();
    const fm = buildClient({ retries: 2 }).withBasicAuth(basicAuth);

    const failure = fm.getRecords("a").catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(0);
    get()[0]!.resolve(proxy500());
    await pastRetryDelay();
    get()[1]!.resolve(proxy500());
    await pastRetryDelay();
    get()[2]!.resolve(proxy500());

    expect(isRequestError(await failure)).toBe(true);
    expect(get()).toHaveLength(3);
  });

  test("a request keeps its concurrency slot while it waits to retry", async () => {
    const { get } = pendingFetch();
    const fm = buildClient({ concurrency: 1 }).withBasicAuth(basicAuth);

    void fm.getRecords("a").catch(() => undefined);
    void fm.getRecords("b").catch(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    get()[0]!.resolve(proxy500());
    await vi.advanceTimersByTimeAsync(0);
    expect(get()).toHaveLength(1);

    await pastRetryDelay();
    expect(get()).toHaveLength(2);
    expect(get()[1]!.url).toContain("/a?");
  });

  test("deduplicated callers share one retry", async () => {
    const { get } = pendingFetch();
    const fm = buildClient().withBasicAuth(basicAuth);

    const first = fm.getRecords("a");
    const second = fm.getRecords("a");
    await vi.advanceTimersByTimeAsync(0);
    get()[0]!.resolve(proxy500());
    await pastRetryDelay();
    get()[1]!.resolve(page());

    await expect(first).resolves.toEqual([{ id: 1 }]);
    await expect(second).resolves.toEqual([{ id: 1 }]);
    expect(get()).toHaveLength(2);
  });

  test.each([-1, 1.5, NaN, Infinity, "1" as unknown as number])(
    "throws a RangeError for retries %j",
    (retries) => {
      expect(() => buildClient({ retries })).toThrow(
        new RangeError("retries must be a non-negative integer"),
      );
    },
  );
});
