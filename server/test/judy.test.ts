import { expect, test } from "bun:test";
import judy from "../services/judy";

const call = async (method: string, path: string) => {
	const url = new URL(`http://localhost${path}`);
	return judy.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => ({}),
	});
};

test("every judy path answers a conjure-style 404", async () => {
	for (const [method, path] of [
		["GET", "/judy/api"],
		["POST", "/judy/api/anything"],
		["GET", "/judy/api/a/b/c"],
	]) {
		const response = await call(method, path);
		expect(response?.status).toBe(404);
		expect(await response?.json()).toMatchObject({
			errorCode: "NOT_FOUND",
			errorName: "Default:NotFound",
			parameters: { service: "Judy", method, path },
		});
	}
});

test("unrelated and prefix-lookalike paths are not handled", async () => {
	expect(await call("GET", "/other/api/x")).toBeUndefined();
	expect(await call("GET", "/judy/apix")).toBeUndefined();
});
