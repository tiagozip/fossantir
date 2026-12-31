import { afterAll, beforeAll, expect, test } from "bun:test";
import { modifyOntology } from "../lib/ontology-changes";
import { createValueType } from "../lib/value-types";
import type { Ctx } from "../router";
import { registerSourceFunction } from "../services/function-registry";
import svc from "../services/ontology-v2-metadata";
import { login, startServer } from "./auth-server";

const base = "/api/v2/ontologies";
const ont = `${base}/fossantir`;
const suffix = Date.now().toString(36);
const interfaceName = `orderIface${suffix}`;
const sharedName = `orderLabel${suffix}`;
const actionName = `create-flight-${suffix}`;
const valueTypeName = `flightCode${suffix}`;

const call = async (path: string, method = "GET") => {
	const url = new URL(`http://localhost${path}`);
	const res = await svc.handle({
		path: url.pathname,
		url,
		method,
		req: new Request(url, {
			method,
			headers: { authorization: "Bearer test" },
		}),
		body: async () => ({}),
	} satisfies Ctx);
	return res as Response;
};

const get = async (path: string) => {
	const res = await call(path);
	expect(res).toBeDefined();
	return { status: res.status, body: await res.json() };
};

const expectNotFound = (
	result: { status: number; body: any },
	errorName: string,
	parameters: Record<string, string>,
) => {
	expect(result.status).toBe(404);
	expect(result.body.errorCode).toBe("NOT_FOUND");
	expect(result.body.errorName).toBe(errorName);
	expect(result.body.errorInstanceId).toBeString();
	expect(result.body.parameters).toEqual(parameters);
};

beforeAll(async () => {
	const created = await modifyOntology({
		sharedPropertyTypesToCreate: {
			sp: {
				apiName: sharedName,
				displayMetadata: { displayName: "Order label" },
				type: { type: "string", string: {} },
			},
		},
		interfaceTypesToCreate: {
			iface: {
				apiName: interfaceName,
				displayMetadata: { displayName: "Order interface", description: "orders" },
				propertiesV3: [
					{
						interfacePropertyTypeRidOrIdInRequest: "labelProp",
						interfacePropertyTypeModification: {
							type: "sharedPropertyBasedPropertyType",
							sharedPropertyBasedPropertyType: {
								sharedPropertyTypeRidOrIdInRequest: "sp",
								requireImplementation: true,
							},
						},
					},
				],
			},
		},
		actionTypesToCreate: {
			clientAction: {
				apiName: actionName,
				displayMetadata: { displayName: "Create flight" },
				logic: {
					rules: [
						{
							type: "addObjectRule",
							addObjectRule: {
								objectTypeId: "flights",
								propertyValues: {
									flight_id: { type: "parameterId", parameterId: "flight_id" },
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
	});
	await modifyOntology({
		objectTypes: {
			flights: {
				type: "update",
				update: {
					rid: "ri.ontology.main.object-type.flights",
					objectType: {
						implementsInterfaces: [
							{
								interfaceTypeRid: created.createdInterfaceTypes.iface,
								properties: { labelProp: { propertyTypeId: "origin" } },
							},
						],
					},
				},
			},
		},
	});
	createValueType({
		apiName: valueTypeName,
		displayMetadata: { displayName: "Flight code", description: "iata code" },
		baseType: { type: "string", string: {} },
	});
});

test("lists and reads the demo ontology", async () => {
	const list = await get(base);
	expect(list.status).toBe(200);
	expect(list.body.data).toEqual([
		{
			apiName: "fossantir",
			displayName: "fossantir",
			description: "fossantir default ontology",
			rid: "ri.ontology.main.ontology.fossantir",
		},
	]);
	const byName = await get(ont);
	expect(byName.body).toEqual(list.body.data[0]);
	const byRid = await get(`${base}/ri.ontology.main.ontology.fossantir`);
	expect(byRid.body).toEqual(list.body.data[0]);
});

test("lists object types with the OSDK field names", async () => {
	const { status, body } = await get(`${ont}/objectTypes`);
	expect(status).toBe(200);
	const names = body.data.map((item: any) => item.apiName);
	expect(names).toEqual(
		expect.arrayContaining(["flights", "airports", "tracked_assets"]),
	);
	const flights = body.data.find((item: any) => item.apiName === "flights");
	expect(Object.keys(flights).sort()).toEqual(
		[
			"apiName",
			"description",
			"displayName",
			"icon",
			"pluralDisplayName",
			"primaryKey",
			"properties",
			"rid",
			"status",
			"titleProperty",
			"visibility",
		].sort(),
	);
	expect(flights.status).toBe("ACTIVE");
	expect(flights.primaryKey).toBe("flight_id");
	expect(flights.icon).toMatchObject({ type: "blueprint", name: "airplane" });
	expect(flights.properties.flight_id).toMatchObject({
		displayName: "Flight id",
		dataType: { type: "integer" },
		rid: "ri.ontology.main.property.flights.flight_id",
		status: "ACTIVE",
		visibility: "NORMAL",
	});
	expect(flights.properties.route.dataType).toEqual({ type: "geoshape" });
	expect(body.nextPageToken).toBeUndefined();
});

test("paginates object types across two pages", async () => {
	const all = (await get(`${ont}/objectTypes`)).body.data.map(
		(item: any) => item.apiName,
	);
	const size = Math.ceil(all.length / 2);
	const first = await get(`${ont}/objectTypes?pageSize=${size}`);
	expect(first.body.data).toHaveLength(size);
	expect(first.body.nextPageToken).toBeString();
	const second = await get(
		`${ont}/objectTypes?pageSize=${size}&pageToken=${first.body.nextPageToken}`,
	);
	expect(second.body.nextPageToken).toBeUndefined();
	expect(
		[...first.body.data, ...second.body.data].map((item: any) => item.apiName),
	).toEqual(all);
});

test("rejects bad page sizes and tokens", async () => {
	const size = await get(`${ont}/objectTypes?pageSize=0`);
	expect(size.status).toBe(400);
	expect(size.body.errorName).toBe("InvalidPageSize");
	const token = await get(`${ont}/objectTypes?pageToken=%21%21`);
	expect(token.status).toBe(400);
	expect(token.body.errorName).toBe("InvalidPageToken");
});

test("reads one object type by api name and rid", async () => {
	const byName = await get(`${ont}/objectTypes/airports`);
	expect(byName.status).toBe(200);
	expect(byName.body.apiName).toBe("airports");
	expect(byName.body.primaryKey).toBe("code");
	const byRid = await get(
		`${ont}/objectTypes/ri.ontology.main.object-type.airports`,
	);
	expect(byRid.body).toEqual(byName.body);
});

test("serves full metadata with links, interfaces and shared properties", async () => {
	const { status, body } = await get(`${ont}/objectTypes/flights/fullMetadata`);
	expect(status).toBe(200);
	expect(Object.keys(body).sort()).toEqual([
		"implementsInterfaces",
		"implementsInterfaces2",
		"linkTypes",
		"objectType",
		"sharedPropertyTypeMapping",
	]);
	expect(body.objectType.apiName).toBe("flights");
	expect(body.linkTypes).toContainEqual({
		apiName: "originAirport",
		displayName: "Origin airport",
		status: "ACTIVE",
		objectTypeApiName: "airports",
		cardinality: "ONE",
		foreignKeyPropertyApiName: "origin",
		linkTypeRid: "ri.ontology.main.link-type.flight-origin-airport",
	});
	expect(body.implementsInterfaces).toContain(interfaceName);
	expect(body.implementsInterfaces2[interfaceName].properties[sharedName]).toBe(
		"origin",
	);
	expect(body.sharedPropertyTypeMapping).toEqual({});
});

test("lists and reads outgoing link types from both sides", async () => {
	const flights = await get(`${ont}/objectTypes/flights/outgoingLinkTypes`);
	expect(flights.status).toBe(200);
	const link = flights.body.data.find(
		(item: any) => item.apiName === "originAirport",
	);
	expect(link.cardinality).toBe("ONE");
	const one = await get(
		`${ont}/objectTypes/flights/outgoingLinkTypes/originAirport`,
	);
	expect(one.body).toEqual(link);
	const airports = await get(`${ont}/objectTypes/airports/outgoingLinkTypes`);
	const reverse = airports.body.data.find(
		(item: any) => item.objectTypeApiName === "flights",
	);
	expect(reverse.cardinality).toBe("MANY");
	expect(reverse.foreignKeyPropertyApiName).toBeUndefined();
	expect(reverse.linkTypeRid).toBe(link.linkTypeRid);
	const paged = await get(
		`${ont}/objectTypes/flights/outgoingLinkTypes?pageSize=1`,
	);
	expect(paged.body.data).toHaveLength(1);
});

test("lists and reads action types", async () => {
	const { status, body } = await get(`${ont}/actionTypes`);
	expect(status).toBe(200);
	const builtin = body.data.find((item: any) => item.apiName === "create-flights");
	expect(builtin).toMatchObject({
		displayName: "Create flights",
		status: "ACTIVE",
		rid: "ri.actions.main.action-type.create-flights",
		operations: [{ type: "createObject", objectTypeApiName: "flights" }],
	});
	expect(builtin.parameters.flight_id).toMatchObject({
		dataType: { type: "integer" },
		required: true,
	});
	const custom = await get(`${ont}/actionTypes/${actionName}`);
	expect(custom.status).toBe(200);
	expect(custom.body.parameters.flight_id.dataType).toEqual({ type: "integer" });
	expect(custom.body.operations).toEqual([
		{ type: "createObject", objectTypeApiName: "flights" },
	]);
	const modify = await get(`${ont}/actionTypes/modify-flights`);
	expect(modify.body.operations).toEqual([
		{ type: "modifyObject", objectTypeApiName: "flights" },
	]);
	const first = await get(`${ont}/actionTypes?pageSize=1`);
	expect(first.body.data).toHaveLength(1);
	const second = await get(
		`${ont}/actionTypes?pageSize=1&pageToken=${first.body.nextPageToken}`,
	);
	expect(second.body.data[0].apiName).not.toBe(first.body.data[0].apiName);
});

test("lists and reads query types", async () => {
	const { status, body } = await get(`${ont}/queryTypes`);
	expect(status).toBe(200);
	const query = body.data.find((item: any) => item.apiName === "sumOrderAmounts");
	expect(query).toMatchObject({
		displayName: "Sum order amounts",
		rid: "ri.function-registry.main.function.sum-order-amounts",
		version: "1.1.0",
		parameters: {
			amounts: {
				dataType: { type: "array", subType: { type: "double" } },
				required: true,
			},
			discountRate: {
				dataType: { type: "union", unionTypes: [{ type: "double" }, { type: "null" }] },
				required: false,
			},
		},
	});
	expect(query.output).toEqual({ type: "double" });
	const one = await get(`${ont}/queryTypes/sumOrderAmounts`);
	expect(one.body).toEqual(query);
});

test("query types carry the declared output type", async () => {
	const typed = registerSourceFunction({
		displayName: `Typed ${suffix}`,
		apiName: `typedOut${suffix}`,
		source: "export default (n: number) => [n]",
		inputs: [{ name: "n", required: true, dataType: { type: "integer", integer: {} } }],
		output: { type: "list", list: { elementsType: { type: "integer", integer: {} } } },
	});
	const untyped = registerSourceFunction({
		displayName: `Untyped ${suffix}`,
		apiName: `untypedOut${suffix}`,
		source: "export default () => 1",
	});
	expect("error" in typed || "error" in untyped).toBe(false);
	const typedBody = (await get(`${ont}/queryTypes/typedOut${suffix}`)).body;
	expect(typedBody.output).toEqual({ type: "array", subType: { type: "integer" } });
	const untypedBody = (await get(`${ont}/queryTypes/untypedOut${suffix}`)).body;
	expect(untypedBody.output).toEqual({ type: "string" });
});

test("lists and reads interface types", async () => {
	const list = await get(`${ont}/interfaceTypes`);
	expect(list.status).toBe(200);
	const found = list.body.data.find((item: any) => item.apiName === interfaceName);
	expect(found).toMatchObject({
		displayName: "Order interface",
		description: "orders",
		implementedByObjectTypes: ["flights"],
		extendsInterfaces: [],
	});
	expect(found.rid).toStartWith("ri.ontology.main.interface.");
	expect(found.properties.orderLabel ?? found.properties[sharedName]).toMatchObject(
		{ dataType: { type: "string" }, required: true },
	);
	const one = await get(`${ont}/interfaceTypes/${interfaceName}`);
	expect(one.body).toEqual(found);
});

test("lists and reads value types", async () => {
	const list = await get(`${ont}/valueTypes`);
	expect(list.status).toBe(200);
	const found = list.body.data.find((item: any) => item.apiName === valueTypeName);
	expect(found).toMatchObject({
		displayName: "Flight code",
		description: "iata code",
		status: "ACTIVE",
		version: "0.1.0",
		baseType: { type: "string" },
	});
	const one = await get(`${ont}/valueTypes/${found.rid}`);
	expect(one.body).toEqual(found);
	const byName = await get(`${ont}/valueTypes/${valueTypeName}`);
	expect(byName.body).toEqual(found);
});

test("returns OSDK not found errors", async () => {
	expectNotFound(await get(`${base}/missing`), "OntologyNotFound", {
		ontology: "missing",
	});
	expectNotFound(await get(`${base}/missing/objectTypes`), "OntologyNotFound", {
		ontology: "missing",
	});
	expectNotFound(await get(`${ont}/objectTypes/missing`), "ObjectTypeNotFound", {
		objectType: "missing",
	});
	expectNotFound(
		await get(`${ont}/objectTypes/missing/fullMetadata`),
		"ObjectTypeNotFound",
		{ objectType: "missing" },
	);
	expectNotFound(
		await get(`${ont}/objectTypes/missing/outgoingLinkTypes`),
		"ObjectTypeNotFound",
		{ objectType: "missing" },
	);
	expectNotFound(
		await get(`${ont}/objectTypes/flights/outgoingLinkTypes/missing`),
		"LinkTypeNotFound",
		{ objectType: "flights", linkType: "missing" },
	);
	expectNotFound(await get(`${ont}/actionTypes/missing`), "ActionTypeNotFound", {
		actionType: "missing",
	});
	expectNotFound(await get(`${ont}/queryTypes/missing`), "QueryTypeNotFound", {
		queryType: "missing",
	});
	expectNotFound(
		await get(`${ont}/interfaceTypes/missing`),
		"InterfaceTypeNotFound",
		{ interfaceType: "missing" },
	);
	expectNotFound(await get(`${ont}/valueTypes/missing`), "ValueTypeNotFound", {
		valueType: "missing",
	});
});

test("ignores paths and methods owned by other services", async () => {
	for (const path of [
		`${ont}/objects/flights`,
		`${ont}/objectSets/loadObjects`,
		`${ont}/actions/create-flights/apply`,
		`${base}/attachments/upload`,
		`${ont}/objectTypes/flights/fullMetadata/extra`,
	]) {
		expect(await call(path)).toBeUndefined();
	}
	expect(await call(`${ont}/objectTypes`, "POST")).toBeUndefined();
});

let server: Awaited<ReturnType<typeof startServer>>;
let jwt = "";

beforeAll(async () => {
	server = await startServer("fossantir_sa_ontology_v2_http", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "ontology v2 password",
	});
	jwt = (await login(server.origin, "admin", "ontology v2 password")).jwt;
}, 180_000);

afterAll(() => server.stop());

test("serves every route over http with a bearer token and rejects anonymous calls", async () => {
	const anonymous = await fetch(`${server.origin}${ont}/objectTypes`);
	expect(anonymous.status).toBe(401);
	const headers = { authorization: `Bearer ${jwt}` };
	const fetchJson = async (path: string) => {
		const res = await fetch(`${server.origin}${path}`, { headers });
		return { status: res.status, body: await res.json() as any };
	};
	const types = await fetchJson(`${ont}/objectTypes?pageSize=1`);
	expect(types.status).toBe(200);
	expect(types.body.data).toHaveLength(1);
	expect(types.body.nextPageToken).toBeString();
	for (const path of [
		base,
		ont,
		`${ont}/objectTypes/flights`,
		`${ont}/objectTypes/flights/fullMetadata`,
		`${ont}/objectTypes/flights/outgoingLinkTypes`,
		`${ont}/objectTypes/flights/outgoingLinkTypes/originAirport`,
		`${ont}/actionTypes`,
		`${ont}/actionTypes/create-flights`,
		`${ont}/queryTypes`,
		`${ont}/queryTypes/sumOrderAmounts`,
		`${ont}/interfaceTypes`,
		`${ont}/valueTypes`,
	]) {
		const result = await fetchJson(path);
		expect(result.status).toBe(200);
		expect(result.body.errorCode).toBeUndefined();
	}
	const missing = await fetchJson(`${ont}/objectTypes/missing`);
	expect(missing.status).toBe(404);
	expect(missing.body.errorName).toBe("ObjectTypeNotFound");
});
