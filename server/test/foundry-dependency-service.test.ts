import { expect, test } from "bun:test";
import type { Ctx, Service } from "../router";
import foundryDependencyService from "../services/foundry-dependency-service";
import provenance from "../services/provenance";

const call = async (
	service: Service,
	method: string,
	path: string,
	body: unknown,
) => {
	const url = new URL(`http://localhost${path}`);
	const ctx: Ctx = {
		path,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => body,
	};
	const res = await service.handle(ctx);
	return {
		status: res?.status,
		json: res?.status === 204 ? null : await res?.json(),
	};
};

const dep = "/foundry-dependency-service/api/dependencies";
const flights = {
	type: "objectType",
	objectType: "ri.ontology.main.object-type.flights",
};

test("derived dependents of an object type include its actions and link types", async () => {
	const { status, json } = await call(
		foundryDependencyService,
		"PUT",
		`${dep}/get-tagged-dependents-all-versions`,
		{ dependencyRid: flights, tag: "LATEST_SAVED", dependentTypes: [] },
	);
	expect(status).toBe(200);
	const rids = json.dependents.map(
		(entry: { dependent: { dependent: Record<string, { rid: string }> } }) =>
			Object.values(entry.dependent.dependent).find(
				(value) => typeof value === "object",
			)?.rid,
	);
	expect(rids).toContain("ri.actions.main.action-type.create-flights");
});

test("dependentTypes filters dependents", async () => {
	const { json } = await call(
		foundryDependencyService,
		"PUT",
		`${dep}/get-tagged-dependents-all-versions`,
		{
			dependencyRid: flights,
			tag: "LATEST_SAVED",
			dependentTypes: ["workshop"],
		},
	);
	expect(json.dependents).toEqual([]);
});

test("property dependents resolve", async () => {
	const { status, json } = await call(
		foundryDependencyService,
		"PUT",
		`${dep}/get-tagged-dependents-all-versions`,
		{
			dependencyRid: {
				type: "propertyType",
				propertyType: {
					objectTypeRid: "ri.ontology.main.object-type.flights",
					propertyRid: "ri.ontology.main.property.flights.flight_id",
				},
			},
			tag: "LATEST_SAVED",
			dependentTypes: [],
		},
	);
	expect(status).toBe(200);
	expect(json.dependents.length).toBeGreaterThan(0);
});

test("registered dependencies are persisted and read back", async () => {
	const registered = await call(
		provenance,
		"POST",
		"/provenance/api/provenance/dependencies/register",
		{
			resourceId: "ri.workshop.main.module.dep-test",
			dependencies: [{ resourceId: "ri.ontology.main.object-type.flights" }],
		},
	);
	expect(registered.status).toBe(204);

	
	const dependents = await call(
		foundryDependencyService,
		"PUT",
		`${dep}/get-tagged-dependents-all-versions`,
		{
			dependencyRid: {
				type: "objectType",
				objectType: "ri.ontology.main.object-type.flights",
			},
			tag: "LATEST_PUBLISHED",
			dependentTypes: ["workshop"],
		},
	);
	expect(dependents.json.dependents).toEqual([
		{
			dependent: {
				type: "dependent",
				dependent: {
					type: "workshop",
					workshop: { rid: "ri.workshop.main.module.dep-test" },
				},
			},
		},
	]);

	const dependencies = await call(
		foundryDependencyService,
		"PUT",
		`${dep}/get-dependencies`,
		{
			dependentSearchType: {
				type: "dependentAtTag",
				dependentAtTag: {
					rid: {
						type: "workshop",
						workshop: "ri.workshop.main.module.dep-test",
					},
					tag: "LATEST_PUBLISHED",
				},
			},
			dependencyType: [],
		},
	);
	expect(dependencies.json.dependencies).toEqual([
		{
			type: "objectType",
			objectType: "ri.ontology.main.object-type.flights",
		},
	]);

	const batch = await call(
		foundryDependencyService,
		"PUT",
		`${dep}/batch-get-tagged-dependents-all-versions`,
		{
			requests: [
				{
					dependencyRid: {
						type: "objectType",
						objectType: "ri.ontology.main.object-type.flights",
					},
					tag: "LATEST_SAVED",
					dependentTypes: ["workshop"],
				},
			],
		},
	);
	expect(batch.json.responses[0].dependents).toHaveLength(1);

	const listed = await call(
		provenance,
		"GET",
		"/provenance/api/provenance/dependencies/ri.workshop.main.module.dep-test",
		undefined,
	);
	expect(listed.json.dependencies[0].resourceId).toBe(
		"ri.ontology.main.object-type.flights",
	);

	await call(
		provenance,
		"POST",
		"/provenance/api/provenance/dependencies/register",
		{ resourceId: "ri.workshop.main.module.dep-test", dependencies: [] },
	);
	const cleared = await call(
		foundryDependencyService,
		"PUT",
		`${dep}/get-tagged-dependents-all-versions`,
		{
			dependencyRid: {
				type: "objectType",
				objectType: "ri.ontology.main.object-type.flights",
			},
			tag: "LATEST_SAVED",
			dependentTypes: ["workshop"],
		},
	);
	expect(cleared.json.dependents).toEqual([]);
});

test("unknown dependency rid is 404", async () => {
	const { status } = await call(
		foundryDependencyService,
		"PUT",
		`${dep}/get-tagged-dependents-all-versions`,
		{
			dependencyRid: {
				type: "dataset",
				dataset: "ri.foundry.main.dataset.nope",
			},
			tag: "LATEST_SAVED",
			dependentTypes: [],
		},
	);
	expect(status).toBe(404);
});

test("legacy provenance base routes dependency queries through provenance", async () => {
	const { status, json } = await call(
		provenance,
		"PUT",
		"/provenance/api/dependencies/get-tagged-dependents-all-versions",
		{ dependencyRid: flights, tag: "LATEST_SAVED", dependentTypes: [] },
	);
	expect(status).toBe(200);
	expect(json.dependents.length).toBeGreaterThan(0);
});
