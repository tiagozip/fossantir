import { expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

await loadServices();

const call = async (method: string, path: string, body?: unknown) => {
	const url = new URL(`http://localhost/actions/api${path}`);
	const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) }), url, url.pathname);
	if (!response?.ok) throw new Error(`${method} ${path}: ${await response?.text()}`);
	return response.json();
};

const actionTypeRid = "ri.actions.main.action-type.modify-airports";
const typeRid = "ri.ontology.main.object-type.airports";
const edit = (city: string) => ({ actionTypeRid, parameters: {
	"ri.actions.main.parameter.modify-airports.objectRid": "ri.phonograph2-objects.main.object.airports.JFK",
	"ri.actions.main.parameter.modify-airports.city": city,
} });

test("table edits and asynchronous actions expose their recorded changes and revert eligibility", async () => {
	const legacy = await call("POST", "/actions/apply/table-edit", { actions: [edit("First batch")] });
	const first = legacy.responses[0].actionRid;
	const v2 = await call("POST", "/actions/apply/table-edit-v2", { actions: [{ requestId: "row", request: edit("Second batch") }] });
	const second = v2.responses.responses.row.success.actionRid;
	const { actionRid } = await call("POST", "/actions/async", edit("Async edit"));
	const changes = await call("GET", `/actions/edits/${actionRid}`);
	expect(changes.edits[0].properties.city).toBe("Async edit");
	expect((await call("GET", `/actions/edits/${first}`)).edits[0].properties.city).toBe("First batch");
	for (const path of ["/actions/edits-v2", "/actions/edits-v3"]) {
		const batch = await call("POST", path, { actionRids: [second, actionRid] });
		expect(batch.actionEdits[second].compactEditsData.editedObjectTypes).toEqual([typeRid]);
		expect(Object.keys(batch.actionEdits)).toEqual([second, actionRid]);
	}
	const status = await call("GET", `/actions/getApplyStatus/${actionRid}`);
	expect(status.status.actionSubmitted.stages.actionWritingOntologyEdits.status.completed.finishedAt).toBe(changes.attribution.timestamp);
	expect((await call("POST", "/actions/revert/validate", { actionRid })).type).toBe("valid");
	expect((await call("POST", "/actions/revert/validate", { actionRid: first })).invalid.type).toBe("laterEdits");
	const features = await call("POST", "/actions/features", { actionTypeRids: [actionTypeRid, "missing"] });
	expect(features.supportedFeatures).toEqual({ [actionTypeRid]: { tableEditApplyActionV2: { type: "supported", supported: { maxBatchSize: 1000 } } } });
});
