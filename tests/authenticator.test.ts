import { afterEach, describe, expect, test, vi } from "vitest";
import { FileMakerAuthenticator } from "../src/authenticator";
import { jsonResponse } from "./mocks";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("FileMakerAuthenticator.getTokenUsingOAuth", () => {
  test("returns the data access token from the response headers", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(
        { response: {} },
        { headers: { "X-FM-Data-Access-Token": "abc" } },
      ),
    );

    const authenticator = new FileMakerAuthenticator({
      server: "example.com",
      database: "Sales",
    });

    const token = await authenticator.getTokenUsingOAuth({
      requestId: "request-1",
      identifier: "identifier-1",
    });

    expect(token).toBe("abc");
  });
});
