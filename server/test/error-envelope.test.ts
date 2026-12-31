import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "fs";
import { join } from "path";
import { readTokenDenied } from "../lib/media-tokens";
import { json } from "../router";

const envelope = (body: Record<string, unknown>) => {
	expect(body.errorName).toEqual(expect.any(String));
	expect(body.errorName).not.toBe("");
	expect(body.errorInstanceId).toEqual(expect.any(String));
	expect(body.parameters).toEqual(expect.any(Object));
};

test("json completes a bare error literal with the default envelope", async () => {
	const res = json({ errorCode: "NOT_FOUND" }, { status: 404 });
	expect(res.status).toBe(404);
	const body = await res.json();
	envelope(body);
	expect(body.errorName).toBe("Default:NotFound");
	expect(body.parameters).toEqual({});
});

test("json keeps an explicit errorName and parameters", async () => {
	const body = await json(
		{ errorCode: "CONFLICT", errorName: "Carbon:Taken", parameters: { rid: "x" } },
		{ status: 409 },
	).json();
	expect(body.errorName).toBe("Carbon:Taken");
	expect(body.parameters).toEqual({ rid: "x" });
	expect(body.errorInstanceId).toEqual(expect.any(String));
});

test("json accepts a numeric status, as aip-assist passed it", async () => {
	const res = json({ errorCode: "NOT_FOUND" }, 404);
	expect(res.status).toBe(404);
	envelope(await res.json());
});

test("json leaves success bodies that carry an errorCode field alone", async () => {
	const body = await json({ status: "FAILED", errorCode: "X" }).json();
	expect(body).toEqual({ status: "FAILED", errorCode: "X" });
});

test("non-conjure codes fall back to the status for the default name", async () => {
	const body = await json({ errorCode: "TOO_MANY_REQUESTS" }, { status: 429 }).json();
	expect(body.errorName).toBe("Default:Internal");
	expect(body.errorCode).toBe("TOO_MANY_REQUESTS");
});

test("media read-token denial is a full conjure 403", async () => {
	const req = new Request("http://localhost/x", { headers: { readtoken: "bogus.token" } });
	const res = readTokenDenied(req, "ri.media.set", "ri.media.item", "MediaSet:Denied");
	expect(res?.status).toBe(403);
	const body = await (res as Response).json();
	envelope(body);
	expect(body.errorName).toBe("MediaSet:Denied");
});

test("no service builds a bare errorCode-only literal through json", () => {
	const dir = join(import.meta.dir, "..", "services");
	const bare = /json\(\s*\{\s*errorCode:\s*"[A-Z_]+"\s*,?\s*\}\s*,/;
	const offenders = readdirSync(dir)
		.filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
		.filter((f) => bare.test(readFileSync(join(dir, f), "utf8")));
	expect(offenders).toEqual([]);
});
