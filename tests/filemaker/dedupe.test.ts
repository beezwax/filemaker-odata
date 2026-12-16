import { afterEach, describe, expect, test, vi } from "vitest";
import {
  DedupeRequest,
  FileMaker,
  FileMakerClient,
  NullLogger,
} from "../../src/index";
import { jsonResponse, MockRequest, NodeBuffer } from "../mocks";

interface MockPersonRecord {
  ID: string;
  NAME: string;
}

const fixtures = () => {
  const request = new MockRequest();
  const fm = new FileMaker({
    server: "demo.server.beezwax.net",
    database: "test",
    logger: new NullLogger(),
    request: new DedupeRequest(request),
  });

  return { fm, request };
};

const peopleUrl = "people?$format=application/json";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("dedupe", () => {
  describe("concurrent identical reads are shared", () => {
    const subqueryParams = { table: "people", recordId: "1", path: "orders" };
    const crossjoinParams = { tables: ["people", "orders"], options: {} };

    test.each([
      {
        name: "getRecords",
        path: peopleUrl,
        data: { value: [{ ID: "1", NAME: "Fede" }] },
        read: (fm: FileMaker) => fm.getRecords<MockPersonRecord>("people"),
        expected: [{ ID: "1", NAME: "Fede" }],
      },
      {
        name: "getRecord",
        path: "people('1')?$format=application/json",
        data: { ID: "1", NAME: "Fede" },
        read: (fm: FileMaker) => fm.getRecord<MockPersonRecord>("people", "1"),
        expected: { ID: "1", NAME: "Fede" },
      },
      {
        name: "getRecordsWithCount",
        path: "people?$count=true&$format=application/json",
        data: { "@odata.count": 7, value: [{ ID: "1" }] },
        read: (fm: FileMaker) =>
          fm.getRecordsWithCount<MockPersonRecord>("people"),
        expected: { data: [{ ID: "1" }], count: 7 },
      },
      {
        name: "countRecords",
        path: "people/$count",
        data: "3",
        read: (fm: FileMaker) => fm.countRecords("people"),
        expected: 3,
      },
      {
        name: "subquery",
        path: "people('1')/orders?$format=application/json",
        data: { value: [{ ID: "o1" }] },
        read: (fm: FileMaker) => fm.subquery(subqueryParams),
        expected: [{ ID: "o1" }],
      },
      {
        name: "crossjoin",
        path: "$crossjoin(people,orders)?$format=application/json",
        data: "joined",
        read: (fm: FileMaker) => fm.crossjoin(crossjoinParams),
        expected: "joined",
      },
      {
        name: "metadata with a $format",
        path: "$metadata?$format=json",
        data: { edm: true },
        read: (fm: FileMaker) => fm.metadata({ $format: "json" }),
        expected: { edm: true },
      },
      {
        name: "getValue",
        path: "people('1')/PHOTO/$value",
        data: NodeBuffer.from("hi"),
        read: (fm: FileMaker) => fm.getValue("people", "1", "PHOTO"),
        expected: NodeBuffer.from("hi"),
      },
    ])("$name", async ({ path, data, read, expected }) => {
      const { fm, request } = fixtures();
      const url = fm.url(path);
      request.mock({ type: "GET", url, data });

      const results = await Promise.all([read(fm), read(fm)]);

      expect(request.requestCount(url)).toEqual(1);
      expect(results).toEqual([expected, expected]);
    });
  });

  describe("FileMakerClient", () => {
    const build = (dedupe?: boolean) =>
      new FileMakerClient({
        server: "demo.server.beezwax.net",
        database: "test",
        logger: new NullLogger(),
        dedupe,
      }).withBasicAuth({ username: "user", password: "pass" });

    const concurrentGetRecords = async (fm: FileMaker) => {
      const get = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(async () => jsonResponse({ value: [] }));

      await Promise.all([fm.getRecords("people"), fm.getRecords("people")]);

      return get;
    };

    test("dedupes by default", async () => {
      const get = await concurrentGetRecords(build());
      expect(get).toHaveBeenCalledTimes(1);
    });

    test("does not dedupe when dedupe is false", async () => {
      const get = await concurrentGetRecords(build(false));
      expect(get).toHaveBeenCalledTimes(2);
    });

    test("never shares requests between FileMaker instances", async () => {
      const get = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(async () => jsonResponse({ value: [] }));

      await Promise.all([
        build().getRecords("people"),
        build().getRecords("people"),
      ]);

      expect(get).toHaveBeenCalledTimes(2);
    });
  });
});
