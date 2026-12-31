import { describe, expect, test } from "bun:test";
import { collectServices } from "../router";

describe("collectServices", () => {
  test("accepts a complete service", () => {
    const svc = { name: "ok", prefix: "/ok/api", handle: () => undefined };
    const skips: string[] = [];
    const found = collectServices("ok.ts", { svc }, (m) => skips.push(m));
    expect(found).toEqual([svc]);
    expect(skips).toEqual([]);
  });

  test("logs and skips a service-like export missing handle", () => {
    const skips: string[] = [];
    const found = collectServices(
      "broken.ts",
      { svc: { name: "broken", prefix: "/broken/api" } },
      (m) => skips.push(m),
    );
    expect(found).toEqual([]);
    expect(skips).toHaveLength(1);
    expect(skips[0]).toContain("broken.ts");
    expect(skips[0]).toContain("missing handle");
  });

  test("logs and skips an export with handle but no prefix", () => {
    const skips: string[] = [];
    const found = collectServices(
      "broken.ts",
      { svc: { name: "x", handle: () => undefined } },
      (m) => skips.push(m),
    );
    expect(found).toEqual([]);
    expect(skips[0]).toContain("missing prefix");
  });

  test("names every missing field", () => {
    const skips: string[] = [];
    collectServices(
      "broken.ts",
      { svc: { prefix: "/x/api", name: "" } },
      (m) => skips.push(m),
    );
    expect(skips[0]).toContain("name");
    expect(skips[0]).toContain("handle");
  });

  test("ignores exports that do not look like services", () => {
    const skips: string[] = [];
    const found = collectServices(
      "helpers.ts",
      {
        helper: () => 1,
        config: { label: "hi" },
        count: 3,
        prefixString: "/x/api",
      },
      (m) => skips.push(m),
    );
    expect(found).toEqual([]);
    expect(skips).toEqual([]);
  });
});
