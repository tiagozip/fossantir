import { expect, test } from "bun:test";
import { recordsNow, warmRecords } from "../lib/dataset-records";
import { registerExtraSeed } from "../lib/seed-extra";
import ontologyMetadata from "../services/ontology-metadata";
import { ontologyV2ActionsService as service } from "../services/ontology-v2-actions";

registerExtraSeed();

const base = "/api/v2/ontologies/fossantir/actions";
const airportsRid = "ri.foundry.main.dataset.airports";

const post = async (path: string, payload: unknown = {}) => {
	const url = new URL(`http://localhost${path}`);
	const response = await service.handle({
		req: new Request(url, { method: "POST" }),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => payload,
	});
	if (!response) throw new Error(`unhandled ${path}`);
	return { status: response.status, data: await response.json() };
};

const airport = async (code: string) => {
	await warmRecords(airportsRid);
	return (recordsNow(airportsRid) as Record<string, string>[]).find(
		(row) => row.code === code,
	);
};

test("create, modify and delete demo actions apply and read back", async () => {
	const created = await post(`${base}/create-airports/apply`, {
		parameters: { code: "PDX", city: "Portland", lat: 45.59, lon: -122.6 },
		options: { returnEdits: "ALL" },
	});
	expect(created.status).toBe(200);
	expect(created.data.validation.result).toBe("VALID");
	expect(created.data.validation.parameters.code).toEqual({
		result: "VALID",
		evaluatedConstraints: [],
		required: true,
	});
	expect(created.data.edits).toEqual({
		type: "edits",
		edits: [{ type: "addObject", primaryKey: "PDX", objectType: "airports" }],
		addedObjectCount: 1,
		modifiedObjectsCount: 0,
		deletedObjectsCount: 0,
		addedLinksCount: 0,
		deletedLinksCount: 0,
		editedObjectTypes: ["airports"],
	});
	expect((await airport("PDX"))?.city).toBe("Portland");

	const modified = await post(`${base}/modify-airports/apply`, {
		parameters: { objectRid: "PDX", city: "Portland OR" },
		options: { returnEdits: "ALL" },
	});
	expect(modified.status).toBe(200);
	expect(modified.data.edits.edits).toEqual([
		{ type: "modifyObject", primaryKey: "PDX", objectType: "airports" },
	]);
	expect(modified.data.edits.modifiedObjectsCount).toBe(1);
	expect((await airport("PDX"))?.city).toBe("Portland OR");

	const deleted = await post(`${base}/delete-airports/apply`, {
		parameters: { objectRid: "PDX" },
		options: { returnEdits: "ALL" },
	});
	expect(deleted.status).toBe(200);
	expect(deleted.data.edits.edits).toEqual([
		{ type: "deleteObject", primaryKey: "PDX", objectType: "airports" },
	]);
	expect(deleted.data.edits.deletedObjectsCount).toBe(1);
	expect(await airport("PDX")).toBeUndefined();
});

test("returnEdits NONE omits edits", async () => {
	const created = await post(`${base}/create-airports/apply`, {
		parameters: { code: "ABQ", city: "Albuquerque" },
		options: { returnEdits: "NONE" },
	});
	expect(created.status).toBe(200);
	expect(created.data.edits).toBeUndefined();
	expect(created.data.validation.result).toBe("VALID");
	expect((await airport("ABQ"))?.city).toBe("Albuquerque");
});

test("VALIDATE_ONLY writes nothing", async () => {
	const dry = await post(`${base}/create-airports/apply`, {
		parameters: { code: "DRY", city: "Dryville" },
		options: { mode: "VALIDATE_ONLY", returnEdits: "ALL" },
	});
	expect(dry.status).toBe(200);
	expect(dry.data.validation.result).toBe("VALID");
	expect(dry.data.edits).toBeUndefined();
	expect(await airport("DRY")).toBeUndefined();

	const modify = await post(`${base}/modify-airports/apply`, {
		parameters: { objectRid: "JFK", city: "Nowhere" },
		options: { mode: "VALIDATE_ONLY" },
	});
	expect(modify.data.validation.result).toBe("VALID");
	expect((await airport("JFK"))?.city).toBe("New York");
});

test("validate returns per parameter results", async () => {
	const unknown = await post(`${base}/validate-airports/validate`, {});
	expect(unknown.status).toBe(404);
	expect(unknown.data.errorName).toBe("ActionNotFound");

	const valid = await post(`${base}/modify-airports/validate`, {
		parameters: { objectRid: "LAX", city: "LA" },
	});
	expect(valid.status).toBe(200);
	expect(valid.data.result).toBe("VALID");
	expect(valid.data.submissionCriteria).toEqual([]);

	const invalid = await post(`${base}/create-airports/validate`, {
		parameters: { code: "JFK", city: "Dup" },
	});
	expect(invalid.status).toBe(200);
	expect(invalid.data.result).toBe("INVALID");
	expect(invalid.data.parameters.code.result).toBe("INVALID");
	expect(invalid.data.parameters.city.result).toBe("VALID");
});

test("failing validation maps to conjure errors", async () => {
	const duplicate = await post(`${base}/create-airports/apply`, {
		parameters: { code: "JFK", city: "Dup" },
		options: { returnEdits: "ALL" },
	});
	expect(duplicate.status).toBe(400);
	expect(duplicate.data.errorCode).toBe("INVALID_ARGUMENT");
	expect(duplicate.data.errorName).toBe("ActionValidationFailed");
	expect(duplicate.data.parameters.actionType).toBe("create-airports");

	const number = await post(`${base}/create-airports/apply`, {
		parameters: { code: "NUM", city: "Numville", lat: "north" },
	});
	expect(number.status).toBe(400);
	expect(number.data.errorName).toBe("ActionValidationFailed");
	expect(await airport("NUM")).toBeUndefined();

	const extra = await post(`${base}/create-airports/apply`, {
		parameters: { code: "UNK", nope: 1 },
	});
	expect(extra.status).toBe(400);

	const missing = await post(`${base}/modify-airports/apply`, {
		parameters: { objectRid: "ZZZ", city: "Ghost" },
	});
	expect(missing.status).toBe(404);
	expect(missing.data.errorCode).toBe("NOT_FOUND");
	expect(missing.data.errorName).toBe("ParameterObjectNotFound");
	expect(missing.data.parameters.objectType).toBe("airports");

	const action = await post(`${base}/nothing-here/apply`, { parameters: {} });
	expect(action.status).toBe(404);
	expect(action.data.errorName).toBe("ActionNotFound");
});

test("applyBatch applies three requests and reads them back", async () => {
	const batch = await post(`${base}/create-airports/applyBatch`, {
		requests: [
			{ parameters: { code: "B01", city: "Batch one" } },
			{ parameters: { code: "B02", city: "Batch two" } },
			{ parameters: { code: "B03", city: "Batch three" } },
		],
		options: { returnEdits: "ALL" },
	});
	expect(batch.status).toBe(200);
	expect(batch.data.edits.addedObjectCount).toBe(3);
	expect(
		batch.data.edits.edits.map((edit: { primaryKey: string }) => edit.primaryKey),
	).toEqual(["B01", "B02", "B03"]);
	expect((await airport("B02"))?.city).toBe("Batch two");

	const none = await post(`${base}/delete-airports/applyBatch`, {
		requests: [
			{ parameters: { objectRid: "B01" } },
			{ parameters: { objectRid: "B02" } },
			{ parameters: { objectRid: "B03" } },
		],
		options: { returnEdits: "NONE" },
	});
	expect(none.status).toBe(200);
	expect(none.data).toEqual({});
	expect(await airport("B01")).toBeUndefined();
	expect(await airport("B03")).toBeUndefined();
});

test("applyBatch rejects the whole batch when one request is invalid", async () => {
	const batch = await post(`${base}/create-airports/applyBatch`, {
		requests: [
			{ parameters: { code: "OK1", city: "Fine" } },
			{ parameters: { code: "JFK", city: "Dup" } },
		],
	});
	expect(batch.status).toBe(400);
	expect(batch.data.errorName).toBe("ActionValidationFailed");
	expect(await airport("OK1")).toBeUndefined();

	const empty = await post(`${base}/create-airports/applyBatch`, {
		requests: [],
	});
	expect(empty.status).toBe(400);
});

test("custom actions apply with typed primary keys", async () => {
	const suffix = crypto.randomUUID().slice(0, 8);
	const url = new URL("http://localhost/ontology-metadata/api/ontology/v2/modify");
	const created = await ontologyMetadata.handle({
		req: new Request(url, { method: "POST" }),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => ({
			actionTypesToCreate: {
				clientAction: {
					apiName: `create-flight-${suffix}`,
					displayMetadata: { displayName: "Create flight" },
					logic: {
						rules: [
							{
								type: "addObjectRule",
								addObjectRule: {
									objectTypeId: "flights",
									propertyValues: {
										flight_id: {
											type: "parameterId",
											parameterId: "flight_id",
										},
									},
									logicRuleIdentifier: {
										type: "logicRuleIdInRequest",
										logicRuleIdInRequest: "r1",
									},
								},
							},
						],
					},
					parameters: {
						flight_id: {
							type: { type: "integer", integer: {} },
							displayMetadata: { displayName: "Flight id" },
							validation: { defaultValidation: {} },
						},
					},
					parameterOrdering: ["flight_id"],
				},
			},
		}),
	});
	expect(created?.status).toBe(200);
	const applied = await post(`${base}/create-flight-${suffix}/apply`, {
		parameters: { flight_id: 9100 + Math.floor(Math.random() * 800) },
		options: { returnEdits: "ALL" },
	});
	expect(applied.status).toBe(200);
	expect(applied.data.edits.edits[0].type).toBe("addObject");
	expect(applied.data.edits.edits[0].objectType).toBe("flights");
	expect(typeof applied.data.edits.edits[0].primaryKey).toBe("number");
});

test("returnEdits ALL_V2_WITH_DELETIONS returns edits like ALL", async () => {
	const created = await post(`${base}/create-airports/apply`, {
		parameters: { code: "ABV", city: "Abuja" },
		options: { returnEdits: "ALL_V2_WITH_DELETIONS" },
	});
	expect(created.status).toBe(200);
	expect(created.data.edits.type).toBe("edits");
	expect(created.data.edits.addedObjectCount).toBe(1);
});
