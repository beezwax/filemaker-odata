import { afterEach, describe, expect, test, vi } from "vitest";
import { FileMakerClient, NullLogger } from "../src/index";
import { flush, jsonResponse, pendingFetch } from "./mocks";

const emptyPage = () => jsonResponse({ value: [] });

const buildClient = (concurrency?: number, dedupe?: boolean) =>
  new FileMakerClient({
    server: "demo.server.beezwax.net",
    database: "test",
    logger: new NullLogger(),
    concurrency,
    dedupe,
  });

const basicAuth = { username: "user", password: "pass" };

afterEach(() => {
  vi.restoreAllMocks();
});

describe("FileMakerClient concurrency", () => {
  test("limits concurrent requests and starts the next when one settles", async () => {
    const { get } = pendingFetch();
    const fm = buildClient(2).withBasicAuth(basicAuth);

    void fm.getRecords("a");
    void fm.getRecords("b");
    void fm.getRecords("c");
    await flush();
    expect(get()).toHaveLength(2);

    get()[0]!.resolve(emptyPage());
    await flush();
    expect(get()).toHaveLength(3);
  });

  test("shares the limit between every FileMaker the client builds", async () => {
    const { get } = pendingFetch();
    const client = buildClient(1);
    const first = client.withBasicAuth(basicAuth);
    const second = client.withBasicAuth({ username: "u2", password: "p2" });
    const third = client.withOAuth({ requestId: "r", identifier: "i" });

    void first.getRecords("a");
    void second.getRecords("b");
    void third.getRecords("c");
    await flush();
    expect(get()).toHaveLength(1);

    get()[0]!.resolve(emptyPage());
    await flush();
    expect(get()).toHaveLength(2);

    get()[1]!.resolve(emptyPage());
    await flush();
    expect(get()).toHaveLength(3);
  });

  test("a pending GET blocks a script POST", async () => {
    const { post, get } = pendingFetch();
    const fm = buildClient(1).withBasicAuth(basicAuth);

    void fm.getRecords("people");
    void fm.script("MyScript");
    await flush();
    expect(get()).toHaveLength(1);
    expect(post()).toHaveLength(0);

    get()[0]!.resolve(emptyPage());
    await flush();
    expect(post()).toHaveLength(1);
  });

  test("a pending GET blocks a batch POST", async () => {
    const { post, get } = pendingFetch();
    const fm = buildClient(1).withBasicAuth(basicAuth);

    void fm.getRecords("people");
    void fm
      .batch()
      .create({ table: "people", record: { NAME: "Fede" } })
      .execute()
      .catch(() => undefined);
    await flush();
    expect(post()).toHaveLength(0);

    get()[0]!.resolve(emptyPage());
    await flush();
    expect(post()).toHaveLength(1);
  });

  test("callers joining a deduplicated read take no slot", async () => {
    const { get } = pendingFetch();
    const fm = buildClient(1).withBasicAuth(basicAuth);

    const first = fm.getRecords("people");
    const second = fm.getRecords("people");
    await flush();
    get()[0]!.resolve(emptyPage());

    await expect(Promise.all([first, second])).resolves.toEqual([[], []]);
    expect(get()).toHaveLength(1);
  });

  test("limits requests when dedupe is false", async () => {
    const { get } = pendingFetch();
    const fm = buildClient(1, false).withBasicAuth(basicAuth);

    void fm.getRecords("people");
    void fm.getRecords("people");
    await flush();
    expect(get()).toHaveLength(1);

    get()[0]!.resolve(emptyPage());
    await flush();
    expect(get()).toHaveLength(2);
  });

  test("each page of a paged read takes its own slot", async () => {
    const { get } = pendingFetch();
    const client = buildClient(1);
    const fm = client.withBasicAuth(basicAuth);

    void fm.getRecords("people");
    void fm.getRecords("cars");
    await flush();
    expect(get()).toHaveLength(1);
    expect(get()[0]!.url).toContain("/people");

    get()[0]!.resolve(
      jsonResponse({
        value: [],
        "@odata.nextLink": client.url("people?$skiptoken=2"),
      }),
    );
    await flush();
    expect(get()).toHaveLength(2);
    expect(get()[1]!.url).toContain("/cars");

    get()[1]!.resolve(emptyPage());
    await flush();
    expect(get()).toHaveLength(3);
    expect(get()[2]!.url).toContain("skiptoken=2");
  });

  test.each([undefined, 0, Infinity])(
    "does not limit requests when concurrency is %j",
    async (concurrency) => {
      const { get } = pendingFetch();
      const fm = buildClient(concurrency).withBasicAuth(basicAuth);

      for (const table of ["a", "b", "c", "d", "e"]) void fm.getRecords(table);
      await flush();

      expect(get()).toHaveLength(5);
    },
  );

  test.each([-1, 1.5, NaN, -Infinity, "2" as unknown as number])(
    "throws a RangeError for concurrency %j",
    (concurrency) => {
      expect(() => buildClient(concurrency)).toThrow(RangeError);
    },
  );

  test("does not limit getAuthTypes", async () => {
    const { get } = pendingFetch();
    const client = buildClient(1);
    const fm = client.withBasicAuth(basicAuth);

    void fm.getRecords("people");
    await flush();
    expect(get()).toHaveLength(1);

    const authTypes = client.getAuthTypes();
    await flush();
    expect(get()).toHaveLength(2);

    get()[1]!.resolve(jsonResponse({}));
    await expect(authTypes).resolves.toEqual(["basic"]);
  });
});
