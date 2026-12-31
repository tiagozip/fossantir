import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { conjureRequest as call } from "./helpers/conjure-request";

test("restart requests persist, heartbeat acknowledges progress, and reset clears the request", async () => {
	const agentId = await (await call("POST", "/magritte-coordinator/api/agent", { name: "restart-test" })).json();
	const states = async () => (await call("POST", "/magritte-coordinator/api/agent/restart-states", [agentId, "missing"])).json();
	expect(await states()).toEqual({ [agentId]: { type: "idle", idle: {} } });
	expect((await call("POST", `/magritte-coordinator/api/agent/${agentId}/startRestartProcess?restartImmediately=true`)).status).toBe(204);
	expect((await states())[agentId]).toMatchObject({ type: "stopping", stopping: { initiated: expect.any(String), userId: expect.any(String) } });
	await call("POST", "/magritte-coordinator/api/agent/heartbeat", { agentId, restartPhase: "starting" });
	expect((await states())[agentId].type).toBe("starting");
	await call("POST", "/magritte-coordinator/api/agent/heartbeat", { agentId, restartPhase: "success" });
	expect((await states())[agentId].type).toBe("success");
	const records = await kvGet<Array<{ rid: string; restart?: { phase: string } }>>("magritte-coordinator", "agents");
	expect(records?.find((agent) => agent.rid === agentId)?.restart?.phase).toBe("success");
	expect((await call("POST", `/magritte-coordinator/api/agent/${agentId}/resetRestartProcess`)).status).toBe(204);
	expect((await states())[agentId].type).toBe("idle");
	const reset = await kvGet<Array<{ rid: string; restart?: unknown }>>("magritte-coordinator", "agents");
	expect(reset?.find((agent) => agent.rid === agentId)?.restart).toBeUndefined();
	expect((await call("POST", "/magritte-coordinator/api/agent/missing/startRestartProcess")).status).toBe(404);
	expect((await call("POST", "/magritte-coordinator/api/agent/restart-states", {})).status).toBe(400);
});
