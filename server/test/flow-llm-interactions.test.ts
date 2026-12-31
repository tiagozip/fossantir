import { expect, test } from "bun:test";
import { aipSettings, setAipEnabled } from "../lib/aip-settings";
import { dispatch, loadServices } from "../router";

const call = async (path: string, input: unknown = {}) => {
	const url = new URL(path, "http://localhost");
	const response = await dispatch(new Request(url, {
		method: "POST",
		body: JSON.stringify(input),
		headers: { "content-type": "application/json" },
	}), url, url.pathname);
	expect(response?.status).toBe(200);
	if (!response) throw new Error(`unhandled ${path}`);
	return response.json();
};

test("flow AIP capability follows persisted instance settings", async () => {
	await loadServices();
	const previous = await aipSettings();
	try {
		await setAipEnabled(false);
		expect(await call("/flow/api/aip-enabled")).toEqual({ enabled: false, aipEnabled: false });
		await setAipEnabled(true);
		expect(await call("/flow/api/aip-enabled")).toEqual({ enabled: true, aipEnabled: true });
	} finally {
		await setAipEnabled(previous.enabled);
	}
});

test("flow explanation computes ordered workflow steps from tagged client nodes", async () => {
	await loadServices();
	const empty = await call("/flow/api/explain", { nodes: [] });
	expect(empty.description).toBe("This workflow has no explainable nodes yet.");
	const single = await call("/flow/api/explain", {
		nodes: [{ type: "objectNode", objectNode: { objectName: "Orders" } }],
	});
	expect(single.description).toBe("This 1-step workflow will read Orders.");
	const multiple = await call("/flow/api/explain", {
		nodes: [
			{ type: "objectNode", objectNode: { objectName: "Orders" } },
			{ type: "actionNode", actionNode: { actionName: "Approve" } },
			{ type: "workshopNode", workshopNode: { workshopName: "Operations" } },
			{ type: "unrecognized" },
		],
	});
	expect(multiple.description).toBe("This 3-step workflow will read Orders, then apply Approve, and finally run Operations.");
	expect(multiple.summary).toBe(multiple.description);
	expect(multiple.explanation).toBe(multiple.description);
	const reordered = await call("/flow/api/explain", {
		nodes: [
			{ type: "actionNode", actionNode: { actionName: "Approve" } },
			{ type: "objectNode", objectNode: { objectName: "Orders" } },
			{ type: "workshopNode", workshopNode: { workshopName: "Operations" } },
		],
	});
	expect(reordered.description).toBe("This 3-step workflow will apply Approve, then read Orders, and finally run Operations.");
});
