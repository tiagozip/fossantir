import { expect, test } from "bun:test";
import creator from "../services/apollo-mm-player-creator";
import { readApollo } from "../lib/apollo-store";

const call = async (method: string, path: string, value?: unknown) => {
	const url = new URL(path, "http://localhost");
	const res = await creator.handle({
		path: url.pathname, url, method, req: new Request(url, { method }), body: async () => value,
	});
	if (!res) throw new Error(`Unhandled ${method} ${path}`);
	return res;
};

test("provisions a local player and reads its completed creation request", async () => {
	const environmentId = crypto.randomUUID();
	const apolloEntityId = crypto.randomUUID();
	const input = { environmentId, apolloEntityId, config: { replicas: 2 } };
	const queued = await call("POST", "/ai-fde/api/mm-player-create-requests", input);
	expect(queued.status).toBe(200);
	const { requestId, playerId, planRid } = await queued.json();
	expect(playerId).toBe(`player-${requestId}`);
	const result = await call("GET", `/ai-fde/api/mm-player-create-requests/${requestId}`);
	expect(result.status).toBe(200);
	expect(await result.json()).toMatchObject({ requestId, playerId, status: "SUCCEEDED", environmentId, request: input });
	const state = await readApollo();
	expect(state.entities.find((entity) => entity.apolloEntityId === apolloEntityId)).toMatchObject({
		playerId, environmentId, config: input.config, status: "RUNNING", generation: 1,
	});
	expect(state.plans.find((plan) => plan.planRid === planRid)).toMatchObject({
		entityIds: [apolloEntityId], environmentIds: [environmentId], action: "CREATE",
	});
	const duplicate = await call("POST", "/ai-fde/api/mm-player-create-requests", { ...input, config: { replicas: 9 } });
	expect(duplicate.status).toBe(400);
	const after = await readApollo();
	expect(after.entities.filter((entity) => entity.apolloEntityId === apolloEntityId)).toHaveLength(1);
	expect(after.entities.find((entity) => entity.apolloEntityId === apolloEntityId)?.config).toEqual(input.config);
	expect(after.requests.filter((request) => request.apolloEntityId === apolloEntityId)).toHaveLength(1);
	expect((await call("GET", "/ai-fde/api/mm-player-create-requests/unknown")).status).toBe(404);
});
