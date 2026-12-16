import { describe, expect, test } from "vitest";
import { FileMakerClient } from "../src/index";

const build = (agent?: unknown) =>
  new FileMakerClient({
    server: "https://example.com",
    database: "db",
    agent,
  });

describe("FileMakerClient agent option", () => {
  test("throws a TypeError for an https.Agent", async () => {
    const moduleName = "node:https";
    const https = (await import(/* @vite-ignore */ moduleName)) as {
      Agent: new () => unknown;
    };

    expect(() => build(new https.Agent())).toThrow(TypeError);
  });

  test("throws a TypeError for a non-object", () => {
    expect(() => build("x")).toThrow(TypeError);
  });

  test("accepts an object with a dispatch method", () => {
    expect(() => build({ dispatch() {} })).not.toThrow();
  });

  test("accepts an omitted agent", () => {
    expect(() => build()).not.toThrow();
  });
});
