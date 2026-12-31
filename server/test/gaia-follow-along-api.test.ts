import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SQL } from "bun";
import { login, startServer } from "./auth-server";

const base = "/gotham/api/gaia/follow-along";

test("Follow Along uses real authentication and map rights without writing shared map state", async () => {
	const scratch = mkdtempSync(join(tmpdir(), "gaia-follow-api-"));
	const database = `${process.env.TEST_DB_PREFIX ?? ""}fossantir_test_gaia_follow_api`;
	let server: Awaited<ReturnType<typeof startServer>> | undefined;
	try {
		server = await startServer("fossantir_test_gaia_follow_api", {
			FOSSANTIR_ADMIN_USERNAME: "admin",
			FOSSANTIR_ADMIN_PASSWORD: "gaia-follow-admin",
			FOSSANTIR_ENFORCE_AUTHZ: "1",
			FOSSANTIR_DATA_DIR: scratch,
		});
		const { origin } = server;
		const asUser = (cookie: string) => (path: string, method = "GET", data?: unknown) => fetch(`${origin}${path}`, {
			method,
			redirect: "manual",
			headers: { cookie, origin, "content-type": "application/json" },
			body: data === undefined ? undefined : JSON.stringify(data),
		});
		const loggedIn = await login(origin, "admin", "gaia-follow-admin");
		expect(loggedIn.response.ok).toBe(true);
		const admin = asUser(loggedIn.cookie);
		expect((await admin("/fossantir/api/admin/product", "PUT", { product: "gotham" })).ok).toBe(true);
		const anonymous = await asUser("")(base, "POST", {});
		expect(anonymous.status).toBe(401);
		const account = await admin("/fossantir/api/admin/users", "POST", { username: "observer", displayName: "Observer", email: "observer@example.com", password: "gaia-follow-observer" });
		expect(account.ok).toBe(true);
		const { id: observerId } = await account.json();
		const observed = await login(origin, "observer", "gaia-follow-observer");
		expect(observed.response.ok).toBe(true);
		const observer = asUser(observed.cookie);
		const created = await admin("/gotham/api/v1/maps", "POST", { title: "Harbor watch", view: { lat: 10, lon: 20, zoom: 5 } });
		expect(created.ok).toBe(true);
		const map = await created.json();
		const mapPath = `/gotham/api/v1/maps/${map.id}`;
		const state = { camera: { lat: 22, lon: 33, zoom: 10, pitch: 0, bearing: 0, width: 900, height: 600 }, cursor: null, selection: null };
		const room = `gaia:${map.id}`;
		const presence = await admin("/gotham/api/presence", "POST", { room });
		expect(presence.ok).toBe(true);
		expect((await presence.json()).data).toHaveLength(1);
		const started = await admin(base, "POST", { mapId: map.id, state });
		expect(started.status).toBe(200);
		const session = await started.json();
		const sessionPath = `${base}/${session.id}`;
		const role = { role: "compass:view", principal: { type: "USER", id: observerId } };
		const share = (patchOperation: "ADD" | "REMOVE") => admin(`/compass/api/shares/resource/roles/${map.id}/share`, "POST", { patches: [{ patchOperation, roleGrant: role }] });
		expect([403, 404]).toContain((await observer(`${sessionPath}/join`, "POST", { mapId: map.id })).status);
		expect((await share("ADD")).ok).toBe(true);
		expect((await observer(mapPath)).ok).toBe(true);
		expect((await observer(mapPath, "PUT", { title: "Should not save" })).status).toBe(403);
		const joined = await observer(`${sessionPath}/join`, "POST", { mapId: map.id });
		expect(joined.status).toBe(200);
		const member = await joined.json();
		expect(member.participants).toContainEqual({ id: member.participantId, displayName: "Observer" });
		expect((await observer(`${sessionPath}/heartbeat`, "POST", { participantId: session.participantId })).status).toBe(404);
		const handoff = await admin(`${sessionPath}/handoff`, "POST", { participantId: session.participantId, targetParticipantId: member.participantId, expectedRevision: member.revision });
		expect(handoff.status).toBe(200);
		const transferred = await handoff.json();
		expect(transferred.leaderId).toBe(member.participantId);
		expect((await observer(`${sessionPath}/state`, "POST", { participantId: member.participantId, expectedRevision: transferred.revision, state: { ...state, cursor: { lat: 1, lon: 2 } } })).ok).toBe(true);
		const roomPresence = await admin(`/gotham/api/presence?room=${encodeURIComponent(room)}`);
		expect((await roomPresence.json()).data).toHaveLength(1);
		const saved = await admin(mapPath);
		expect(await saved.json()).toEqual(map);
		expect((await share("REMOVE")).ok).toBe(true);
		expect((await observer(`${sessionPath}/heartbeat`, "POST", { participantId: member.participantId })).status).toBe(404);
	} finally {
		await server?.stop();
		rmSync(scratch, { recursive: true, force: true });
		const sql = new SQL(process.env.FOSSANTIR_PG ?? "postgres://fossantir:fossantir@127.0.0.1:5433/fossantir_test");
		try {
			await sql`drop database if exists ${sql(database)} with (force)`;
		} finally {
			await sql.close();
		}
	}
}, 90_000);
