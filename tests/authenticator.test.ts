import { afterEach, describe, expect, test, vi } from "vitest";
import { FileMakerAuthenticator } from "../src/authenticator";
import { configOf, jsonResponse } from "./mocks";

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

  test("sends the OAuth data as request headers, without a body", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse({ response: {} }));

    const authenticator = new FileMakerAuthenticator({
      server: "example.com",
      database: "Sales",
    });

    await authenticator.getTokenUsingOAuth({
      requestId: "request-1",
      identifier: "identifier-1",
    });

    const init = configOf(fetchSpy);
    const headers = new Headers(init.headers);
    expect(headers.get("x-fm-data-oauth-request-id")).toBe("request-1");
    expect(headers.get("x-fm-data-oauth-identifier")).toBe("identifier-1");
    expect(init.body).toBeUndefined();
  });
});

describe("FileMakerAuthenticator.getTokenUsingCredentials", () => {
  const authenticator = () =>
    new FileMakerAuthenticator({ server: "example.com", database: "Sales" });

  test("returns the token from the response", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ response: { token: "t" } }),
    );

    const token = await authenticator().getTokenUsingCredentials({
      username: "user",
      password: "pass",
    });

    expect(token).toBe("t");
  });

  test("sends Basic authorization as a request header, without a body", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse({ response: { token: "t" } }));

    await authenticator().getTokenUsingCredentials({
      username: "user",
      password: "pass",
    });

    const init = configOf(fetchSpy);
    const headers = new Headers(init.headers);
    expect(headers.get("authorization")).toBe(`Basic ${btoa("user:pass")}`);
    expect(init.body).toBeUndefined();
  });
});
