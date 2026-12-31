import { expect, test } from "bun:test";
import { pg } from "../db";
import receiver from "../services/log-receiver";
import magritte from "../services/magritte-coordinator";
import sourceTelemetry, { magritteSourceTelemetry } from "../services/source-telemetry";
import type { Service } from "../router";

const call = async (service: Service, method: string, path: string, data?: unknown) => {
	const url = new URL(path, "http://localhost");
	const response = await service.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => data });
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

const coordinator = (method: string, path: string, data?: unknown) => call(magritte, method, `/magritte-coordinator/api${path}`, data);

test("source telemetry resolves registered sessions or visible source logs", async () => {
	const sourceId = await (await coordinator("POST", "/source-store/source/v3", { name: "source telemetry test", source: { type: "directory" } })).json() as string;
	const sessionId = `source-session-${crypto.randomUUID()}`;
	const path = `/ai-fde/api/source/telemetry/${sourceId}/details`;
	const details = async () => (await call(sourceTelemetry, "GET", path)).json();
	try {
		expect(await details()).toEqual({ details: {} });
		const logged = await call(receiver, "POST", "/log-receiver/api/logs", { logs: [{ owningRid: sourceId, sessionId: "source-log-session" }, { owningRid: "other", sessionId: "other-session" }] });
		expect(logged.status).toBe(204);
		expect(await details()).toEqual({ details: { containerRid: sourceId, sessionId: "source-log-session" } });
		await pg`insert into telemetry_sessions (session_id, owning_rid) values (${sessionId}, ${sourceId})`;
		expect(await details()).toEqual({ details: { containerRid: sourceId, sessionId } });
		const response = await call(magritteSourceTelemetry, "GET", `/magritte-coordinator/api/source/telemetry/${sourceId}/details`);
		expect(await response.json()).toEqual({ details: { containerRid: sourceId, sessionId } });
		expect((await call(sourceTelemetry, "GET", "/ai-fde/api/source/telemetry/missing/details")).status).toBe(404);
	} finally {
		await pg`delete from telemetry_sessions where session_id = ${sessionId}`;
		await coordinator("DELETE", `/sources/${sourceId}`);
	}
});
