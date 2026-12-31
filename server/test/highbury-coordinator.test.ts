import { expect, test } from "bun:test";
import highburyCoordinator from "../services/highbury-coordinator-api";

const call = async (path: string, method = "GET") => {
	const url = new URL(`http://localhost${path}`);
	return highburyCoordinator.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => ({}),
	});
};

test("every request under the prefix returns the endpoint-not-found error", async () => {
	for (const [path, method] of [
		["/hb-coordinator/api", "GET"],
		["/hb-coordinator/api/ri.highbury.main.index.missing", "GET"],
		["/hb-coordinator/api/indices", "POST"],
	] as const) {
		const res = await call(path, method);
		expect(res?.status).toBe(404);
		expect(await res?.json()).toMatchObject({
			errorCode: "NOT_FOUND",
			errorName: "Default:NotFound",
			parameters: { service: "HighburyCoordinatorService", method, path },
		});
	}
});

test("requests outside the prefix are not handled", async () => {
	expect(await call("/hb-coordinator/apix")).toBeUndefined();
	expect(await call("/other/api")).toBeUndefined();
});
