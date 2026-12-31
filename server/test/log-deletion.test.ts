import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { asCurrent, createUser } from "../lib/accounts";
import { userContext } from "../lib/current-user";
import { executionLogs, handleExecutionLogs } from "../lib/execution-history-logs";
import { dispatch, loadServices } from "../router";

await loadServices();

const call = async (method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await dispatch(new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: payload === undefined ? undefined : JSON.stringify(payload),
	}), url, url.pathname);
	if (!response) throw new Error(`Unhandled ${path}`);
	expect(response.status).toBeLessThan(300);
	return response;
};

test("deleting an owner's logs removes persisted entries and cached searches without touching another owner", async () => {
	const owner = `ri.test.main.owner.${crypto.randomUUID()}`;
	const other = `ri.test.main.owner.${crypto.randomUUID()}`;
	await call("POST", "/log-receiver/api/logs", { logs: [
		{ traceOwningRid: owner, content: "remove trace", logType: "trace" },
		{ owningRid: owner, content: "remove service" },
		{ owningRid: other, content: "keep service" },
	] });
	expect(executionLogs({ owningRid: owner })).toHaveLength(1);
	const search = await handleExecutionLogs("/service/global-search/submit", { owningRid: owner });
	if (!search) throw new Error("Missing search");
	const { queryId } = await search.json();
	const response = await call("DELETE", `/foundry-telemetry-service/api/log-deletion/owningRid/${owner}`);
	expect(await response.json()).toEqual({ deleted: 2 });
	expect(executionLogs({ owningRid: owner })).toEqual([]);
	expect(executionLogs({ traceOwningRid: owner })).toEqual([]);
	expect(executionLogs({ owningRid: other })[0].content).toBe("keep service");
	const stored = await kvGet<{ entries: [string, { value: { owningRid?: string; traceOwningRid?: string } }][] }>("log-receiver", "logs");
	expect(stored?.entries.some(([, entry]) => entry.value.owningRid === owner || entry.value.traceOwningRid === owner)).toBe(false);
	const cached = await handleExecutionLogs("/service/global-search/read", { queryId });
	if (!cached) throw new Error("Missing cached search");
	expect((await cached.json()).logs).toEqual([]);
	expect(await (await call("DELETE", `/foundry-telemetry-service/api/log-deletion/owningRid/${owner}`)).json()).toEqual({ deleted: 0 });
	const outsider = await createUser({ username: `outsider-${crypto.randomUUID()}`, displayName: "Outsider", isAdmin: false });
	const denied = await userContext.run(asCurrent(outsider), () => {
		const url = new URL(`http://localhost/foundry-telemetry-service/api/log-deletion/owningRid/${other}`);
		return dispatch(new Request(url, { method: "DELETE" }), url, url.pathname);
	});
	expect(denied?.status).toBe(403);
	expect(executionLogs({ owningRid: other })[0].content).toBe("keep service");
	await call("DELETE", `/foundry-telemetry-service/api/log-deletion/owningRid/${other}`);
});
