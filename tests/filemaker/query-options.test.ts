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

  describe("$filter", () => {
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
    test("sends several columns in order", async () => {
      const { fm, request } = fixtures();

      request.mock<{ value: MockPersonRecord[] }>({
        type: "GET",
        url: fm.url(
          "people?$orderby=%22COMPANY%22%20asc,%22NAME%22%20desc&$format=application/json",
        ),
        data: { value: [] },
      });

      await expect(
        fm.getRecords<MockPersonRecord>("people", {
          $orderby: [
            ["COMPANY", "asc"],
            ["NAME", "desc"],
          ],
        }),
      ).resolves.toEqual([]);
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
    test("sends $select, $top, $skip, $filter and $orderby in order", async () => {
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
