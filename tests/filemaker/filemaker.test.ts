import { expect, test, describe } from "vitest";
import { odata } from "../../src/index";
import { MockRequest, fixtures, type MockPersonRecord } from "../mocks";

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
