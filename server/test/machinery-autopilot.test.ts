import { expect, test } from "bun:test";
import machinery from "../services/machinery";

const call = async (method: string, suffix: string, value?: unknown) => {
	const url = new URL(`http://localhost/machinery/api${suffix}`);
	const response = await machinery.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => value ?? {},
	} as never);
	if (!response) throw new Error(`Unhandled ${suffix}`);
	return response;
};

test("autopilot-edits-history-analysis returns empty results", async () => {
	const edits = await (
		await call(
			"POST",
			"/autopilot-edits-history-analysis/get-analyzed-edits-history-for-object",
			{},
		)
	).json();
	expect(edits).toEqual({ analyzedEdits: [], pageToken: null });

	const transitions = await (
		await call("POST", "/autopilot-edits-history-analysis/get-transitions", {})
	).json();
	expect(transitions).toEqual({ discoveredTransitions: {} });
});

test("getBulkObjectSetName returns names for known resources and leaves out unknown ones", async () => {
	const name = `Test ${crypto.randomUUID().slice(0, 8)}`;
	const created = await (
		await call("POST", "/autopilot/create", {
			folderRid: "ri.compass.main.folder.home",
			name,
			definition: { v1: true },
		})
	).json();

	const response = await (
		await call("POST", "/autopilot/getBulkObjectSetName", {
			objectSetsWithContext: [
				{ objectSetRid: created.rid },
				{ objectSetRid: "ri.object-set.main.temporary-object-set.unknown" },
			],
		})
	).json();
	expect(response).toEqual({ names: { [created.rid]: { name } } });
});
