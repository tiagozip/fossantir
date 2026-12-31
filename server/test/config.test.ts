import { expect, test } from "bun:test";
import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { poolConfig } from "../db";
import { validateConfig } from "../lib/config";

test("an empty environment is valid", () => {
	expect(validateConfig({})).toEqual([]);
});

test("every bad value is reported at once", () => {
	const problems = validateConfig({
		PORT: "99999",
		FOSSANTIR_PG: "mysql://nope",
		FOSSANTIR_PG_MAX: "zero",
		FOSSANTIR_PUBLIC_URL: "not a url",
		FOSSANTIR_LOG_FORMAT: "xml",
		FOSSANTIR_METRICS_TOKEN: "short",
		FOSSANTIR_RATE_LIMIT_READ_RPM: "-4",
	});
	expect(problems.length).toBe(7);
	expect(problems.join("\n")).toContain("PORT must be an integer");
	expect(problems.join("\n")).toContain("FOSSANTIR_PG must start with");
	expect(problems.join("\n")).toContain("FOSSANTIR_METRICS_TOKEN");
});

test("production demands an https public url", () => {
	expect(validateConfig({ NODE_ENV: "production" })).toHaveLength(1);
	expect(
		validateConfig({
			NODE_ENV: "production",
			FOSSANTIR_PUBLIC_URL: "https://fossantir.example.com",
		}),
	).toEqual([]);
});

test("an unwritable data dir is a problem", () => {
	expect(validateConfig({ FOSSANTIR_DATA_DIR: "/proc/nope/data" })).toHaveLength(1);
	expect(
		validateConfig({ FOSSANTIR_DATA_DIR: join(mkdtempSync(join(tmpdir(), "cfg-")), "new") }),
	).toEqual([]);
});

test("pool settings have sane defaults", () => {
	expect(poolConfig()).toEqual({
		max: 8,
		idleTimeout: 30,
		connectionTimeout: 10,
		maxLifetime: 1800,
	});
});

test("the server refuses to boot with a bad config and lists the problems", async () => {
	const proc = Bun.spawn(["bun", "run", "server/index.ts"], {
		cwd: `${import.meta.dir}/../..`,
		env: { ...process.env, PORT: "70000", FOSSANTIR_PG_MAX: "-1" },
		stdout: "ignore",
		stderr: "pipe",
	});
	const text = await new Response(proc.stderr).text();
	expect(await proc.exited).toBe(1);
	expect(text).toContain("invalid configuration, 2 problems");
	expect(text).toContain("PORT");
	expect(text).toContain("FOSSANTIR_PG_MAX");
});
