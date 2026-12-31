import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

beforeAll(async () => { await loadServices(); });

const call = async (method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await dispatch(new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: value === undefined ? undefined : JSON.stringify(value),
	}), url, url.pathname);
	expect(response?.status).toBe(200);
	return response?.json();
};

test("pipeline builder preferences persist and read back", async () => {
	const edgeType = { type: "straight", straight: {} };
	const updated = await call("PUT", "/pipeline-builder-settings", { edgeType });
	expect(updated.edgeType).toEqual(edgeType);
	expect((await call("GET", "/pipeline-builder-settings")).edgeType).toEqual(edgeType);
});

