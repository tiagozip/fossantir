import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { currentUser } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (method: "GET" | "PUT", value?: unknown) => {
	const url = new URL("http://localhost/ai-fde/api/pipeline-builder-settings");
	const response = await dispatch(
		new Request(url, {
			method,
			headers: { "content-type": "application/json" },
			body: value === undefined ? undefined : JSON.stringify(value),
		}),
		url,
		url.pathname,
	);
	expect(response?.status).toBe(200);
	return response?.json();
};

test("pipeline builder preferences round-trip through ai-fde and the per-user postgres record", async () => {
	const initial = await call("GET");
	expect(typeof initial.edgeType.type).toBe("string");
	const edgeType = { type: "straight", straight: { radius: 42 } };
	const updated = await call("PUT", { edgeType, displayDensity: "compact" });
	expect(updated.edgeType).toEqual(edgeType);
	expect((await call("GET")).displayDensity).toBe("compact");
	await call("PUT", { showLabels: false });
	const result = await call("GET");
	expect(result.edgeType).toEqual(edgeType);
	expect(result.showLabels).toBe(false);
	expect(await kvGet("eddie", `builder-user-settings:${currentUser().id}`)).toEqual(result);
});
