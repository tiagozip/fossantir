import { expect, test } from "bun:test";
import "./setup";
import { migrate, pg } from "../db";
import { dispatch, loadServices } from "../router";

await migrate();
await loadServices();

const request = (method: string, suffix: string, data?: unknown) => {
	const path = `/foundry-telemetry-service/api${suffix}`;
	const url = new URL(path, "http://localhost");
	return dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, ...(method === "GET" ? {} : { body: JSON.stringify(data ?? {}) }) }), url, path);
};
const call = async (method: string, path: string, data?: unknown) => {
	const response = await request(method, path, data);
	expect(response?.status).toBe(200);
	return response?.json();
};

test("telemetry session metadata is registered by metric ingestion and filtered by keys", async () => {
	const owningRid = "ri.compass.main.folder.home";
	expect(await call("GET", `/info/containers/by-owning-rid/${owningRid}`)).toBeNull();
	expect(await call("POST", "/info/containers/get-batch", { containerRids: [owningRid] })).toEqual({ containerRidsToContainerInfo: {} });
	const written = await request("POST", "/remote-metric-registry/sessions/session-one/metrics/write", { owningRid, runRid: "run-one", externalId: "external-one", metrics: [{ metric: "duration", update: { type: "timer", timer: { update: 5 } } }] });
	expect(written?.status).toBe(204);
	expect(await call("GET", `/info/containers/by-owning-rid/${owningRid}`)).toEqual({ owningRid, containerRid: owningRid });
	expect(await call("GET", `/info/owning-rid/${owningRid}/by-external-id/external-one`)).toEqual({ containerRid: owningRid, sessionId: "session-one" });
	expect(await call("POST", "/info/sessions/by-run-rids/get-batch", { runRids: ["run-one", "absent"] })).toEqual({ runRidsToContainerAndSessionIds: { "run-one": { containerRid: owningRid, sessionId: "session-one" } } });
	expect(await call("POST", "/info/containers/get-batch", { containerRids: [owningRid, "absent"] })).toEqual({ containerRidsToContainerInfo: { [owningRid]: { owningRid, containerRid: owningRid } } });
	const result = await call("POST", "/info/sessions/get-batch", { sessionIds: ["session-one", "absent"] });
	expect(Object.keys(result.sessionIdsToSessionInfo)).toEqual(["session-one"]);
	expect(result.sessionIdsToSessionInfo["session-one"]).toEqual({ owningRid, containerRid: owningRid, runRid: "run-one", sessionId: "session-one", externalId: "external-one" });
	const second = await request("POST", "/remote-metric-registry/sessions/session-two/metrics/write", { owningRid, runRid: "run-one", externalId: "external-one", metrics: [{ metric: "duration", update: { type: "timer", timer: { update: 9 } } }] });
	expect(second?.status).toBe(204);
	expect(await call("POST", "/info/sessions/by-run-rids/get-batch", { runRids: ["run-one"] })).toEqual({ runRidsToContainerAndSessionIds: { "run-one": { containerRid: owningRid, sessionId: "session-two" } } });
	expect(await call("GET", `/info/owning-rid/${owningRid}/by-external-id/external-one`)).toEqual({ containerRid: owningRid, sessionId: "session-two" });
	expect(await call("GET", `/info/owning-rid/${owningRid}/by-external-id/absent`)).toBeNull();
	expect(await call("GET", `/info/owning-rid/unknown/by-external-id/external-one`)).toBeNull();
	expect(await call("POST", "/info/sessions/by-run-rids/get-batch", { runRids: ["absent"] })).toEqual({ runRidsToContainerAndSessionIds: {} });
	expect((await request("POST", "/info/sessions/get-batch", { sessionIds: [5] }))?.status).toBe(400);
	const rows = await pg`select session_id from telemetry_sessions where owning_rid = ${owningRid} and external_id = 'external-one' order by session_id`;
	expect(rows.map((row) => row.session_id)).toEqual(["session-one", "session-two"]);
	expect(Object.keys((await call("POST", "/info/sessions/get-batch", { sessionIds: ["session-one", "session-two"] })).sessionIdsToSessionInfo).sort()).toEqual(["session-one", "session-two"]);
});
