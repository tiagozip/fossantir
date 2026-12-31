import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { conjureRequest } from "./helpers/conjure-request";

const call = (method: string, path: string, input?: unknown) =>
	conjureRequest(method, `/magritte-coordinator/api${path}`, input);

test("source cloud migration records and reverts runtime state", async () => {
	const sourceRid = await (await call("POST", "/sources", { name: "Warehouse", sourceType: "jdbc", agentRids: ["agent-one"] })).json().then((source) => source.rid);
	const before = await (await call( "POST", `/cloud-migration-v2/source-migration-info/${sourceRid}`)).json();
	expect(before.migrationStatus).toBe("NOT_MIGRATED");
	const migrated = await (await call( "POST", "/cloud-migration-v2/migrate-source", {
		sourceId: sourceRid, representativeAgentId: "agent-one", egressPolicies: [{ host: "db.internal" }], driver: { type: "postgres" }, certificates: ["ca"],
	})).json();
	expect(migrated.migrationStatus).toBe("MIGRATED");
	const source = await (await call( "GET", `/sources/${sourceRid}`)).json();
	expect(source.agentRids).toEqual([]);
	const info = await (await call( "POST", `/cloud-migration-v2/source-migration-info/${sourceRid}`)).json();
	expect(info.migration.representativeAgentId).toBe("agent-one");
	expect(info.migration.egressPolicies).toEqual([{ host: "db.internal" }]);
	expect(info.migration.driver).toEqual({ type: "postgres" });
	expect(info.migration.certificates).toEqual(["ca"]);
	expect(info.migration.originalAgents).toBeUndefined();
	expect(Number.isNaN(Date.parse(info.migration.migratedAt))).toBe(false);
	const stored = await kvGet<{ entries: [string, unknown][] }>("magritte-coordinator", "cloud-migrations");
	expect(stored?.entries.some(([id]) => id === sourceRid)).toBe(true);
	const reverted = await (await call( "POST", `/cloud-migration-v2/revert-source-migration/${sourceRid}`)).json();
	expect(reverted.migrationStatus).toBe("NOT_MIGRATED");
	expect((await (await call( "GET", `/sources/${sourceRid}`)).json()).agentRids).toEqual(["agent-one"]);
	const restored = await call("POST", `/cloud-migration-v2/source-migration-info/${sourceRid}`);
	expect(restored.status).toBe(200);
	expect(await restored.json()).toMatchObject({ sourceId: sourceRid, migrationStatus: "NOT_MIGRATED", migration: null });
	const afterRevert = await kvGet<{ entries: [string, unknown][] }>("magritte-coordinator", "cloud-migrations");
	expect(afterRevert?.entries.some(([id]) => id === sourceRid)).toBe(false);
	expect((await call("POST", `/cloud-migration-v2/revert-source-migration/${sourceRid}`)).status).toBe(400);
	const again = { sourceId: sourceRid, representativeAgentId: "agent-one" };
	expect((await call("POST", "/cloud-migration-v2/migrate-source", { ...again, representativeAgentId: "agent-unknown" })).status).toBe(400);
	expect((await call("POST", "/cloud-migration-v2/migrate-source", { ...again, sourceId: "ri.magritte.main.source.absent" })).status).toBe(404);
	expect((await call("POST", "/cloud-migration-v2/migrate-source", again)).status).toBe(200);
	expect((await call("POST", "/cloud-migration-v2/migrate-source", again)).status).toBe(409);
	const repeatedInfo = await call("POST", `/cloud-migration-v2/source-migration-info/${sourceRid}`);
	expect(repeatedInfo.status).toBe(200);
	expect((await repeatedInfo.json()).migration.egressPolicies).toEqual([]);
	expect((await call("POST", `/cloud-migration-v2/revert-source-migration/${sourceRid}`)).status).toBe(200);
	expect((await (await call("GET", `/sources/${sourceRid}`)).json()).agentRids).toEqual(["agent-one"]);
	expect((await call("POST", "/cloud-migration-v2/source-migration-info/ri.magritte.main.source.absent")).status).toBe(404);
});
