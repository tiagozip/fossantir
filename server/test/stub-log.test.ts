import { beforeEach, describe, expect, test } from "bun:test";
import { logStub, resetStubLog, stubCount } from "../lib/stub-log";

describe("logStub", () => {
  beforeEach(() => resetStubLog());

  test("logs the first time a method+path is seen", () => {
    const lines: string[] = [];
    expect(logStub("GET", "/a/api/x", (l) => lines.push(l))).toBe(true);
    expect(lines).toEqual(["[stub] GET /a/api/x"]);
  });

  test("dedupes repeated calls to the same path", () => {
    const lines: string[] = [];
    logStub("GET", "/a/api/x?q=1", (l) => lines.push(l));
    for (let i = 0; i < 500; i++) logStub("GET", `/a/api/x?q=${i}`, (l) => lines.push(l));
    expect(lines).toHaveLength(1);
  });

  test("still logs new paths after more than 200 distinct calls", () => {
    const lines: string[] = [];
    for (let i = 0; i < 250; i++) logStub("GET", `/a/api/${i}`, (l) => lines.push(l));
    logStub("POST", "/late/api/path", (l) => lines.push(l));
    expect(lines).toHaveLength(251);
    expect(lines.at(-1)).toBe("[stub] POST /late/api/path");
  });

  test("tracks total count across duplicates", () => {
    const sink = () => {};
    logStub("GET", "/a", sink);
    logStub("GET", "/a", sink);
    logStub("GET", "/b", sink);
    expect(stubCount()).toBe(3);
  });

  test("distinguishes methods on the same path", () => {
    const lines: string[] = [];
    logStub("GET", "/a/api/x", (l) => lines.push(l));
    logStub("POST", "/a/api/x", (l) => lines.push(l));
    expect(lines).toHaveLength(2);
  });
});
