import { expect, test } from "bun:test";
import creator from "../services/apollo-mm-player-creator";
import apollo from "../services/apollo";

const call = async (service: typeof apollo | typeof creator, method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await service.handle({
		path: url.pathname, url, method, req: new Request(url, { method }), body: async () => value,
	});
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("Apollo player, entity, plans and connectivity reflect real lifecycle changes", async () => {
	const environmentId = `env-${crypto.randomUUID()}`;
	const apolloEntityId = `entity-${crypto.randomUUID()}`;
	const config = { serviceName: "example", replicas: 3 };
	const connectivityBefore = await call(apollo, "GET", "/apollo/connectivity");
	expect(["CONNECTED", "UNCONFIGURED"]).toContain(connectivityBefore.status);
	const request = await call(creator, "POST", "/mm-player-create-requests", { environmentId, apolloEntityId, productType: "SERVICE", config });
	expect((await call(apollo, "GET", "/apollo/connectivity")).status).toBe("CONNECTED");
	expect((await call(apollo, "GET", "/apollo/players")).managedPlayers).toContainEqual({ environmentId, apolloEntityId, playerId: request.playerId });
	expect(await call(apollo, "GET", `/apollo/entities/${apolloEntityId}/config`)).toEqual(config);
	const initialPlan = await call(apollo, "GET", `/apollo/plans/${request.planRid}`);
	expect(initialPlan.action).toBe("CREATE");
	expect((await call(apollo, "GET", "/apollo/plans")).plans).toContainEqual(initialPlan);
	expect((await call(apollo, "GET", `/apollo/entities/${apolloEntityId}/plans`)).plans).toContainEqual(initialPlan);
	expect((await call(apollo, "POST", "/apollo/environments/plans", { environmentIds: [environmentId, "other"] })).plansByEnvironmentId).toMatchObject({ [environmentId]: { plans: [initialPlan] }, other: { plans: [] } });
	const stopped = await call(apollo, "POST", `/apollo/entities/${apolloEntityId}/stop`, {});
	expect(stopped.action).toBe("STOP");
	expect((await call(apollo, "GET", "/apollo/reported-state/entities?productType=SERVICE")).entities).toContainEqual(expect.objectContaining({ apolloEntityId, status: "STOPPED" }));
	const started = await call(apollo, "POST", `/apollo/entities/${apolloEntityId}/start`, {});
	expect(started.action).toBe("START");
	const restarted = await call(apollo, "POST", `/apollo/entities/${apolloEntityId}/restart`, {});
	expect((await call(apollo, "GET", "/apollo/plans/current")).planRid).toBe(restarted.planRid);
	expect((await call(apollo, "GET", "/apollo/reported-state/entities?productType=SERVICE")).entities).toContainEqual(expect.objectContaining({ apolloEntityId, status: "RUNNING", generation: 3 }));
});
