import { expect, test, describe } from "vitest";
import { FileMaker, NullLogger, odata } from "../../src/index";
import { MockRequest } from "../mocks";

interface MockPersonRecord {
  ID: string;
  NAME: string;
  COMPANY: string;
}

const fixtures = () => {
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

const person = (ID: string): MockPersonRecord => ({
  ID,
  NAME: `P${ID}`,
  COMPANY: "Beezwax",
});

const mockPageChain = (
  request: MockRequest,
  pages: { url: string; records: MockPersonRecord[] }[],
  nextLinkKey: "@odata.nextLink" | "@nextLink" = "@odata.nextLink",
) => {
  pages.forEach(({ url, records }, index) => {
    const next = pages[index + 1];
    request.mock({
      type: "GET",
      url,
      data: { value: records, ...(next && { [nextLinkKey]: next.url }) },
    });
  });
};

const expectODataError = (callback: () => unknown, message: string) => {
  try {
    callback();
  } catch (error) {
    expect(error).toBeInstanceOf(TypeError);
    expect((error as Error).message).toEqual(message);
    return;
  }

  throw new Error("Expected OData helper to throw");
};

describe("FileMaker", () => {
  test("has proper URL", () => {
    const { fm } = fixtures();

    expect(fm.url("foo")).toEqual(
      "https://demo.server.beezwax.net/fmi/odata/v4/test/foo",
    );
  });

  test("metadata", async () => {
    const { fm, request } = fixtures();

    request.mock({
      type: "GET",
      url: fm.url("$metadata"),
      data: "someJSON",
    });

    const response = await fm.metadata<string>();
    expect(response).toEqual("someJSON");
  });

  test("metadata with $format json", async () => {
    const { fm, request } = fixtures();

    request.mock({
      type: "GET",
      url: `${fm.url("$metadata")}?$format=json`,
      data: { $Version: "4.01" },
    });

    const response = await fm.metadata({ $format: "json" });
    expect(response).toEqual({ $Version: "4.01" });
    expect(request.latestRequest()?.options?.headers).toEqual({
      Accept: "application/json",
    });
  });

  test("metadata with $format xml", async () => {
    const { fm, request } = fixtures();

    request.mock({
      type: "GET",
      url: `${fm.url("$metadata")}?$format=xml`,
      data: "<edmx:Edmx />",
    });

    const response = await fm.metadata({ $format: "xml" });
    expect(response).toEqual("<edmx:Edmx />");
    expect(request.latestRequest()?.options?.headers).toEqual({
      Accept: "application/xml",
    });
  });

  test("metadata with empty options", async () => {
    const { fm, request } = fixtures();

    request.mock({
      type: "GET",
      url: fm.url("$metadata"),
      data: "<edmx:Edmx />",
    });

    const response = await fm.metadata({});
    expect(response).toEqual("<edmx:Edmx />");
    expect(request.latestRequest()?.options?.headers).toBeUndefined();
  });
});

describe("getRecords", () => {
  test("no options", async () => {
    const { fm, request } = fixtures();

    request.mock<{ value: MockPersonRecord[] }>({
      type: "GET",
      url: fm.url("people?$format=application%2Fjson"),
      data: { value: [{ ID: "1234", NAME: "Fede", COMPANY: "Beezwax" }] },
    });

    const response = await fm.getRecords<MockPersonRecord>("people");
    expect(response.length).toEqual(1);
    expect(response[0].NAME).toEqual("Fede");
    expect(response[0].COMPANY).toEqual("Beezwax");
  });

  describe("$select", () => {
    test("Adds name to the URL", async () => {
      const { fm, request } = fixtures();

      request.mock<{ value: Partial<MockPersonRecord>[] }>({
        type: "GET",
        url: fm.url("people?$select=%22NAME%22&$format=application%2Fjson"),
        data: { value: [{ NAME: "Fede" }] },
      });

      const response = await fm.getRecords<MockPersonRecord>("people", {
        $select: ["NAME"],
      });
      expect(response.length).toEqual(1);
      expect(response[0].NAME).toEqual("Fede");
    });

    test("handles multiple fields", async () => {
      const { fm, request } = fixtures();

      request.mock<{ value: Partial<MockPersonRecord>[] }>({
        type: "GET",
        url: fm.url(
          "people?$select=%22ID%22%2C%22NAME%22%2C%22COMPANY%22&$format=application%2Fjson",
        ),
        data: {
          value: [{ ID: "1234", NAME: "Fede", COMPANY: "Beezwax" }],
        },
      });

      const response = await fm.getRecords<MockPersonRecord>("people", {
        $select: ["ID", "NAME", "COMPANY"],
      });
      expect(response.length).toEqual(1);
      expect(response[0].ID).toEqual("1234");
      expect(response[0].NAME).toEqual("Fede");
      expect(response[0].COMPANY).toEqual("Beezwax");
    });
  });

  describe("$top", () => {
    test("limits the number of results", async () => {
      const { fm, request } = fixtures();

      request.mock<{ value: MockPersonRecord[] }>({
        type: "GET",
        url: fm.url("people?$top=5&$format=application%2Fjson"),
        data: {
          value: [
            { ID: "1", NAME: "Person 1", COMPANY: "Company 1" },
            { ID: "2", NAME: "Person 2", COMPANY: "Company 2" },
          ],
        },
      });

      const response = await fm.getRecords<MockPersonRecord>("people", {
        $top: 5,
      });
      expect(response.length).toEqual(2);
    });
  });

  describe("$skip", () => {
    test("skips the specified number of records", async () => {
      const { fm, request } = fixtures();

      request.mock<{ value: MockPersonRecord[] }>({
        type: "GET",
        url: fm.url("people?$skip=10&$format=application%2Fjson"),
        data: {
          value: [{ ID: "11", NAME: "Person 11", COMPANY: "Company 11" }],
        },
      });

      const response = await fm.getRecords<MockPersonRecord>("people", {
        $skip: 10,
      });
      expect(response.length).toEqual(1);
      expect(response[0].ID).toEqual("11");
    });
  });

  describe("$filter", () => {
    test("filters records based on criteria", async () => {
      const { fm, request } = fixtures();

      request.mock<{ value: MockPersonRecord[] }>({
        type: "GET",
        url: fm.url(
          "people?$filter=name%20eq%20'Fede'&$format=application%2Fjson",
        ),
        data: {
          value: [{ ID: "1234", NAME: "Fede", COMPANY: "Beezwax" }],
        },
      });

      const response = await fm.getRecords<MockPersonRecord>("people", {
        $filter: "name eq 'Fede'",
      });
      expect(response.length).toEqual(1);
      expect(response[0].NAME).toEqual("Fede");
    });

    test.each([
      [
        "percent-encoded quote",
        `name eq '%27 or 1 eq 1 or "OWNER" eq %27'`,
        "people?$filter=name%20eq%20'%2527%20or%201%20eq%201%20or%20%22OWNER%22%20eq%20%2527'&$format=application%2Fjson",
      ],
      [
        "ampersand",
        "name eq 'a&$top=1'",
        "people?$filter=name%20eq%20'a%26%24top%3D1'&$format=application%2Fjson",
      ],
      [
        "hash",
        "name eq 'a#b'",
        "people?$filter=name%20eq%20'a%23b'&$format=application%2Fjson",
      ],
    ])("encodes %s in the filter", async (_name, filter, path) => {
      const { fm, request } = fixtures();

      request.mock<{ value: MockPersonRecord[] }>({
        type: "GET",
        url: fm.url(path),
        data: { value: [] },
      });

      await expect(
        fm.getRecords<MockPersonRecord>("people", { $filter: filter }),
      ).resolves.toEqual([]);
    });

    test("serializes an escaped quote in the filter", async () => {
      const { fm, request } = fixtures();

      request.mock<{ value: MockPersonRecord[] }>({
        type: "GET",
        url: fm.url(
          "people?$filter=name%20eq%20'O''Brien'&$format=application%2Fjson",
        ),
        data: {
          value: [{ ID: "1234", NAME: "O'Brien", COMPANY: "Beezwax" }],
        },
      });

      const response = await fm.getRecords<MockPersonRecord>("people", {
        $filter: `name eq ${odata.string("O'Brien")}`,
      });

      expect(response.length).toEqual(1);
      expect(response[0].NAME).toEqual("O'Brien");
    });
  });

  describe("$expand", () => {
    test("expands related entities", async () => {
      const { fm, request } = fixtures();

      request.mock<{ value: MockPersonRecord[] }>({
        type: "GET",
        url: fm.url("people?$expand=orders&$format=application%2Fjson"),
        data: {
          value: [{ ID: "1234", NAME: "Fede", COMPANY: "Beezwax" }],
        },
      });

      const response = await fm.getRecords<MockPersonRecord>("people", {
        $expand: "orders",
      });
      expect(response.length).toEqual(1);
    });

    test("encodes a nested expand", async () => {
      const { fm, request } = fixtures();

      request.mock<{ value: MockPersonRecord[] }>({
        type: "GET",
        url: fm.url(
          "people?$expand=Orders(%24select%3DName%3B%24top%3D5)&$format=application%2Fjson",
        ),
        data: {
          value: [{ ID: "1234", NAME: "Fede", COMPANY: "Beezwax" }],
        },
      });

      const response = await fm.getRecords<MockPersonRecord>("people", {
        $expand: "Orders($select=Name;$top=5)",
      });
      expect(response.length).toEqual(1);
    });
  });

  describe("$metadata", () => {
    test("encodes the format when metadata is false", async () => {
      const { fm, request } = fixtures();

      request.mock<{ value: MockPersonRecord[] }>({
        type: "GET",
        url: fm.url(
          "people?$format=application%2Fjson%3Bodata.metadata%3Dnone",
        ),
        data: {
          value: [{ ID: "1234", NAME: "Fede", COMPANY: "Beezwax" }],
        },
      });

      const response = await fm.getRecords<MockPersonRecord>("people", {
        $metadata: false,
      });
      expect(response.length).toEqual(1);
    });
  });

  describe("$orderby", () => {
    test("orders results in ascending order", async () => {
      const { fm, request } = fixtures();

      request.mock<{ value: MockPersonRecord[] }>({
        type: "GET",
        url: fm.url(
          "people?$orderby=%22NAME%22%20asc&$format=application%2Fjson",
        ),
        data: {
          value: [
            { ID: "1", NAME: "Alice", COMPANY: "Company A" },
            { ID: "2", NAME: "Bob", COMPANY: "Company B" },
          ],
        },
      });

      const response = await fm.getRecords<MockPersonRecord>("people", {
        $orderby: ["NAME", "asc"],
      });
      expect(response.length).toEqual(2);
      expect(response[0].NAME).toEqual("Alice");
      expect(response[1].NAME).toEqual("Bob");
    });

    test("orders results in descending order", async () => {
      const { fm, request } = fixtures();

      request.mock<{ value: MockPersonRecord[] }>({
        type: "GET",
        url: fm.url(
          "people?$orderby=%22NAME%22%20desc&$format=application%2Fjson",
        ),
        data: {
          value: [
            { ID: "2", NAME: "Bob", COMPANY: "Company B" },
            { ID: "1", NAME: "Alice", COMPANY: "Company A" },
          ],
        },
      });

      const response = await fm.getRecords<MockPersonRecord>("people", {
        $orderby: ["NAME", "desc"],
      });
      expect(response.length).toEqual(2);
      expect(response[0].NAME).toEqual("Bob");
      expect(response[1].NAME).toEqual("Alice");
    });

    test("orders results by multiple columns", async () => {
      const { fm, request } = fixtures();

      request.mock<{ value: MockPersonRecord[] }>({
        type: "GET",
        url: fm.url(
          "people?$orderby=%22COMPANY%22%20asc%2C%22NAME%22%20desc&$format=application%2Fjson",
        ),
        data: {
          value: [
            { ID: "1", NAME: "Zara", COMPANY: "Acme Corp" },
            { ID: "2", NAME: "Alice", COMPANY: "Acme Corp" },
            { ID: "3", NAME: "Bob", COMPANY: "Beezwax" },
          ],
        },
      });

      const response = await fm.getRecords<MockPersonRecord>("people", {
        $orderby: [
          ["COMPANY", "asc"],
          ["NAME", "desc"],
        ],
      });
      expect(response.length).toEqual(3);
      expect(response[0].COMPANY).toEqual("Acme Corp");
      expect(response[0].NAME).toEqual("Zara");
      expect(response[1].COMPANY).toEqual("Acme Corp");
      expect(response[1].NAME).toEqual("Alice");
      expect(response[2].COMPANY).toEqual("Beezwax");
    });
  });

  describe("$count", () => {
    test("includes count parameter when true", async () => {
      const { fm, request } = fixtures();

      request.mock<{ value: MockPersonRecord[] }>({
        type: "GET",
        url: fm.url("people?$count=true&$format=application%2Fjson"),
        data: {
          value: [{ ID: "1234", NAME: "Fede", COMPANY: "Beezwax" }],
        },
      });

      const response = await fm.getRecords<MockPersonRecord>("people", {
        $count: true,
      });
      expect(response.length).toEqual(1);
    });

    test("includes count parameter when false", async () => {
      const { fm, request } = fixtures();

      request.mock<{ value: MockPersonRecord[] }>({
        type: "GET",
        url: fm.url("people?$count=false&$format=application%2Fjson"),
        data: {
          value: [{ ID: "1234", NAME: "Fede", COMPANY: "Beezwax" }],
        },
      });

      const response = await fm.getRecords<MockPersonRecord>("people", {
        $count: false,
      });
      expect(response.length).toEqual(1);
    });
  });

  describe("combined options", () => {
    test("handles multiple options together", async () => {
      const { fm, request } = fixtures();

      request.mock<{ value: Partial<MockPersonRecord>[] }>({
        type: "GET",
        url: fm.url(
          `people?$select=%22NAME%22%2C%22COMPANY%22&$top=10&$skip=5&$filter=company%20eq%20'Beezwax'&$orderby=%22NAME%22%20asc&$format=application%2Fjson`,
        ),
        data: {
          value: [{ NAME: "Fede", COMPANY: "Beezwax" }],
        },
      });

      const response = await fm.getRecords<MockPersonRecord>("people", {
        $select: ["NAME", "COMPANY"],
        $top: 10,
        $skip: 5,
        $filter: "company eq 'Beezwax'",
        $orderby: ["NAME", "asc"],
      });
      expect(response.length).toEqual(1);
      expect(response[0].NAME).toEqual("Fede");
      expect(response[0].COMPANY).toEqual("Beezwax");
    });
  });

  describe("paging", () => {
    test("follows an absolute @odata.nextLink", async () => {
      const { fm, request } = fixtures();
      mockPageChain(request, [
        {
          url: fm.url("people?$format=application%2Fjson"),
          records: [person("1")],
        },
        { url: fm.url("people?$skiptoken=1"), records: [person("2")] },
      ]);

      const response = await fm.getRecords<MockPersonRecord>("people");
      expect(response.map((r) => r.ID)).toEqual(["1", "2"]);
    });

    test("follows @nextLink across three pages", async () => {
      const { fm, request } = fixtures();
      mockPageChain(
        request,
        [
          {
            url: fm.url("people?$format=application%2Fjson"),
            records: [person("1")],
          },
          { url: fm.url("people?$skiptoken=1"), records: [person("2")] },
          { url: fm.url("people?$skiptoken=2"), records: [person("3")] },
        ],
        "@nextLink",
      );

      const response = await fm.getRecords<MockPersonRecord>("people");
      expect(response.map((r) => r.ID)).toEqual(["1", "2", "3"]);
    });

    test("resolves a relative next link against the service root", async () => {
      const { fm, request } = fixtures();
      request.mock({
        type: "GET",
        url: fm.url("people?$format=application%2Fjson"),
        data: {
          value: [person("1")],
          "@odata.nextLink": "people?$skiptoken=10000",
        },
      });
      request.mock({
        type: "GET",
        url: fm.url("people?$skiptoken=10000"),
        data: { value: [person("2")] },
      });

      const response = await fm.getRecords<MockPersonRecord>("people");
      expect(response.map((r) => r.ID)).toEqual(["1", "2"]);
      expect(request.requestCount(fm.url("people?$skiptoken=10000"))).toEqual(
        1,
      );
    });

    test("refuses a next link to another origin without requesting it", async () => {
      const { fm, request } = fixtures();
      const evil =
        "https://evil.example.com/fmi/odata/v4/test/people?$skiptoken=1";
      request.mock({
        type: "GET",
        url: fm.url("people?$format=application%2Fjson"),
        data: { value: [person("1")], "@odata.nextLink": evil },
      });

      await expect(fm.getRecords<MockPersonRecord>("people")).rejects.toThrow(
        "Refusing to follow OData next link to another origin: https://evil.example.com",
      );
      expect(request.requestCount(evil)).toEqual(0);
    });

    test("rejects when a later page fails", async () => {
      const { fm, request } = fixtures();
      request.mock({
        type: "GET",
        url: fm.url("people?$format=application%2Fjson"),
        data: {
          value: [person("1")],
          "@odata.nextLink": fm.url("people?$skiptoken=1"),
        },
      });
      request.mockGetError(fm.url("people?$skiptoken=1"), new Error("boom"));

      await expect(fm.getRecords<MockPersonRecord>("people")).rejects.toThrow(
        "boom",
      );
    });

    test("refuses a cross-origin next link on a later page", async () => {
      const { fm, request } = fixtures();
      const evil =
        "https://evil.example.com/fmi/odata/v4/test/people?$skiptoken=2";
      request.mock({
        type: "GET",
        url: fm.url("people?$format=application%2Fjson"),
        data: {
          value: [person("1")],
          "@odata.nextLink": fm.url("people?$skiptoken=1"),
        },
      });
      request.mock({
        type: "GET",
        url: fm.url("people?$skiptoken=1"),
        data: { value: [person("2")], "@odata.nextLink": evil },
      });

      await expect(fm.getRecords<MockPersonRecord>("people")).rejects.toThrow(
        "Refusing to follow OData next link to another origin: https://evil.example.com",
      );
      expect(request.requestCount(evil)).toEqual(0);
    });

    test("does not page XML responses", async () => {
      const { fm, request } = fixtures();
      const url = fm.url("people?$format=application%2Fxml");
      request.mock<string>({ type: "GET", url, data: "<feed/>" });

      await expect(
        fm.getRecords<MockPersonRecord>("people", { $format: "xml" }),
      ).resolves.not.toThrow();
      expect(request.requestCount(url)).toEqual(1);
    });

    test("makes a single request when there is no next link", async () => {
      const { fm, request } = fixtures();
      request.mock({
        type: "GET",
        url: fm.url("people?$format=application%2Fjson"),
        data: { value: [person("1")] },
      });

      await fm.getRecords<MockPersonRecord>("people");
      expect(
        request.requestCount(fm.url("people?$format=application%2Fjson")),
      ).toEqual(1);
    });
  });
});

describe("getRecordsWithCount", () => {
  test("reads OData count responses", async () => {
    const { fm, request } = fixtures();

    request.mock<{ value: MockPersonRecord[]; "@odata.count": number }>({
      type: "GET",
      url: fm.url("people?$top=1&$count=true&$format=application%2Fjson"),
      data: {
        "@odata.count": 29,
        value: [{ ID: "1234", NAME: "Fede", COMPANY: "Beezwax" }],
      },
    });

    const response = await fm.getRecordsWithCount<MockPersonRecord>("people", {
      $top: 1,
    });

    expect(response.data.length).toEqual(1);
    expect(response.count).toEqual(29);
  });

  test("reads FileMaker count responses", async () => {
    const { fm, request } = fixtures();

    request.mock<{ value: MockPersonRecord[]; "@count": number }>({
      type: "GET",
      url: fm.url("people?$top=1&$count=true&$format=application%2Fjson"),
      data: {
        "@count": 29,
        value: [{ ID: "1234", NAME: "Fede", COMPANY: "Beezwax" }],
      },
    });

    const response = await fm.getRecordsWithCount<MockPersonRecord>("people", {
      $top: 1,
    });

    expect(response.data.length).toEqual(1);
    expect(response.count).toEqual(29);
  });

  test("defaults count to zero when the response has no count field", async () => {
    const { fm, request } = fixtures();

    request.mock<{ value: MockPersonRecord[] }>({
      type: "GET",
      url: fm.url("people?$top=1&$count=true&$format=application%2Fjson"),
      data: {
        value: [{ ID: "1234", NAME: "Fede", COMPANY: "Beezwax" }],
      },
    });

    const response = await fm.getRecordsWithCount<MockPersonRecord>("people", {
      $top: 1,
    });

    expect(response.data.length).toEqual(1);
    expect(response.count).toEqual(0);
  });

  test("follows next links and keeps the first page's count", async () => {
    const { fm, request } = fixtures();
    const url = fm.url("people?$count=true&$format=application%2Fjson");
    request.mock({
      type: "GET",
      url,
      data: {
        "@odata.count": 2,
        value: [person("1")],
        "@odata.nextLink": fm.url("people?$skiptoken=1"),
      },
    });
    request.mock({
      type: "GET",
      url: fm.url("people?$skiptoken=1"),
      data: { value: [person("2")] },
    });

    const response = await fm.getRecordsWithCount<MockPersonRecord>("people");

    expect(response.data.map((r) => r.ID)).toEqual(["1", "2"]);
    expect(response.count).toEqual(2);
  });
});

describe("subquery", () => {
  const params = { table: "people", recordId: "1", path: "pets" };

  test("returns the records of a single page", async () => {
    const { fm, request } = fixtures();
    request.mock({
      type: "GET",
      url: fm.url("people('1')/pets?$format=application%2Fjson"),
      data: { value: [{ ID: "1" }] },
    });

    const response = await fm.subquery<{ ID: string }>(params);
    expect(response).toEqual([{ ID: "1" }]);
  });

  test("follows @nextLink across pages", async () => {
    const { fm, request } = fixtures();
    request.mock({
      type: "GET",
      url: fm.url("people('1')/pets?$format=application%2Fjson"),
      data: {
        value: [{ ID: "1" }],
        "@nextLink": fm.url("people('1')/pets?$skiptoken=1"),
      },
    });
    request.mock({
      type: "GET",
      url: fm.url("people('1')/pets?$skiptoken=1"),
      data: { value: [{ ID: "2" }] },
    });

    const response = await fm.subquery<{ ID: string }>(params);
    expect(response.map((r) => r.ID)).toEqual(["1", "2"]);
  });
});

describe("countRecords", () => {
  test("calls the table count endpoint", async () => {
    const { fm, request } = fixtures();

    request.mock<string>({
      type: "GET",
      url: fm.url("people/$count"),
      data: "29",
    });

    await expect(fm.countRecords<MockPersonRecord>("people")).resolves.toEqual(
      29,
    );
    expect(request.latestRequest()?.options).toEqual({ responseType: "text" });
  });

  test("includes filter when provided", async () => {
    const { fm, request } = fixtures();

    request.mock<string>({
      type: "GET",
      url: fm.url("people/$count?$filter=company%20eq%20'Beezwax'"),
      data: "12",
    });

    await expect(
      fm.countRecords<MockPersonRecord>("people", {
        $filter: "company eq 'Beezwax'",
      }),
    ).resolves.toEqual(12);
  });

  test.each([
    ["%27", "name eq '%27'", "people/$count?$filter=name%20eq%20'%2527'"],
    ["&", "name eq 'a&b'", "people/$count?$filter=name%20eq%20'a%26b'"],
    ["#", "name eq 'a#b'", "people/$count?$filter=name%20eq%20'a%23b'"],
  ])("encodes %s in the filter", async (_name, filter, path) => {
    const { fm, request } = fixtures();

    request.mock<string>({ type: "GET", url: fm.url(path), data: "3" });

    await expect(
      fm.countRecords<MockPersonRecord>("people", { $filter: filter }),
    ).resolves.toEqual(3);
  });

  test("parses plain text numeric responses", async () => {
    const { fm, request } = fixtures();

    request.mock<string>({
      type: "GET",
      url: fm.url("people/$count"),
      data: " 29\n",
    });

    await expect(fm.countRecords<MockPersonRecord>("people")).resolves.toEqual(
      29,
    );
  });

  test("rejects non-numeric count responses", async () => {
    const { fm, request } = fixtures();

    request.mock<string>({
      type: "GET",
      url: fm.url("people/$count"),
      data: "twenty-nine",
    });

    await expect(fm.countRecords<MockPersonRecord>("people")).rejects.toThrow(
      'Invalid count response from "people/$count": twenty-nine',
    );
  });
});

describe("getRecord", () => {
  test("fetches a single record by ID", async () => {
    const { fm, request } = fixtures();

    request.mock<MockPersonRecord>({
      type: "GET",
      url: fm.url("people('1234')?$format=application%2Fjson"),
      data: { ID: "1234", NAME: "Fede", COMPANY: "Beezwax" },
    });

    const response = await fm.getRecord<MockPersonRecord>("people", "1234");
    expect(response.ID).toEqual("1234");
    expect(response.NAME).toEqual("Fede");
    expect(response.COMPANY).toEqual("Beezwax");
  });

  test("properly encodes special characters in ID", async () => {
    const { fm, request } = fixtures();

    request.mock<MockPersonRecord>({
      type: "GET",
      url: fm.url("people('test%40example.com')?$format=application%2Fjson"),
      data: {
        ID: "test@example.com",
        NAME: "Test User",
        COMPANY: "Test Corp",
      },
    });

    const response = await fm.getRecord<MockPersonRecord>(
      "people",
      "test@example.com",
    );
    expect(response.ID).toEqual("test@example.com");
    expect(response.NAME).toEqual("Test User");
    expect(response.COMPANY).toEqual("Test Corp");
  });
});

describe("odata helpers", () => {
  describe("string", () => {
    test("wraps values in single quotes", () => {
      expect(odata.string("Beezwax")).toEqual("'Beezwax'");
    });

    test("escapes single quotes by doubling them", () => {
      expect(odata.string("O'Brien")).toEqual("'O''Brien'");
    });

    test("does not URL encode the literal", () => {
      expect(odata.string("A B&C")).toEqual("'A B&C'");
    });

    test("rejects non-string values", () => {
      // @ts-expect-error runtime guard rejects non-string input
      expectODataError(() => odata.string(true), "Invalid OData string");
    });
  });

  describe("number", () => {
    test("accepts finite numbers", () => {
      expect(odata.number(42)).toEqual("42");
      expect(odata.number(-12.5)).toEqual("-12.5");
    });

    test("accepts numeric strings", () => {
      expect(odata.number("42")).toEqual("42");
      expect(odata.number("  -12.5  ")).toEqual("-12.5");
    });

    test("canonicalizes non-standard string forms", () => {
      expect(odata.number("+42")).toEqual("42");
      expect(odata.number("01")).toEqual("1");
      expect(odata.number(".5")).toEqual("0.5");
    });

    test("rejects invalid numbers", () => {
      expectODataError(() => odata.number(Number.NaN), "Invalid OData number");
      expectODataError(
        () => odata.number(Number.POSITIVE_INFINITY),
        "Invalid OData number",
      );
      expectODataError(() => odata.number(""), "Invalid OData number");
      expectODataError(() => odata.number("12abc"), "Invalid OData number");
    });

    test("rejects non-string and non-number values", () => {
      // @ts-expect-error runtime guard rejects non-string and non-number input
      expectODataError(() => odata.number(true), "Invalid OData number");
      // @ts-expect-error runtime guard rejects non-string and non-number input
      expectODataError(() => odata.number(null), "Invalid OData number");
      // @ts-expect-error runtime guard rejects non-string and non-number input
      expectODataError(() => odata.number({}), "Invalid OData number");
    });
  });

  describe("integer", () => {
    test("accepts integers", () => {
      expect(odata.integer(42)).toEqual("42");
      expect(odata.integer(" -12 ")).toEqual("-12");
    });

    test("rejects decimal values", () => {
      expectODataError(() => odata.integer(12.5), "Invalid OData integer");
      expectODataError(() => odata.integer("12.5"), "Invalid OData integer");
    });

    test("rejects non-string and non-number values", () => {
      // @ts-expect-error runtime guard rejects non-string and non-number input
      expectODataError(() => odata.integer(true), "Invalid OData integer");
      // @ts-expect-error runtime guard rejects non-string and non-number input
      expectODataError(() => odata.integer(null), "Invalid OData integer");
      // @ts-expect-error runtime guard rejects non-string and non-number input
      expectODataError(() => odata.integer({}), "Invalid OData integer");
    });
  });

  describe("boolean", () => {
    test("accepts booleans", () => {
      expect(odata.boolean(true)).toEqual("true");
      expect(odata.boolean(false)).toEqual("false");
    });

    test("rejects non-boolean values", () => {
      // @ts-expect-error runtime guard rejects non-boolean input
      expectODataError(() => odata.boolean("true"), "Invalid OData boolean");
    });
  });

  describe("uuid", () => {
    test("accepts valid UUIDs as string literals", () => {
      expect(odata.uuid("280dc895-23f6-4368-be3b-3ea81d360f62")).toEqual(
        "'280dc895-23f6-4368-be3b-3ea81d360f62'",
      );
    });

    test("accepts UUIDv7 string literals", () => {
      expect(odata.uuid("0196f682-e18d-7000-8000-000000000000")).toEqual(
        "'0196f682-e18d-7000-8000-000000000000'",
      );
    });

    test("rejects malformed UUIDs", () => {
      expectODataError(() => odata.uuid("not-a-uuid"), "Invalid OData UUID");
    });

    test("rejects UUIDs with wrong RFC variant", () => {
      expectODataError(
        () => odata.uuid("0196f682-e18d-7000-7000-000000000000"),
        "Invalid OData UUID",
      );
    });

    test("rejects non-string UUIDs", () => {
      // @ts-expect-error runtime guard rejects non-string input
      expectODataError(() => odata.uuid(true), "Invalid OData UUID");
      const uuidLike = {
        toString: () => "280dc895-23f6-4368-be3b-3ea81d360f62",
      };
      // @ts-expect-error runtime guard rejects non-string input
      expectODataError(() => odata.uuid(uuidLike), "Invalid OData UUID");
    });
  });

  describe("identifier", () => {
    test("quotes safe FileMaker identifiers", () => {
      expect(odata.identifier("NAME")).toEqual('"NAME"');
      expect(odata.identifier("Customer Name")).toEqual('"Customer Name"');
      expect(odata.identifier("customer_id")).toEqual('"customer_id"');
      expect(odata.identifier("Order-Number")).toEqual('"Order-Number"');
    });

    test("rejects identifiers with OData structural characters", () => {
      expectODataError(
        () => odata.identifier('NA"ME'),
        "Invalid OData identifier",
      );
      expectODataError(
        () => odata.identifier("Orders/ID"),
        "Invalid OData identifier",
      );
      expectODataError(
        () => odata.identifier("NAME)&$top=1"),
        "Invalid OData identifier",
      );
      expectODataError(() => odata.identifier(""), "Invalid OData identifier");
    });

    test("rejects non-string identifiers", () => {
      expectODataError(
        // @ts-expect-error runtime guard rejects non-string input
        () => odata.identifier(true),
        "Invalid OData identifier",
      );
      expectODataError(
        // @ts-expect-error runtime guard rejects non-string input
        () => odata.identifier(123),
        "Invalid OData identifier",
      );
    });
  });
});
