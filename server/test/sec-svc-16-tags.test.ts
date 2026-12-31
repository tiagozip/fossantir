import { beforeAll, expect, test } from "bun:test";
import { call, prepareFixture } from "./sec-svc-16-helpers";

let f: Awaited<ReturnType<typeof prepareFixture>>;
beforeAll(async () => {
	f = await prepareFixture("tags");
});

test("a read-only org member cannot write a tag", async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	try {
		const denied = await call(f.viewer, "POST", `/fossantir/api/tags/${f.datasetA}`, { tag: "pwned" });
		expect(denied.status).toBe(403);
		const allowed = await call(f.alice, "POST", `/fossantir/api/tags/${f.datasetA}`, { tag: "ok" });
		expect(allowed.status).toBe(200);
		const read = await call(f.viewer, "GET", `/fossantir/api/tags/${f.datasetA}`);
		expect(((await read.json()) as { tags: string[] }).tags).toEqual(["ok"]);
	} finally {
		delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	}
});

test("the tags listing only shows resources the caller can read", async () => {
	const res = await call(f.bob, "GET", "/fossantir/api/tags");
	const body = (await res.json()) as Array<{ rid: string }>;
	expect(body.some((entry) => entry.rid === f.datasetA)).toBe(false);
	const own = await call(f.alice, "GET", "/fossantir/api/tags");
	expect(((await own.json()) as Array<{ rid: string }>).some((entry) => entry.rid === f.datasetA)).toBe(true);
});
