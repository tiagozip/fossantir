import { expect, test } from "bun:test";
import { readApollo } from "../lib/apollo-store";
import { userContext } from "../lib/current-user";
import apolloCreator from "../services/apollo-mm-player-creator";
import service from "../services/kubernetes-software-management";

const rawCall = async (method: string, path: string, input?: unknown) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await service.handle({ url, path: url.pathname, method, req: new Request(url, { method }), body: async () => input });
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};
const call = async (method: string, path: string, input?: unknown) => {
	const response = await rawCall(method, path, input);
	expect(response.status).toBe(200);
	return response.json();
};

test("software management reports Apollo runtime state and schedules targeted restarts", async () => {
	const entityId = `entity-${crypto.randomUUID()}`;
	const environmentId = `env-${crypto.randomUUID()}`;
	const url = new URL("http://localhost/ai-fde/api/mm-player-create-requests");
	const created = await apolloCreator.handle({ url, path: url.pathname, method: "POST", req: new Request(url, { method: "POST" }), body: async () => ({ apolloEntityId: entityId, environmentId, productType: "SERVICE", config: { serviceName: "orders", stackName: "demo", nodeName: "node-a", pods: ["orders-0"] } }) });
	expect(created?.status).toBe(200);
	const state = await call("GET", "/k8s-software-management/apollo/state");
	expect(state.entities).toContainEqual(expect.objectContaining({ entityId }));
	const node = await call("GET", "/k8s-software-management/nodes");
	expect(node.nodes).toContainEqual(expect.objectContaining({ nodeName: "node-a", entityIds: expect.arrayContaining([entityId]) }));
	const rubix = await call("GET", "/k8s-software-management/rubix-state");
	expect(rubix.entities.find((entity: { entityId: string }) => entity.entityId === entityId).pods).toEqual(["orders-0"]);
	expect((await call("PUT", "/k8s-software-management/rubix-state/apollo", [entityId])).state.entities.map((entity: { entityId: string }) => entity.entityId)).toEqual([entityId]);
	const restart = await call("PUT", "/k8s-software-management/restart-entity", entityId);
	expect(restart.entity.generation).toBe(2);
	const pods = await call("PUT", "/k8s-software-management/restart-pods", { pods: ["orders-0"] });
	expect(pods.affectedEntityIds).toContain(entityId);
	expect((await readApollo()).entities.find((entity) => entity.apolloEntityId === entityId)?.generation).toBe(3);
	expect((await call("GET", "/k8s-software-management/rubix-state")).recentRestarts).toEqual(expect.arrayContaining([expect.objectContaining({ id: pods.restart.id })]));
});

test("software management persists config, filters services, calculates drift and retrieves encrypted secrets", async () => {
	const stackName = `test-${crypto.randomUUID()}`;
	const serviceName = "orders";
	const selector = { stackName, serviceName };
	const updated = await call("PUT", "/k8s-software-management/witchcraft-services/update-service-config", { service: selector, update: { type: "modifyResourceLimits", modifyResourceLimits: { overrides: { cpuLimit: 3, memoryLimit: 1024 } } } });
	expect(updated.service.config.cpuLimit).toBe(3);
	const listed = await call("GET", "/k8s-software-management/witchcraft-services");
	expect(listed.services).toContainEqual(expect.objectContaining({ service: selector }));
	const found = await call("POST", "/k8s-software-management/witchcraft-services/bulk-lookup-services", { services: [selector, { stackName, serviceName: "unknown" }] });
	expect(found.services.map((entry: { service: { serviceName: string } }) => entry.service.serviceName)).toEqual([serviceName]);
	const drift = await call("POST", "/k8s-software-management/witchcraft-services/local-config-drift", { services: [selector] });
	expect(drift.services[0].driftedFields).toContain("cpuLimit");
	const reverted = await call("PUT", "/k8s-software-management/witchcraft-services/update-service-config", { service: selector, update: { type: "revertFieldToApolloBaseline", revertFieldToApolloBaseline: { field: "cpuLimit" } } });
	expect(reverted.service.config.cpuLimit).toBeUndefined();
	expect((await call("POST", "/k8s-software-management/witchcraft-services/local-config-drift", { services: [selector] })).services[0].driftedFields).not.toContain("cpuLimit");
	expect((await call("GET", `/k8s-software-management/secrets/${stackName}/${serviceName}/list`)).secrets).toEqual([]);
	await call("PUT", `/k8s-software-management/secrets/${stackName}/${serviceName}/set`, { name: "token", value: "private-value" });
	expect((await call("GET", `/k8s-software-management/secrets/${stackName}/${serviceName}/list`)).secrets).toContainEqual({ name: "token" });
	expect((await call("PUT", `/k8s-software-management/secrets/${stackName}/${serviceName}/value`, { name: "token" })).value).toBe("private-value");
	const nonAdmin = { id: "user-1", username: "viewer", displayName: "Viewer", email: "viewer@example.test", isAdmin: false };
	const denied = await userContext.run(nonAdmin, () => rawCall("PUT", `/k8s-software-management/secrets/${stackName}/${serviceName}/value`, { name: "token" }));
	expect(denied.status).toBe(403);
	expect((await rawCall("PUT", "/k8s-software-management/restart-pods", { pods: ["missing-pod"] })).status).toBe(404);
});
