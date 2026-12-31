import { expect, test } from "bun:test";
import vector from "./vector";

const call = async (path: string, method = "GET") => {
	const url = new URL(`http://localhost/vector/api${path}`);
	const response = await vector.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => ({}),
	});
	return response as Response;
};

test("getAvailablePackages returns the packageInfos shape the client destructures", async () => {
	const response = await call("/packages");
	expect(response.status).toBe(200);
	const { packageInfos } = await response.json();
	expect(Array.isArray(packageInfos)).toBe(true);
});

test("getUnpinnableCondaPackages returns the specs shape the client destructures", async () => {
	const response = await call("/getUnpinnableCondaPackages");
	expect(response.status).toBe(200);
	expect(await response.json()).toEqual({
		specs: [],
		unpinnableCondaPackages: [],
	});
});
