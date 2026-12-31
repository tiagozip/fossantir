import { beforeAll, expect, test } from "bun:test";
import { pg } from "../db";
import { dispatch, loadServices } from "../router";

beforeAll(async () => {
	await loadServices();
});

const call = async (method: string, path: string, body?: unknown) => {
	const url = new URL(`http://localhost/multipass/api${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	const res = await dispatch(req, url, url.pathname);
	return { status: res?.status, json: (await res?.json()) as Record<string, any> };
};

test("peering state, entity mappings, realm mappings, export and import", async () => {
	await call("DELETE", "/peering/entities", { localIds: ["user-1", "group-1", "user-2", "rollback-user"] });
	await call("DELETE", "/peering/realms", { localRealms: ["fossantir", "ldap", "other"] });
	const state = await call("GET", "/peering/state");
	expect(state.status).toBe(200);
	expect(typeof state.json.systemId).toBe("string");
	const putEnts = await call("PUT", "/peering/entities", {
		entities: [
			{ localId: "user-1", remoteId: "remote-1", type: "USER" },
			{ localId: "group-1", remoteId: "remote-2", type: "GROUP" },
		],
	});
	expect(putEnts.status).toBe(200);
	expect(putEnts.json.entities).toHaveLength(2);
	expect((await call("DELETE", "/peering/entities", { localIds: ["missing-user"] })).json.deleted).toBe(0);
	const byLocal = await call("PUT", "/peering/entities/local", { localIds: ["user-1"] });
	expect(byLocal.status).toBe(200);
	expect(byLocal.json.entities).toEqual([{ localId: "user-1", remoteId: "remote-1", type: "USER" }]);
	const byRemote = await call("PUT", "/peering/entities/remote", { remoteIds: ["remote-2"] });
	expect(byRemote.status).toBe(200);
	expect(byRemote.json.entities).toEqual([{ localId: "group-1", remoteId: "remote-2", type: "GROUP" }]);
	const putRealms = await call("PUT", "/peering/realms", {
		realmMappings: [
			{ localRealm: "fossantir", remoteRealm: "peer-a" },
			{ localRealm: "ldap", remoteRealm: "peer-b" },
		],
	});
	expect(putRealms.status).toBe(200);
	expect(putRealms.json.realmMappings).toHaveLength(2);
	expect((await call("DELETE", "/peering/realms", { localRealms: ["missing-realm"] })).json.deleted).toBe(0);
	const realmLocal = await call("PUT", "/peering/realms/local", { localRealms: ["fossantir"] });
	expect(realmLocal.status).toBe(200);
	expect(realmLocal.json.realmMappings).toEqual([{ localRealm: "fossantir", remoteRealm: "peer-a" }]);
	const realmRemote = await call("PUT", "/peering/realms/remote", { remoteRealms: ["peer-b"] });
	expect(realmRemote.status).toBe(200);
	expect(realmRemote.json.realmMappings).toEqual([{ localRealm: "ldap", remoteRealm: "peer-b" }]);
	const exported = await call("PUT", "/peering/export", { localIds: ["user-1"], localRealms: ["fossantir"] });
	expect(exported.status).toBe(200);
	expect(exported.json).toEqual({
		entities: [{ localId: "user-1", remoteId: "remote-1", type: "USER" }],
		realmMappings: [{ localRealm: "fossantir", remoteRealm: "peer-a" }],
	});
	const delEnt = await call("DELETE", "/peering/entities", { localIds: ["user-1", "group-1"] });
	expect(delEnt.status).toBe(200);
	expect(delEnt.json.deleted).toBe(2);
	const delRealms = await call("DELETE", "/peering/realms", { localRealms: ["fossantir", "ldap"] });
	expect(delRealms.status).toBe(200);
	expect(delRealms.json.deleted).toBe(2);
	const imported = await call("PUT", "/peering/import", exported.json);
	expect(imported.status).toBe(200);
	expect(imported.json).toEqual({ importedEntities: 1, importedRealmMappings: 1 });
	const afterImport = await call("GET", "/peering/state");
	expect(afterImport.json.systemId).toBe(state.json.systemId);
	expect(afterImport.json.entityCount).toBe(state.json.entityCount + 1);
	expect(afterImport.json.realmMappingCount).toBe(state.json.realmMappingCount + 1);
	expect((await call("PUT", "/peering/entities/local", {localIds: ["group-1"]})).json.entities).toEqual([]);
	expect((await call("PUT", "/peering/realms/remote", {remoteRealms: ["peer-b"]})).json.realmMappings).toEqual([]);
	expect((await call("PUT", "/peering/export", {localIds: ["user-1"], localRealms: ["fossantir"]})).json).toEqual(exported.json);
	const emptyExport = await call("PUT", "/peering/export", { localIds: [], localRealms: [] });
	expect(emptyExport.json).toEqual({ entities: [], realmMappings: [] });
	const invalidImport = await call("PUT", "/peering/import", {
		entities: [{ localId: "rollback-user", remoteId: "rollback-remote" }],
		realmMappings: [{ localRealm: "other" }],
	});
	expect(invalidImport.status).toBe(400);
	expect((await call("PUT", "/peering/entities/local", { localIds: ["rollback-user"] })).json.entities).toEqual([]);
	const stored = await pg`select document from multipass_peering_entities where local_id = 'user-1'`;
	expect(stored[0].document).toEqual(exported.json.entities[0]);
	const remapped = { localId: "user-1", remoteId: "remote-updated", type: "USER" };
	expect((await call("PUT", "/peering/entities", { entities: [remapped] })).status).toBe(200);
	expect((await call("PUT", "/peering/entities/remote", { remoteIds: ["remote-1"] })).json.entities).toEqual([]);
	expect((await call("PUT", "/peering/entities/local", { localIds: ["user-1"] })).json.entities).toEqual([remapped]);
	await call("PUT", "/peering/entities", { entities: exported.json.entities });
	const failedImport = await call("PUT", "/peering/import", {
		entities: [{localId: "rollback-user", remoteId: "rollback-remote"}],
		realmMappings: [{localRealm: "other", remoteRealm: "peer-a"}],
	});
	expect(failedImport.status).toBe(409);
	expect((await call("PUT", "/peering/entities/local", {localIds: ["rollback-user"]})).json.entities).toEqual([]);
	expect((await call("PUT", "/peering/entities", { entities: [{ localId: "user-2", remoteId: "remote-1" }] })).status).toBe(409);
	expect((await call("PUT", "/peering/realms", { realmMappings: [{ localRealm: "other", remoteRealm: "peer-a" }] })).status).toBe(409);
	await call("DELETE", "/peering/entities", {localIds: ["user-1"]});
	await call("DELETE", "/peering/realms", {localRealms: ["fossantir"]});
});
