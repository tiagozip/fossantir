import { expect, test } from "bun:test";
import { completeField, type Field } from "../lib/gql-synth";
import { me } from "../lib/store";
import workshop from "../services/workshop";

const call = async (path: string, method = "POST", payload: unknown = {}) => {
	const url = new URL(`http://localhost/carbon-server/api${path}`);
	const response = await workshop.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
	if (!response) throw new Error(`Unhandled ${path}`);
	return { status: response.status, data: await response.json() };
};

test("module definitions survive reads, saves, drafts and published version selection", async () => {
	const created = await call("/modules/v2", "POST", {
		defaultName: "Version test",
	});
	const { rid, definition, metadata } = created.data.module;
	const initial = await call(`/modules/v2/${rid}/versions-latest`);
	const requestedVersion = { type: "latest", latest: {} };
	const batch = await call("/modules/v2/metadata", "POST", {
		requests: [{ moduleRid: rid, moduleVersion: requestedVersion }],
	});
	expect(batch.data.responses[0].moduleVersionRequested).toEqual(
		requestedVersion,
	);
	expect(initial.data.module.definition).toEqual(definition);
	expect(definition.layout.baseLayer.layoutDefinition.type).toBe("rowV1");
	const widget = {
		widgetType: "oa-markdown",
		config: { type: "markdown", markdown: { text: "saved text" } },
		commonConfig: { displayName: "Test" },
	};
	const changed = { ...definition, widgets: { example: widget } };
	const update = await call(`/modules/v4/${rid}`, "PUT", {
		definition: changed,
		metadata,
		expectedVersion: metadata.version,
	});
	expect(update.data).toEqual({
		type: "success",
		success: { moduleVersion: "0.0.2" },
	});
	await call(`/modules/${rid}/versions/0.0.2/publish`);
	await call(`/modules/v3/${rid}`, "PUT", {
		definition,
		metadata,
		expectedVersion: "0.0.2",
	});
	const published = await call(
		`/modules/v2/${rid}/versions-published-or-latest`,
	);
	expect(published.data.module.metadata.version).toBe("0.0.2");
	expect(published.data.module.definition.widgets.example.config).toEqual({
		type: "noChange",
		noChange: { config: widget.config },
	});
	const latest = await call(`/modules/v2/${rid}/versions-latest`);
	expect(latest.data.module.metadata.version).toBe("0.0.3");
	expect(latest.data.module.definition.widgets).toEqual({});
	const conflict = await call(`/modules/v4/${rid}`, "PUT", {
		definition: changed,
		metadata,
		expectedVersion: "0.0.1",
	});
	expect(conflict.status).toBe(409);
	const draft = await call(`/module-draft/${rid}/update`, "PUT", {
		definition: changed,
		metadata,
	});
	expect(Number.isNaN(Date.parse(draft.data.moduleDraft.savedAt))).toBe(false);
	expect(
		draft.data.moduleDraft.definition.widgets.example.config.noChange.config,
	).toEqual(widget.config);
	expect((await call(`/module-draft/${rid}`)).data).toEqual(draft.data);
	await call(`/module-draft/${rid}/clear`, "PUT");
	expect((await call(`/module-draft/${rid}`)).data).toEqual({});
	const history = await call(`/modules/v2/${rid}/metadata`);
	expect(
		history.data.results.map((m: { version: string }) => m.version),
	).toEqual(["0.0.3", "0.0.2", "0.0.1"]);
	expect((await call(`/modules/editors/${rid}`)).data).toEqual({
		userIds: [me.id],
		userIdsOnBranch: {},
		latestModuleVersion: "0.0.3",
	});
});

test("template creation preserves the supplied definition", async () => {
	const definition = {
		widgets: {},
		variableDefinitions: {},
		derivedProperties: {},
		configuration: { targetDeviceTypes: [] },
		layout: { pages: [] },
	};
	const created = await call("/modules/v2", "POST", {
		initialization: {
			fromDefinitionV2: {
				definition,
				metadata: { title: { type: "static", static: "Template" } },
			},
		},
	});
	expect(created.data.module.definition).toEqual({
		...definition,
		routeDefinition: { routeParams: [] },
	});
});

test("GraphQL completion preserves explicit nulls instead of inventing promoted apps", () => {
	const field: Field = {
		name: "resourceMetadata",
		alias: "",
		selections: [
			{
				name: "promotion",
				alias: "",
				selections: [{ name: "rid", alias: "" }],
			},
		],
	};
	expect(completeField(field, { promotion: null })).toMatchObject({
		promotion: null,
	});
	expect(completeField(field, {}, () => null)).toMatchObject({
		promotion: null,
	});
	expect(completeField(field, null)).toBeNull();
});

test("Workshop ontology tables receive interface maps and aggregation accuracy", async () => {
	const { default: ontologyMetadata } = await import(
		"../services/ontology-metadata"
	);
	const { default: objectSetService } = await import(
		"../services/object-set-service"
	);
	const requests = [
		{
			service: ontologyMetadata,
			method: "POST",
			path: "/ontology-metadata/api/ontology/ontology/bulkLoadEntities",
			payload: {
				objectTypes: [
					{ identifier: { type: "objectTypeId", objectTypeId: "flights" } },
				],
			},
		},
		{
			service: objectSetService,
			method: "PUT",
			path: "/object-set-service/api/aggregate",
			payload: {
				objectSet: { type: "base", base: { objectTypeId: "flights" } },
				aggregation: {
					metrics: {},
					subAggregations: {
						types: {
							type: "metrics",
							metrics: {
								dimension: { type: "objectType", objectType: {} },
								metrics: { count: { type: "count", count: {} } },
								subAggregations: {},
							},
						},
					},
				},
			},
		},
	];
	const results = [];
	for (const request of requests) {
		const url = new URL(`http://localhost${request.path}`);
		const response = await request.service.handle({
			req: new Request(url, { method: request.method }),
			url,
			path: request.path,
			method: request.method,
			body: async () => request.payload,
		});
		expect(response?.status).toBe(200);
		results.push(await response?.json());
	}
	const types = Object.values(results[0].objectTypes) as {
		objectType: { allImplementsInterfaces: unknown };
	}[];
	expect(types[0].objectType.allImplementsInterfaces).toEqual({});
	const aggregation = results[1].result.subAggregations.types;
	expect(aggregation.resultAccuracy).toEqual({
		type: "accurate",
		accurate: {},
	});
	expect(aggregation.buckets[0].key).toBe("flights");
	expect(aggregation.buckets[0].metrics.count).toBeGreaterThan(0);
});
