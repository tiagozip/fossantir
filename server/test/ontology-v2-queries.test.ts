import { expect, test } from "bun:test";
import ontologyQueries, {
	decodeValue,
	encodeValue,
} from "../services/ontology-v2-queries";
import registry, {
	getFunctionRecord,
	publishLogicFunction,
} from "../services/function-registry";

const registryCall = async (path: string, payload?: unknown) => {
	const url = new URL(`http://localhost/function-registry/api${path}`);
	const method = payload === undefined ? "GET" : "POST";
	const response = await registry.handle({
		path: url.pathname,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => payload,
	});
	if (!response) throw new Error("Registry did not handle the request");
	return response;
};

const queryCall = async (queryApiName: string, parameters: unknown, version?: string) => {
	const search = version ? `?version=${version}` : "";
	const url = new URL(
		`http://localhost/api/v2/ontologies/ontology-test/queries/${queryApiName}/execute${search}`,
	);
	const response = await ontologyQueries.handle({
		path: url.pathname,
		url,
		method: "POST",
		req: new Request(url, { method: "POST" }),
		body: async () => ({ parameters }),
	});
	if (!response) throw new Error("Query service did not handle the request");
	return response;
};

const registerQuery = async (
	apiName: string,
	executorName: string,
	inputs: Record<string, unknown>[],
) => {
	const created = (await (
		await registryCall("/functions", { displayName: apiName })
	).json()) as { functionRid: string };
	const functionRid = created.functionRid;
	await registryCall("/functions/batch/specs/register", {
		requests: [
			{
				functionRid,
				spec: {
					rid: functionRid,
					version: "1.0.0",
					registeredTime: "2026-11-20T12:00:00.000Z",
					locator: { type: "external", external: { name: executorName } },
					inputs,
					customTypes: [],
					logicalTypes: [],
				},
			},
		],
	});
	const record = getFunctionRecord(functionRid);
	if (!record) throw new Error(`function ${apiName} was not registered`);
	record.apiName = apiName;
	return functionRid;
};

const doubleList = {
	type: "list",
	list: { elementsType: { type: "double", double: {} } },
};

const amountsInput = { name: "amounts", required: true, dataType: doubleList };

const employeeRef = (id: string) => ({ __apiName: "Employee", __primaryKey: id });

const echoInputs = [
	{ name: "label", required: true, dataType: { type: "string", string: {} } },
	{ name: "opened", required: false, dataType: { type: "date", date: {} } },
	{ name: "due", required: false, dataType: { type: "timestamp", timestamp: {} } },
	{
		name: "tags",
		required: false,
		dataType: { type: "set", set: { elementsType: { type: "string", string: {} } } },
	},
	{ name: "owner", required: false, dataType: { type: "object", object: {} } },
	{ name: "employees", required: false, dataType: { type: "objectSet", objectSet: {} } },
	{
		name: "profile",
		required: false,
		dataType: {
			type: "struct",
			struct: {
				fields: [
					{ name: "name", dataType: { type: "string", string: {} } },
					{ name: "hiredOn", dataType: { type: "date", date: {} } },
				],
			},
		},
	},
];

await registerQuery("v2TestSum", "sum", [amountsInput]);
await registerQuery("v2TestEcho", "echo", echoInputs);
await registerQuery("v2TestLoose", "sum", [{ name: "values", required: true }]);
publishLogicFunction({
	logicRid: "ri.logic.main.logic.v2-test",
	logicFunctionId: "missing-function",
	logicVersion: "ri.logic.main.version.v2-test",
	displayName: "Missing logic function",
	apiName: "v2TestMissingLogic",
	inputs: [],
});

test("a query returning a number encodes the value as a plain number", async () => {
	const response = await queryCall("v2TestSum", { amounts: [1.5, 2.5, 3] });
	expect(response.status).toBe(200);
	expect(await response.json()).toEqual({ value: 7 });
});

test("the version query parameter selects the registered version", async () => {
	const response = await queryCall("v2TestSum", { amounts: [4] }, "1.0.0");
	expect(await response.json()).toEqual({ value: 4 });
});

test("a query returning a struct encodes dates, timestamps, sets, references and object sets", async () => {
	const response = await queryCall("v2TestEcho", {
		label: "quarterly",
		opened: "2026-11-20",
		due: "2026-11-30T09:15:00Z",
		tags: ["ops", "ops", "finance"],
		owner: employeeRef("e-1"),
		employees: [employeeRef("e-2"), employeeRef("e-3")],
		profile: { name: "ada", hiredOn: "2020-01-02" },
	});
	expect(response.status).toBe(200);
	expect(await response.json()).toEqual({
		value: {
			label: "quarterly",
			opened: "2026-11-20",
			due: "2026-11-30T09:15:00.000Z",
			tags: ["ops", "finance"],
			owner: employeeRef("e-1"),
			employees: [employeeRef("e-2"), employeeRef("e-3")],
			profile: { name: "ada", hiredOn: "2020-01-02" },
		},
	});
});

test("optional parameters the caller omits are not sent to the function", async () => {
	const response = await queryCall("v2TestEcho", { label: "bare" });
	expect(await response.json()).toEqual({ value: { label: "bare" } });
});

test("an unknown query returns QueryNotFound", async () => {
	const response = await queryCall("v2TestDoesNotExist", {});
	expect(response.status).toBe(404);
	expect(await response.json()).toMatchObject({
		errorCode: "NOT_FOUND",
		errorName: "Ontologies:QueryNotFound",
		parameters: { query: "v2TestDoesNotExist" },
	});
});

test("an unregistered version returns QueryNotFound", async () => {
	const response = await queryCall("v2TestSum", { amounts: [1] }, "9.9.9");
	expect(response.status).toBe(404);
	expect(await response.json()).toMatchObject({
		errorName: "Ontologies:QueryNotFound",
	});
});

test("a missing required parameter returns InvalidParameterValue", async () => {
	const response = await queryCall("v2TestSum", {});
	expect(response.status).toBe(400);
	expect(await response.json()).toMatchObject({
		errorCode: "INVALID_ARGUMENT",
		errorName: "Ontologies:InvalidParameterValue",
		parameters: { parameterId: "amounts" },
	});
});

test("a value of the wrong type returns InvalidParameterValue", async () => {
	const response = await queryCall("v2TestSum", { amounts: ["x"] });
	expect(response.status).toBe(400);
	expect(await response.json()).toMatchObject({
		errorName: "Ontologies:InvalidParameterValue",
		parameters: { parameterId: "amounts" },
	});
});

test("an unknown parameter name returns InvalidParameterValue", async () => {
	const response = await queryCall("v2TestSum", { amounts: [1], extra: 2 });
	expect(response.status).toBe(400);
	expect(await response.json()).toMatchObject({
		parameters: { parameterId: "extra" },
	});
});

test("an impossible calendar date returns InvalidParameterValue", async () => {
	const response = await queryCall("v2TestEcho", { label: "x", opened: "2026-02-30" });
	expect(response.status).toBe(400);
	expect(await response.json()).toMatchObject({
		parameters: { parameterId: "opened" },
	});
});

test("a set sent as a scalar returns InvalidParameterValue", async () => {
	const response = await queryCall("v2TestEcho", { label: "x", tags: "ops" });
	expect(response.status).toBe(400);
	expect(await response.json()).toMatchObject({
		parameters: { parameterId: "tags" },
	});
});

test("a function rejecting its input returns InvalidParameterValue", async () => {
	const response = await queryCall("v2TestLoose", { values: ["x"] });
	expect(response.status).toBe(400);
	expect(await response.json()).toMatchObject({
		errorName: "Ontologies:InvalidParameterValue",
		parameters: { parameterId: "values" },
	});
});

test("a query whose logic fails returns QueryEncounteredUserFacingError", async () => {
	const response = await queryCall("v2TestMissingLogic", {});
	expect(response.status).toBe(409);
	expect(await response.json()).toMatchObject({
		errorCode: "CONFLICT",
		errorName: "Ontologies:QueryEncounteredUserFacingError",
		parameters: { functionVersion: "1.0.0" },
	});
});

test("date, timestamp and reference values round trip through the codec", () => {
	expect(decodeValue("2026-11-20", { type: "date" })).toEqual({
		kind: "date",
		value: "2026-11-20",
	});
	expect(encodeValue(decodeValue("2026-11-20", { type: "date" }))).toBe("2026-11-20");
	expect(encodeValue(new Date(0))).toBe("1970-01-01T00:00:00.000Z");
	expect(encodeValue(decodeValue("2026-11-30T09:15:00+01:00", { type: "timestamp" }))).toBe(
		"2026-11-30T08:15:00.000Z",
	);
	expect(() => decodeValue("2026-02-30", { type: "date" })).toThrow();
	expect(() => decodeValue("yesterday", { type: "timestamp" })).toThrow();
	expect(() => decodeValue({ __apiName: "Employee" }, { type: "object" })).toThrow();
});

test("the codec drops duplicate set members and keeps list order", () => {
	expect(decodeValue(["b", "a", "b"], { type: "set", set: { elementsType: { type: "string" } } })).toEqual([
		"b",
		"a",
	]);
	expect(decodeValue([3, 1, 3], doubleList)).toEqual([3, 1, 3]);
});

test("a function without an api name runs under the camel cased name the metadata lists", async () => {
	const response = await queryCall("sumOrderAmounts", { amounts: [1, 2.5] });
	expect(response.status).toBe(200);
	expect(await response.json()).toEqual({ value: 3.5 });
});
