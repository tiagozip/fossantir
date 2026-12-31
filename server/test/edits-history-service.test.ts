import { expect, test } from "bun:test";
import type { Ctx } from "../router";
import actions from "../services/actions";
import { actionsEditsHistoryService as history } from "../services/edits";

const call = async (service: typeof actions | typeof history, path: string, body: unknown) => {
	const url = new URL(`http://localhost/actions/api${path}`);
	const response = await service.handle({ path: url.pathname, url, method: "POST", req: new Request(url, { method: "POST" }), body: async () => body } satisfies Ctx);
	expect(response?.status).toBe(200);
	return response!.json();
};

test("history filters recorded action edits and reports counts for requested types", async () => {
	const object = { objectTypeRid: "ri.ontology.main.object-type.airports", primaryKey: { code: "JFK" } };
	const { actionRid } = await call(actions, "/actions/async", { actionTypeRid: "ri.actions.main.action-type.modify-airports", parameters: {
		"ri.actions.main.parameter.modify-airports.objectRid": "ri.phonograph2-objects.main.object.airports.JFK",
		"ri.actions.main.parameter.modify-airports.city": "History city",
	} });
	const filtered = await call(history, "/edits-history/actions/getObjectEditsWithFilters", { object, filter: { actionRids: [actionRid] } });
	expect(filtered.edits).toHaveLength(1);
	expect(filtered.edits[0].actionRid).toBe(actionRid);
	const bulk = await call(history, "/edits-history/actions/getBulkObjectEdits", { objectLocators: [object], filter: { actionRids: [actionRid] } });
	expect(bulk.edits[0].objectEdit.actionRid).toBe(actionRid);
	expect(bulk.edits[0].objectLocator).toEqual(object);
	const excluded = await call(history, "/edits-history/actions/getObjectEditsWithFilters", { object, filter: { actionRids: ["missing"] } });
	expect(excluded.edits).toEqual([]);
	const status = await call(history, "/edits-history/actions/getEditsHistoryStatus", { objectTypeRids: [object.objectTypeRid, "missing"] });
	expect(status.statuses[object.objectTypeRid].editCount).toBeGreaterThan(0);
	expect(status.statuses.missing.editCount).toBe(0);
});
