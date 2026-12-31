import { expect, test } from "bun:test";
import multipass from "../services/multipass";

const call = async (method: string, path: string) => {
	const url = new URL(`http://localhost${path}`);
	return multipass.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => ({}),
	});
};

test("paths multipass does not implement fall through instead of answering an empty object", async () => {
	expect(await call("GET", "/multipass/api/not-a-real-route")).toBeUndefined();
	expect(await call("POST", "/multipass/api/another/missing/route")).toBeUndefined();
});

test("group subpaths are not answered with the principal list", async () => {
	expect(await call("GET", "/multipass/api/groups/someone/members/extra")).toBeUndefined();
	const list = await call("GET", "/multipass/api/groups");
	expect(Array.isArray(await list?.json())).toBe(true);
});
