import { describe, expect, test } from "bun:test";
import { byRid, branches, now, resources } from "../lib/store";
import dependencyService from "../services/foundry-dependency-service";
import provenance from "../services/provenance";

type TestCtx = {
	method: string;
	path: string;
	bodyValue?: unknown;
};

const ctx = (input: TestCtx) =>
	({
		...input,
		body: async () => input.bodyValue,
	}) as any;

describe("provenance", () => {
	test("containers graph rejects missing rootContainer", async () => {
		const res = (await provenance.handle(
			ctx({
				method: "POST",
				path: "/provenance/api/provenance/containers/graph",
				bodyValue: { type: "request", request: {} },
			}),
		)) as Response;
		expect(res.status).toBe(400);
	});

	test("register and read dependency list", async () => {
		const registerRes = (await provenance.handle(
			ctx({
				method: "POST",
				path: "/provenance/api/provenance/dependencies/register",
				bodyValue: { resourceId: "ri.fake..a", dependencies: ["ri.fake..b"] },
			}),
		)) as Response;
		expect(registerRes.status).toBe(204);

		const getRes = (await provenance.handle(
			ctx({
				method: "GET",
				path: "/provenance/api/provenance/dependencies/ri.fake..a",
			}),
		)) as Response;
		expect(getRes.status).toBe(200);
		const body = (await getRes.json()) as any;
		expect(body.resourceId).toBe("ri.fake..a");
		expect(body.dependencies.length).toBe(1);
		expect(body.dependencies[0].resourceId).toBe("ri.fake..b");
	});

	test("resource graph returns edges inferred from transform code", async () => {
		const flights = "ri.foundry.main.dataset.flights";
		const clean = "ri.foundry.main.dataset.flights_clean";
		const report = "ri.foundry.main.dataset.flights_report";
		const ts = now();
		for (const [rid, name] of [
			[clean, "flights_clean"],
			[report, "flights_report"],
		])
			if (!byRid(rid)) {
				resources.push({
					rid,
					name,
					type: "dataset",
					parent: byRid(flights)?.parent ?? null,
					createdBy: "test",
					createdAt: ts,
					updatedAt: ts,
				});
				branches.push({
					id: "master",
					rid: `ri.foundry-catalog.main.branch.${name}-master`,
					datasetRid: rid,
					parentBranchId: null,
					createdAt: ts,
				});
			}
		await provenance.handle(
			ctx({
				method: "POST",
				path: "/provenance/api/provenance/dependencies/register",
				bodyValue: { resourceId: report, dependencies: [clean] },
			}),
		);
		const graph = async (type: string, root: string, depth?: number) =>
			(await (
				(await provenance.handle(
					ctx({
						method: "POST",
						path: "/provenance/api/provenance/resources/graph",
						bodyValue: {
							type,
							[type]: { rootResources: [root], depth },
						},
					}),
				)) as Response
			).json()) as any;

		const shallow = await graph("downstreamRequest", flights, 1);
		expect(Object.keys(shallow.locators).sort()).toEqual([clean, flights].sort());
		expect(shallow.edges).toEqual([{ dependency: flights, dependent: clean }]);

		const deep = await graph("downstreamRequest", flights, 5);
		expect(Object.keys(deep.locators)).toContain(report);
		expect(deep.edges).toContainEqual({ dependency: clean, dependent: report });

		const up = await graph("upstreamRequest", report);
		expect(Object.keys(up.locators).sort()).toEqual(
			[clean, flights, report].sort(),
		);

		const both = await graph("bidirectionalRequest", clean, 1);
		expect(Object.keys(both.locators).sort()).toEqual(
			[clean, flights, report].sort(),
		);
	});

	test("dependency service reports pipeline and code lineage", async () => {
		const flights = "ri.foundry.main.dataset.flights";
		const clean = "ri.foundry.main.dataset.flights_clean";
		const call = async (operation: string, body: unknown) =>
			(await (
				(await dependencyService.handle(
					ctx({
						method: "PUT",
						path: `/foundry-dependency-service/api/dependencies/${operation}`,
						bodyValue: body,
					}),
				)) as Response
			).json()) as any;
		const dependencies = await call("get-dependencies", { dependentRid: clean });
		expect(dependencies.dependencies).toContainEqual({
			type: "dataset",
			dataset: flights,
		});
		const dependents = await call("get-tagged-dependents-all-versions", {
			dependencyRid: flights,
		});
		expect(
			dependents.dependents.map((entry: any) => entry.dependent.dependent.dataset.rid),
		).toContain(clean);
	});
});
