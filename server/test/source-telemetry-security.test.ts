import { beforeAll, expect, test } from "bun:test";
import { pg } from "../db";
import { type CurrentUser, fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const attacker: CurrentUser = {
	id: crypto.randomUUID(),
	username: "telemetry-attacker",
	displayName: "Attacker",
	email: "attacker@example.com",
	isAdmin: false,
};

const call = async (who: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(path, "http://localhost");
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const result = await userContext.run(who, () => dispatch(req, url, url.pathname));
	return { status: result?.status ?? 0, json: await result?.json().catch(() => undefined) };
};

test("another user cannot read a source's telemetry session", async () => {
	const owner = { ...fallbackUser, id: crypto.randomUUID(), isAdmin: false, username: "telemetry-owner" };
	const created = await call(owner, "POST", "/magritte-coordinator/api/source-store/source/v3", {
		name: "telemetry security",
		source: { type: "directory" },
	});
	const sourceId = created.json as string;
	const sessionId = `tele-${crypto.randomUUID()}`;
	await pg`insert into telemetry_sessions (session_id, owning_rid) values (${sessionId}, ${sourceId})`;
	try {
		const mine = await call(owner, "GET", `/ai-fde/api/source/telemetry/${sourceId}/details`);
		expect(mine.json).toEqual({ details: { containerRid: sourceId, sessionId } });
		const theirs = await call(attacker, "GET", `/ai-fde/api/source/telemetry/${sourceId}/details`);
		expect(theirs.status).toBe(403);
		const viaMagritte = await call(attacker, "GET", `/magritte-coordinator/api/source/telemetry/${sourceId}/details`);
		expect(viaMagritte.status).toBe(403);
		const asAdmin = await call(fallbackUser, "GET", `/ai-fde/api/source/telemetry/${sourceId}/details`);
		expect(asAdmin.json).toEqual({ details: { containerRid: sourceId, sessionId } });
	} finally {
		await pg`delete from telemetry_sessions where session_id = ${sessionId}`;
		await call(owner, "DELETE", `/magritte-coordinator/api/sources/${sourceId}`);
	}
});
