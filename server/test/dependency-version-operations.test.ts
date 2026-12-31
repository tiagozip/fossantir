import { expect, test } from "bun:test";
import { migrate } from "../db";
import provenance from "../services/provenance";
import type { Ctx } from "../router";
import service from "../services/foundry-dependency-service";

await migrate();
const call = async (route: string, body: unknown) => {
	const url = new URL(route, "http://localhost");
	const response = await service.handle({ path: url.pathname, url, method: "PUT", req: new Request(url, { method: "PUT" }), body: async () => body } as Ctx);
	expect(response?.status).toBe(200);
	return await response?.json();
};

const target = "ri.ontology.main.object-type.flights";
const dependent = "ri.workshop.main.module.dependency-version-test";

test("tagged dependents query graph and exact versions", async () => {
	const register = async (dependencies: unknown[]) => {
		const url = new URL("http://localhost/provenance/api/provenance/dependencies/register");
		const response = await provenance.handle({ path: url.pathname, method: "POST", url, req: new Request(url, { method: "POST" }), body: async () => ({ resourceId: dependent, dependencies }) });
		expect(response?.status).toBe(204);
	};
	await register([{ resourceId: target, dependencyVersion: "1.0.0" }]);
	try {
		const request = { dependencyRid: { type: "objectType", objectType: target }, tag: "LATEST_SAVED", dependentTypes: ["workshop"] };
		const all = await call("/foundry-dependency-service/api/dependencies/get-tagged-dependents-all-versions", request);
		expect(all.dependents.some((entry: { dependent: { dependent: { workshop?: { rid: string } } } }) => entry.dependent.dependent.workshop?.rid === dependent)).toBe(true);
		const batch = await call("/foundry-dependency-service/api/dependencies/batch-get-tagged-dependents-all-versions", { requests: [request, { ...request, dependentTypes: ["dataset"] }] });
		expect(batch.responses[0].dependents.some((entry: { dependent: { dependent: { workshop?: { rid: string } } } }) => entry.dependent.dependent.workshop?.rid === dependent)).toBe(true);
		expect(batch.responses[1].dependents).toEqual([]);
		const withVersion = { dependency: { type: "objectType", objectType: { rid: target, version: { type: "semantic", semantic: { major: 1, minor: 0, patch: 0 } } } }, tag: "LATEST_SAVED", dependentTypes: ["workshop"] };
		const exact = await call("/foundry-dependency-service/api/dependencies/get-tagged-dependents-at-dependency-version", withVersion);
		expect(exact.dependents.some((entry: { dependent: { dependent: { workshop?: { rid: string } } } }) => entry.dependent.dependent.workshop?.rid === dependent)).toBe(true);
		const different = await call("/foundry-dependency-service/api/dependencies/get-tagged-dependents-at-dependency-version", { ...withVersion, dependency: { type: "objectType", objectType: { rid: target, version: { type: "semantic", semantic: { major: 2, minor: 0, patch: 0 } } } } });
		expect(different.dependents).toEqual([]);
		const range = await call("/foundry-dependency-service/api/dependencies/get-tagged-dependents-at-dependency-version", { ...withVersion, dependency: { type: "objectType", objectType: { rid: target, version: { type: "range", range: { range: "^1.0.0" } } } } });
		expect(range.dependents.some((entry: { dependent: { dependent: { workshop?: { rid: string } } } }) => entry.dependent.dependent.workshop?.rid === dependent)).toBe(true);
	} finally {
		await register([]);
	}
});
