import { beforeEach, describe, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";
import { editLog } from "../services/edits";

await loadServices();

const call = async (method: string, urlPath: string, body?: unknown) => {
	const url = new URL(`http://localhost${urlPath}`);
	const req = new Request(url, {
		method,
		headers: body ? { "content-type": "application/json" } : {},
		body: body ? JSON.stringify(body) : undefined,
	});
	const res = await dispatch(req, url, url.pathname);
	if (!res) throw new Error("expected response");
	return { status: res.status, data: await res.json() };
};

describe("edits service and EditsHistoryService", () => {
	beforeEach(() => {
		editLog.length = 0;
		editLog.push(
			{
				object: {
					objectTypeRid: "ri.ontology.main.object-type.aircraft",
					primaryKey: { tail_number: "N100" },
				},
				entry: {
					actionRid: "ri.actions.main.action.1",
					actionTypeRid: "ri.actions.main.action-type.create-aircraft",
					edit: { type: "create", properties: { tail_number: "N100" } },
					attribution: { timestamp: "2026-01-01T10:00:00.000Z", user: "u1" },
					editsVersion: "1",
				},
				branchRid: "ri.ontology.main.branch.main",
			},
			{
				object: {
					objectTypeRid: "ri.ontology.main.object-type.aircraft",
					primaryKey: { tail_number: "N100" },
				},
				entry: {
					actionRid: "ri.actions.main.action.2",
					actionTypeRid: "ri.actions.main.action-type.modify-aircraft",
					edit: { type: "modify", properties: { tail_number: "N100" } },
					attribution: { timestamp: "2026-01-02T10:00:00.000Z", user: "u2" },
					editsVersion: "2",
				},
				branchRid: "ri.ontology.main.branch.dev",
			},
			{
				object: {
					objectTypeRid: "ri.ontology.main.object-type.aircraft",
					primaryKey: { tail_number: "N100" },
				},
				entry: {
					actionRid: "ri.actions.main.action.3",
					actionTypeRid: "ri.actions.main.action-type.modify-aircraft",
					edit: { type: "modify", properties: { tail_number: "N100" } },
					attribution: { timestamp: "2026-01-03T10:00:00.000Z", user: "u1" },
					editsVersion: "3",
				},
				branchRid: "ri.ontology.main.branch.main",
				scenarioRid: "ri.actions.main.scenario.s1",
			},
			{
				object: {
					objectTypeRid: "ri.ontology.main.object-type.airport",
					primaryKey: { code: "SFO" },
				},
				entry: {
					actionRid: "ri.actions.main.action.4",
					actionTypeRid: "ri.actions.main.action-type.create-airport",
					edit: { type: "create", properties: { code: "SFO" } },
					attribution: { timestamp: "2026-01-04T10:00:00.000Z", user: "u1" },
					editsVersion: "4",
				},
				branchRid: "ri.ontology.main.branch.main",
			},
		);
	});

	test("getObjectEdits and getObjectEditsWithFilters filter by branchRid and scenarioRid on both /edits/api and /actions/api", async () => {
		const mainRes = await call(
			"POST",
			"/actions/api/edits-history/actions/getObjectEdits?branchRid=ri.ontology.main.branch.main",
			{
				object: {
					objectTypeRid: "ri.ontology.main.object-type.aircraft",
					primaryKey: { tail_number: { type: "string", string: "N100" } },
				},
			},
		);
		expect(mainRes.status).toBe(200);
		expect(mainRes.data.edits).toHaveLength(1);
		expect(mainRes.data.edits[0].editsVersion).toBe("1");

		const devRes = await call(
			"POST",
			"/edits/api/edits-history/actions/getObjectEditsWithFilters?branchRid=ri.ontology.main.branch.dev",
			{
				object: {
					objectTypeRid: "ri.ontology.main.object-type.aircraft",
					primaryKey: { tail_number: "N100" },
				},
			},
		);
		expect(devRes.status).toBe(200);
		expect(devRes.data.edits).toHaveLength(1);
		expect(devRes.data.edits[0].editsVersion).toBe("2");

		const scenarioRes = await call(
			"POST",
			"/actions/api/edits-history/actions/getObjectEdits?branchRid=ri.ontology.main.branch.main&scenarioRid=ri.actions.main.scenario.s1",
			{
				object: {
					objectTypeRid: "ri.ontology.main.object-type.aircraft",
					primaryKey: { tail_number: "N100" },
				},
			},
		);
		expect(scenarioRes.status).toBe(200);
		expect(scenarioRes.data.edits).toHaveLength(1);
		expect(scenarioRes.data.edits[0].editsVersion).toBe("3");
	});

	test("getEditsHistoryStatus, getBulkObjectEdits, getObjectTypeEdits and deleteEditsHistoryObjectTypes work on /actions/api and /edits/api", async () => {
		const statusRes = await call(
			"POST",
			"/actions/api/edits-history/actions/getEditsHistoryStatus?branchRid=ri.ontology.main.branch.main",
			{ objectTypeRids: ["ri.ontology.main.object-type.aircraft"] },
		);
		expect(statusRes.status).toBe(200);
		expect(statusRes.data.status).toBe("INITIALIZED");
		expect(
			statusRes.data.statuses["ri.ontology.main.object-type.aircraft"].status,
		).toBe("INITIALIZED");

		const typeEditsRes = await call(
			"POST",
			"/actions/api/edits-history/actions/getObjectTypeEdits",
			{
				objectTypeRid: "ri.ontology.main.object-type.aircraft",
				filter: {
					type: "actionRids",
					actionRids: { actionRids: ["ri.actions.main.action.1"] },
				},
				sortOrder: { type: "oldestFirst", oldestFirst: {} },
			},
		);
		expect(typeEditsRes.status).toBe(200);
		expect(typeEditsRes.data.edits).toHaveLength(1);
		expect(typeEditsRes.data.edits[0].primaryKey).toEqual({
			tail_number: "N100",
		});
		expect(typeEditsRes.data.edits[0].objectEdit.actionRid).toBe(
			"ri.actions.main.action.1",
		);

		const bulkRes = await call(
			"POST",
			"/edits/api/edits-history/actions/getBulkObjectEdits",
			{
				objectLocators: [
					{
						objectTypeRid: "ri.ontology.main.object-type.aircraft",
						primaryKey: { tail_number: { type: "string", string: "N100" } },
					},
					{
						objectTypeRid: "ri.ontology.main.object-type.airport",
						primaryKey: { code: "SFO" },
					},
				],
				sortOrder: { type: "oldestFirst", oldestFirst: {} },
			},
		);
		expect(bulkRes.status).toBe(200);
		expect(bulkRes.data.edits).toHaveLength(3);
		expect(bulkRes.data.edits[0].objectLocator.objectTypeRid).toBe(
			"ri.ontology.main.object-type.aircraft",
		);
		expect(bulkRes.data.edits[2].objectLocator.objectTypeRid).toBe(
			"ri.ontology.main.object-type.airport",
		);

		const delTypeRes = await call(
			"POST",
			"/actions/api/edits-history/actions/deleteEditsHistoryObjectTypes?ontologyRid=ri.ontology.main.ontology.default",
			{ objectTypeRids: ["ri.ontology.main.object-type.airport"] },
		);
		expect(delTypeRes.status).toBe(200);
		expect(delTypeRes.data.deletedCount).toBe(1);
		expect(
			editLog.some(
				(e) =>
					e.object.objectTypeRid === "ri.ontology.main.object-type.airport",
			),
		).toBe(false);
	});

	test("compactEdits, deleteEditsHistoryEntries and deleteEdits mutate editLog", async () => {
		editLog.push({
			object: {
				objectTypeRid: "ri.ontology.main.object-type.aircraft",
				primaryKey: { tail_number: "N100" },
			},
			entry: {
				actionRid: "ri.actions.main.action.5",
				edit: { type: "modify", properties: { tail_number: "N100" } },
				attribution: { timestamp: "2026-01-05T10:00:00.000Z", user: "u1" },
				editsVersion: "5",
			},
		});

		const compactRes = await call("POST", "/edits/api/edits/compact", {
			type: "objectTypeId",
			objectTypeId: "aircraft",
		});
		expect(compactRes.status).toBe(200);
		expect(compactRes.data.compactedCount).toBe(2);

		const remainingAircraft = editLog.filter(
			(e) =>
				e.object.objectTypeRid === "ri.ontology.main.object-type.aircraft" &&
				!e.scenarioRid,
		);
		expect(remainingAircraft).toHaveLength(1);
		expect(remainingAircraft[0].entry.editsVersion).toBe("5");

		const delEntriesRes = await call(
			"POST",
			"/actions/api/edits/deleteEditsHistoryEntries",
			{
				modificationTypes: ["MODIFY"],
			},
		);
		expect(delEntriesRes.status).toBe(200);
		expect(delEntriesRes.data.deletedCount).toBe(1);

		const delAllRes = await call("DELETE", "/edits/api/edits", {
			objectTypeRids: ["ri.ontology.main.object-type.airport"],
		});
		expect(delAllRes.status).toBe(200);
		expect(delAllRes.data.deletedCount).toBe(1);
	});
});
