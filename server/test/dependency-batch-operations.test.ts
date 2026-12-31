import { expect, test } from "bun:test";
import { migrate } from "../db";
import type { Ctx, Service } from "../router";
import dependencies from "../services/foundry-dependency-service";
import provenance from "../services/provenance";

await migrate();
const call = async (service: Service, path: string, method: string, value?: unknown, raw?: Uint8Array) => {
	const url = new URL(path, "http://localhost");
	const response = await service.handle({ path: url.pathname, method, url, req: raw ? { arrayBuffer: async () => raw.buffer } : new Request(url, { method }), body: async () => value ?? {} } as Ctx);
	expect(response).toBeDefined();
	expect(response.status).toBeLessThan(300);
	return response.status === 204 ? null : await response.json();
};

test("batch dependency operations query persisted graph", async () => {
	const dependent = `ri.workshop.main.module.${crypto.randomUUID()}`;
	const dependency = "ri.ontology.main.object-type.flights";
	await call(provenance, "/provenance/api/provenance/dependencies/register", "POST", { resourceId: dependent, dependencies: [{ resourceId: dependency }] });
	const got = await call(dependencies, `/foundry-dependency-service/api/dependencies/batch-get-dependencies`, "PUT", { requests: [{ dependentSearchType: { type: "dependentAtTag", dependentAtTag: { rid: { type: "workshop", workshop: dependent } } }, dependencyType: [] }] });
	expect(got.responses[0].dependencies[0].objectType).toBe(dependency);
	const tagged = await call(dependencies, `/foundry-dependency-service/api/dependencies/batch-get-tagged-dependents-at-dependency-version`, "PUT", { requests: [{ dependencyRid: { type: "objectType", objectType: dependency }, dependentTypes: ["workshop"] }] });
	expect(tagged.responses[0].dependents).toHaveLength(1);
});

