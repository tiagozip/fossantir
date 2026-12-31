import { expect, test } from "bun:test";
import { registerExtraSeed } from "../lib/seed-extra";
import type { Service } from "../router";
import graphql from "../services/graphql-gateway";
import objectSets from "../services/object-set-service";
import writeback from "../services/objects-writeback";
import ontology from "../services/ontology-metadata";
import phonograph from "../services/phonograph2-objects";

registerExtraSeed();

const call = async (
	service: Service,
	method: string,
	path: string,
	body: unknown,
) => {
	const url = new URL(`http://localhost${path}`);
	const response = await service.handle({
		req: new Request(url, { method }),
		url,
		path,
		method,
		body: async () => body,
	});
	expect(response?.status).toBe(200);
	return response as Response;
};

const related = {
	type: "searchAround",
	searchAround: {
		objectSet: {
			type: "static",
			static: {
				objectRids: ["ri.phonograph2-objects.main.object.customers.1"],
			},
		},
		relationId: "customer-orders",
		relationSide: "SOURCE",
	},
};

test("object-view action discovery paginates one object's action types", async () => {
	const first = await (
		await call(
			ontology,
			"PUT",
			"/ontology-metadata/api/ontology/ontology/actionTypesForObjectType",
			{ objectType: "ri.ontology.main.object-type.customers", pageSize: 2 },
		)
	).json();
	expect(first.actionTypes).toHaveLength(2);
	expect(first.nextPageToken).toBe("2");
	const second = await (
		await call(
			ontology,
			"PUT",
			"/ontology-metadata/api/ontology/ontology/actionTypesForObjectType",
			{ objectType: "customers", pageSize: 2, pageToken: first.nextPageToken },
		)
	).json();
	expect(second.actionTypes).toHaveLength(1);
	expect(second.nextPageToken).toBeNull();
	expect(
		second.actionTypes[0].metadata.parameters[
			"ri.actions.main.parameter.delete-customers.objectRid"
		].rid,
	).toBe("ri.actions.main.parameter.delete-customers.objectRid");
});

test("object-view action validation accepts locators and prefills existing properties", async () => {
	const result = await (
		await call(writeback, "POST", "/actions/api/actions/validate", {
			actionTypeRid: "ri.actions.main.action-type.modify-customers",
			parameters: {
				"ri.actions.main.parameter.modify-customers.objectRid": {
					type: "objectLocator",
					objectLocator: {
						objectTypeId: "customers",
						primaryKey: { customer_id: { type: "integer", integer: 1 } },
					},
				},
			},
		})
	).json();
	expect(result.type).toBe("validResponse");
	const name =
		result.validResponse.parameterResults[
			"ri.actions.main.parameter.modify-customers.name"
		].validResult;
	expect(name.display.prefill.dataValue.string).toBe("Maya Okafor");
	expect(name.allowedValues.allowedValues.type).toBe("text");
});

test("object-view customer reads reflect applied edits and validation prefills", async () => {
	const path = "/phonograph2/api/objects/types/customers/objects/1";
	const readName = async () =>
		(await (await call(phonograph, "GET", path, {})).json()).properties.name
			.string;
	const before = await readName();
	expect(before).toBe("Maya Okafor");
	const nameParameter = "ri.actions.main.parameter.modify-customers.name";
	const objectParameter = "ri.actions.main.parameter.modify-customers.objectRid";
	const parameters = {
		[objectParameter]: "ri.phonograph2-objects.main.object.customers.1",
	};
	const apply = (name: string) =>
		call(writeback, "POST", "/actions/api/actionsV2", {
			actionTypeRid: "ri.actions.main.action-type.modify-customers",
			parameters: { ...parameters, [nameParameter]: name },
		});
	try {
		const edit = await (await apply("Object view readback")).json();
		expect(edit.outcome.type).toBe("success");
		expect(await readName()).toBe("Object view readback");
		const validation = await (
			await call(writeback, "POST", "/actions/api/actions/validate", {
				actionTypeRid: "ri.actions.main.action-type.modify-customers",
				parameters,
			})
		).json();
		expect(
			validation.validResponse.parameterResults[nameParameter].validResult
				.display.prefill.dataValue.string,
		).toBe("Object view readback");
	} finally {
		await apply(before);
	}
	expect(await readName()).toBe(before);
});

test("object-view related counts and phrase filtering use real rows", async () => {
	const aggregation = {
		metrics: { count: { type: "count", count: {} } },
		subAggregations: {},
	};
	const count = await (
		await call(objectSets, "PUT", "/object-set-service/api/aggregate-v2", {
			objectSet: related,
			aggregation,
		})
	).json();
	expect(count.result.metrics.count).toEqual({ type: "double", double: 2 });
	const filtered = await (
		await call(objectSets, "PUT", "/object-set-service/api/aggregate-v2", {
			objectSet: {
				type: "filtered",
				filtered: {
					objectSet: related,
					filter: {
						type: "phrase",
						phrase: {
							phrase: "shipped",
							matchMode: "PHRASE_PREFIX",
							propertySet: { type: "allProperties", allProperties: {} },
						},
					},
				},
			},
			aggregation,
		})
	).json();
	expect(filtered.result.metrics.count.double).toBe(0);
});

test("object-view grid resolves saved sets and scalar aliases", async () => {
	const saved = await (
		await call(
			objectSets,
			"POST",
			"/object-set-service/api/objectSets/temporary",
			{ objectSet: related },
		)
	).json();
	const response = await call(graphql, "POST", "/graphql-gateway/api/bulk", {
		operations: {},
		requests: [
			{
				hash: "397c0a316dba9231cf64b16541dac7f9e6babe19eef3933836917a233baadd16",
				name: "ObjectSetObjectsQuery",
				variables: {
					isMain: true,
					objectSetRid: saved.objectSetRid,
					pageSize: 1,
					selectedObjectProperties: {
						rids: ["ri.ontology.main.property.orders.order_id"],
					},
					userTimezone: "Europe/Lisbon",
				},
			},
		],
	});
	const result = JSON.parse((await response.text()).split("\n")[0].slice(5))
		.data.objectSet.branch.topObjects;
	expect(result.totalNumberOfResults).toBe(2);
	expect(result.values).toHaveLength(1);
	expect(result.nextPageToken).toBe("1");
	expect(result.values[0].properties[0].value.integerValue).toBe(1);
});

test("object-view linked breadcrumbs resolve the objectTypeId query variant", async () => {
	const response = await call(graphql, "POST", "/graphql-gateway/api/bulk", {
		operations: {},
		requests: [
			{
				hash: "a525346f16dc763166a693a32e0e5447e6fe6545f385838c6bc9793bf39a65a7",
				name: "ObjectTypeIconQuery",
				variables: {
					objectTypeId: "orders",
					branchIdentifier: { defaultBranch: true },
				},
			},
		],
	});
	const result = JSON.parse((await response.text()).split("\n")[0].slice(5));
	expect(
		result.data.defaultOrGlobalBranch.objectType.latest.iconV2.locator,
	).toBeString();
});

test("action layout configuration carries a table display configuration", async () => {
	const response = await call(graphql, "POST", "/graphql-gateway/api/bulk", {
		operations: {},
		requests: [
			{
				hash: "9c20fbee95bd317ff59684e1b75d987e9fad86d87e9e9ad75252da10f06fab04",
				name: "ActionTypeLayoutConfigurationQuery",
				variables: {
					actionTypeRid: "ri.actions.main.action-type.modify-orders",
				},
			},
		],
	});
	const latest = JSON.parse((await response.text()).split("\n")[0].slice(5)).data
		.actionTypeBranch.latest;
	expect(latest.defaultLayout).toBe("FORM");
	expect(latest.tableDisplayConfiguration).toMatchObject({
		enableFileUpload: false,
		fitHorizontally: false,
		frozenColumnCount: 0,
		parameterColumnWidths: [],
		rowHeightInLines: 1,
	});
});

test("object-view action layout configuration carries table display settings", async () => {
	const response = await call(graphql, "POST", "/graphql-gateway/api/bulk", {
		operations: {},
		requests: [
			{
				hash: "9c20fbee95bd317ff59684e1b75d987e9fad86d87e9e9ad75252da10f06fab04",
				name: "ActionTypeLayoutConfigurationQuery",
				variables: {
					actionTypeRid: "ri.actions.main.action-type.delete-events",
				},
			},
		],
	});
	const latest = JSON.parse((await response.text()).split("\n")[0].slice(5))
		.data.actionTypeBranch.latest;
	expect(latest.defaultLayout).toBe("FORM");
	expect(latest.tableDisplayConfiguration.parameterColumnWidths).toEqual([]);
	expect(latest.tableDisplayConfiguration.frozenColumnCount).toBe(0);
});
