import { expect, test, describe } from "vitest";
import { odata } from "../../src/index";
import { fixtures, type MockPersonRecord } from "../mocks";

const encodedFilterCases = [
  {
    label: "percent-encoded quote",
    filter: `name eq '%27 or 1 eq 1 or "OWNER" eq %27'`,
    encoded:
      "name%20eq%20'%2527%20or%201%20eq%201%20or%20%22OWNER%22%20eq%20%2527'",
  },
  {
    label: "ampersand",
    filter: "name eq 'a&$top=1'",
    encoded: "name%20eq%20'a%26$top=1'",
  },
  {
    label: "hash",
    filter: "name eq 'a#b'",
    encoded: "name%20eq%20'a%23b'",
  },
  {
    label: "plus",
    filter: "name eq 'a+b'",
    encoded: "name%20eq%20'a%2Bb'",
  },
  {
    label: "date-time with literal colons",
    filter: "DATE gt 2020-01-01T10:30:00Z",
    encoded: "DATE%20gt%202020-01-01T10:30:00Z",
  },
  {
    label: "contains call with a literal comma",
    filter: "contains(NAME,'x')",
    encoded: "contains(NAME,'x')",
  },
  {
    label: "startswith call with a literal comma",
    filter: "startswith(NAME,'x')",
    encoded: "startswith(NAME,'x')",
  },
];

describe("metadata query options", () => {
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

describe("getRecords query options", () => {
  describe("$select", () => {
    test("Adds name to the URL", async () => {
      const { fm, request } = fixtures();

      request.mock<{ value: Partial<MockPersonRecord>[] }>({
        type: "GET",
        url: fm.url("people?$select=%22NAME%22&$format=application/json"),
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
          "people?$select=%22ID%22,%22NAME%22,%22COMPANY%22&$format=application/json",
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

    test("encodes special characters in a $select field", async () => {
      const { fm, request } = fixtures();

      request.mock<{ value: MockPersonRecord[] }>({
        type: "GET",
        url: fm.url(
          "people?$select=%22A%26B%23C%25D%2BE%20F%22&$format=application/json",
        ),
        data: { value: [] },
      });

      await fm.getRecords<MockPersonRecord>("people", {
        $select: ["A&B#C%D+E F"],
      } as never);
      expect(request.latestRequest()?.url).toEqual(
        fm.url(
          "people?$select=%22A%26B%23C%25D%2BE%20F%22&$format=application/json",
        ),
      );
    });
  });

  describe("$top", () => {
    test("limits the number of results", async () => {
      const { fm, request } = fixtures();

      request.mock<{ value: MockPersonRecord[] }>({
        type: "GET",
        url: fm.url("people?$top=5&$format=application/json"),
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
        url: fm.url("people?$skip=10&$format=application/json"),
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
          "people?$filter=name%20eq%20'Fede'&$format=application/json",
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

    test.each(encodedFilterCases)(
      "encodes $label in the filter",
      async ({ filter, encoded }) => {
        const { fm, request } = fixtures();

        request.mock<{ value: MockPersonRecord[] }>({
          type: "GET",
          url: fm.url(`people?$filter=${encoded}&$format=application/json`),
          data: { value: [] },
        });

        await expect(
          fm.getRecords<MockPersonRecord>("people", { $filter: filter }),
        ).resolves.toEqual([]);
      },
    );

    test("serializes an escaped quote in the filter", async () => {
      const { fm, request } = fixtures();

      request.mock<{ value: MockPersonRecord[] }>({
        type: "GET",
        url: fm.url(
          "people?$filter=name%20eq%20'O''Brien'&$format=application/json",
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
        url: fm.url("people?$expand=orders&$format=application/json"),
        data: {
          value: [{ ID: "1234", NAME: "Fede", COMPANY: "Beezwax" }],
        },
      });

      const response = await fm.getRecords<MockPersonRecord>("people", {
        $expand: "orders",
      });
      expect(response.length).toEqual(1);
    });

    test("keeps a nested expand literal", async () => {
      const { fm, request } = fixtures();

      request.mock<{ value: MockPersonRecord[] }>({
        type: "GET",
        url: fm.url(
          "people?$expand=Orders($select=Name,Total;$top=5),Orders/Items&$format=application/json",
        ),
        data: {
          value: [{ ID: "1234", NAME: "Fede", COMPANY: "Beezwax" }],
        },
      });

      const response = await fm.getRecords<MockPersonRecord>("people", {
        $expand: "Orders($select=Name,Total;$top=5),Orders/Items",
      });
      expect(response.length).toEqual(1);
    });

    test("encodes special characters in an $expand", async () => {
      const { fm, request } = fixtures();

      request.mock<{ value: MockPersonRecord[] }>({
        type: "GET",
        url: fm.url(
          "people?$expand=a%26b%23c%25d%2Be%20f&$format=application/json",
        ),
        data: { value: [] },
      });

      await fm.getRecords<MockPersonRecord>("people", {
        $expand: "a&b#c%d+e f",
      } as never);
      expect(request.latestRequest()?.url).toEqual(
        fm.url("people?$expand=a%26b%23c%25d%2Be%20f&$format=application/json"),
      );
    });
  });

  describe("$metadata", () => {
    test("keeps the format literal when metadata is false", async () => {
      const { fm, request } = fixtures();

      request.mock<{ value: MockPersonRecord[] }>({
        type: "GET",
        url: fm.url("people?$format=application/json;odata.metadata=none"),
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
          "people?$orderby=%22NAME%22%20asc&$format=application/json",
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
          "people?$orderby=%22NAME%22%20desc&$format=application/json",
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
          "people?$orderby=%22COMPANY%22%20asc,%22NAME%22%20desc&$format=application/json",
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

    test("encodes special characters in an $orderby column", async () => {
      const { fm, request } = fixtures();

      request.mock<{ value: MockPersonRecord[] }>({
        type: "GET",
        url: fm.url(
          "people?$orderby=%22A%26B%23C%25D%2BE%20F%22%20asc&$format=application/json",
        ),
        data: { value: [] },
      });

      await fm.getRecords<MockPersonRecord>("people", {
        $orderby: ["A&B#C%D+E F", "asc"],
      } as never);
      expect(request.latestRequest()?.url).toEqual(
        fm.url(
          "people?$orderby=%22A%26B%23C%25D%2BE%20F%22%20asc&$format=application/json",
        ),
      );
    });
  });

  describe("$count", () => {
    test("includes count parameter when true", async () => {
      const { fm, request } = fixtures();

      request.mock<{ value: MockPersonRecord[] }>({
        type: "GET",
        url: fm.url("people?$count=true&$format=application/json"),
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
        url: fm.url("people?$count=false&$format=application/json"),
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
          `people?$select=%22NAME%22,%22COMPANY%22&$top=10&$skip=5&$filter=company%20eq%20'Beezwax'&$orderby=%22NAME%22%20asc&$format=application/json`,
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
});

describe("countRecords query options", () => {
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

  test.each(encodedFilterCases)(
    "encodes $label in the filter",
    async ({ filter, encoded }) => {
      const { fm, request } = fixtures();

      request.mock<string>({
        type: "GET",
        url: fm.url(`people/$count?$filter=${encoded}`),
        data: "3",
      });

      await expect(
        fm.countRecords<MockPersonRecord>("people", { $filter: filter }),
      ).resolves.toEqual(3);
    },
  );
});
