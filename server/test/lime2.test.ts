import { expect, test } from "bun:test";
import type { Ctx } from "../router";
import lime2 from "../services/lime2";

const call = async (path: string, method = "GET") => {
	const url = new URL(`http://localhost${path}`);
	const ctx: Ctx = {
		path,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => ({}),
	};
	return lime2.handle(ctx);
};

test("lime2 base path and nested paths return the EndpointNotFound 404", async () => {
	for (const [path, method] of [
		["/lime2/api", "GET"],
		["/lime2/api/anything/deep", "POST"],
		["/lime2/api/x", "PUT"],
	]) {
		const res = await call(path, method);
		expect(res?.status).toBe(404);
		expect(await res?.json()).toMatchObject({
			errorCode: "NOT_FOUND",
			errorName: "Default:NotFound",
			parameters: { service: "Lime2", method, path },
		});
	}
});

test("lime2 ignores paths outside its prefix", async () => {
	expect(await call("/lime2/apix")).toBeUndefined();
	expect(await call("/lime/api")).toBeUndefined();
});
