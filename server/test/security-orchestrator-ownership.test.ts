import { expect, test } from "bun:test";
import { type CurrentUser, userContext } from "../lib/current-user";
import orchestrator, { registerFunctionProcess, setFunctionProcessDelay } from "../services/orchestrator";

const owner: CurrentUser = { id: crypto.randomUUID(), username: "owner", displayName: "Owner", email: "owner@example.com", isAdmin: false };
const attacker: CurrentUser = { ...owner, id: crypto.randomUUID(), username: "attacker" };
const call = (user: CurrentUser, method: string, rest: string, payload: unknown = {}) => userContext.run(user, async () => {
 const url = new URL(`http://localhost/orchestrator/api${rest}`);
 const response = await orchestrator.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => payload });
 if (!response) throw new Error("unhandled request");
 return response;
});

test("other users cannot inspect or change function executions", async () => {
 const id = `ri.function-executor.main.execution.${crypto.randomUUID()}`;
 let cancelled = false;
 setFunctionProcessDelay(0);
 userContext.run(owner, () => registerFunctionProcess(id, { settle: async () => ({ outcome: "completed", data: { secret: "owner result" } }), cancel: () => { cancelled = true; } }));
 for (const [method, path, payload] of [
  ["PUT", "/execution/state", { processExecutionId: id }],
  ["PUT", "/execution/events", { processExecutionId: id }],
  ["PUT", "/execution/result", { processExecutionId: id }],
  ["PUT", `/execution/${id}/cancel`, {}],
  ["POST", `/execution/${id}/rerun`, {}],
  ["POST", "/execution/signals", { completedSignals: [{ processExecutionId: id, payload: { forged: true } }] }],
 ] as const) expect((await call(attacker, method, path, payload)).status).toBe(404);
 expect(cancelled).toBe(false);
 const result = await (await call(owner, "PUT", "/execution/result", { processExecutionId: id })).json();
 expect(result.upToDate.result).toEqual({ secret: "owner result" });
 const events = await (await call(owner, "PUT", "/execution/events", { processExecutionId: id })).json();
 expect(JSON.stringify(events)).not.toContain("forged");
});

test("unknown process ids cannot be reserved by reading or signaling them", async () => {
 const id = `unknown-${crypto.randomUUID()}`;
 expect((await call(attacker, "PUT", "/execution/state", { processExecutionId: id })).status).toBe(404);
 expect((await call(attacker, "PUT", "/execution/events", { processExecutionId: id })).status).toBe(404);
 expect((await call(attacker, "POST", "/execution/signals", { completedSignals: [{ processExecutionId: id }] })).status).toBe(404);
 const created = await (await call(owner, "POST", "/execution/execute")).json();
 expect((await call(owner, "PUT", "/execution/state", { processExecutionId: created.processExecutionId })).status).toBe(200);
});
