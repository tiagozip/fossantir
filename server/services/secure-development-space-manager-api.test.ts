import { expect, test } from "bun:test";
import secureDevelopmentSpaceManagerApi from "./secure-development-space-manager-api";

const call = async (path: string, method = "GET") => {
	const url = new URL(`http://localhost${path}`);
	const ctx = {
		url,
		path: url.pathname,
		method,
		req: new Request(url, { method }),
		body: async () => null,
	} as unknown as Parameters<
		typeof secureDevelopmentSpaceManagerApi.handle
	>[0];
	return await secureDevelopmentSpaceManagerApi.handle(ctx);
};

test("secure-development-space-manager returns 404 on all requests", async () => {
	const res1 = await call("/secure-development-space-manager/api", "GET");
	expect(res1).toBeDefined();
	expect(res1?.status).toBe(404);
	const data1 = await res1?.json();
	expect(data1?.errorCode).toBe("NOT_FOUND");
	expect(data1?.errorName).toBe("Default:NotFound");

	const res2 = await call("/secure-development-space-manager/api/spaces/create", "POST");
	expect(res2).toBeDefined();
	expect(res2?.status).toBe(404);
	const data2 = await res2?.json();
	expect(data2?.errorCode).toBe("NOT_FOUND");
	expect(data2?.errorName).toBe("Default:NotFound");

	const res3 = await call("/some/other/path", "GET");
	expect(res3).toBeUndefined();
});
