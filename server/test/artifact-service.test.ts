import { expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import { currentUser } from "../lib/current-user";
import { contourArtifacts, contourArtifactVersions, quiverArtifacts, quiverArtifactVersions } from "../services/artifact-service";
import quiver from "../services/quiver";

const call = async (target: typeof contourArtifacts, method: string, path: string, payload: unknown = {}) => {
	const url = new URL(`http://localhost${path}`);
	return (await target.handle({
		req: new Request(url, { method }), url, path: url.pathname, method, body: async () => payload,
	})) as Response;
};
const base = "/quiver/api/artifact";
const coveredOperations = [
	"/artifact/answer", "/artifact/authorization/{artifactId}", "/artifact/check-artifact-permissions",
	"/artifact/check-personal-artifact-permissions", "/artifact/check-personal-artifact-permissions/{artifactId}",
	"/artifact/check-users-access-to-security", "/artifact/check-users-access-v2/{artifactId}",
	"/artifact/conjunctive-authorization-marking-categories", "/artifact/externalIds", "/artifact/feature-flags",
	"/artifact/filter-peerable-artifact-ids", "/artifact/find-local-gids-from-remote-gids", "/artifact/gatekeeper-rids",
	"/artifact/generally-available-artifact/{artifactId}", "/artifact/get-gatekeeper-operations", "/artifact/has-gatekeeper-operations",
	"/artifact/has-gatekeeper-operations-bulk", "/artifact/load_gids_from_local_ids", "/artifact/load_gids_from_mids",
	"/artifact/load_gids_from_mids_v2", "/artifact/load_local_ids_from_gids", "/artifact/load_mids_from_gids",
	"/artifact/load_mids_from_gids_v2", "/artifact/local_system_id", "/artifact/localIds", "/artifact/mid-aware",
	"/artifact/multitenancy-enabled", "/artifact/ontology", "/artifact/recently_modified", "/artifact/scroll",
	"/artifact/semantic-search", "/artifact/service/token/{artifactId}", "/artifact/store-platform-status", "/artifact/store-view",
	"/artifact/token", "/artifact/token-for-security", "/artifact/token-with-expiration/{artifactId}",
	"/artifacts/v1/{artifactRid}", "/artifacts/v1/{artifactRid}/history",
	"/artifacts/v1/{artifactRid}/version/{artifactVersion}/metadata", "/artifacts/v1/{artifactRid}/version/{artifactVersion}/provenance",
	"/artifacts/v1/{artifactRid}/versions/{artifactVersion}",
];
const rid = "ri.quiver.main.artifact.ops094";

const result = async (method: string, suffix: string, payload: unknown = {}) => {
	const response = await call(quiverArtifacts, method, `${base}/${suffix}`, payload);
	expect(response.status).toBe(200);
	return response.json();
};

test("artifacts persist, search, scroll, answer, and report their ontology", async () => {
	expect(coveredOperations).toHaveLength(42);
	const item = { id: rid, type: "dashboard", name: "Churn board", description: "Customer churn in March", localId: "local-094", mid: "mid-094", gatekeeperRid: rid, peerable: true, generallyAvailable: true };
	expect((await call(quiverArtifacts, "POST", `${base}/store_many`, { artifacts: [item] })).status).toBe(204);
	expect((await (await call(quiverArtifacts, "GET", `${base}/load/${rid}`)).json()).name).toBe("Churn board");
	expect(Object.keys((await (await call(quiverArtifacts, "PUT", `${base}/load_many`, [rid, "absent"])).json()).artifacts)).toEqual([rid]);
	expect((await kvGet<{ entries: unknown[] }>("artifact-service", "artifacts"))?.entries.length).toBeGreaterThan(0);
	expect((await result("PUT", "semantic-search", { query: "churn" })).artifacts[0].id).toBe(rid);
	expect((await result("PUT", "semantic-search", { query: "no matching text 094" })).artifacts).toHaveLength(0);
	expect((await result("PUT", "recently_modified", { modifiedAfter: "2000-01-01" })).artifacts.some((a: { id: string }) => a.id === rid)).toBe(true);
	expect((await result("POST", "scroll", { limit: 1 })).artifacts).toHaveLength(1);
	expect((await result("PUT", "answer", { question: "churn" })).sources[0].artifactId).toBe(rid);
	expect((await result("PUT", "answer", { question: "no matching text 094" })).answer).toBeNull();
	expect((await result("GET", "ontology")).artifactTypes).toContain("dashboard");
	expect((await result("GET", `authorization/${rid}`))).toBe(rid);
	expect((await call(quiverArtifacts, "GET", `${base}/authorization/missing`)).status).toBe(404);
});

test("identity translation and authorization reflect stored artifacts, not input echoes", async () => {
	const item = { id: rid, type: "dashboard", name: "Churn board", localId: "local-094", mid: "mid-094", peerable: true, generallyAvailable: true };
	await call(quiverArtifacts, "POST", `${base}/store_many`, { artifacts: [item] });
	for (const [name, key, value] of [
		["load_gids_from_local_ids", "localRids", "local-094"],
		["load_gids_from_mids", "mids", "mid-094"],
		["load_gids_from_mids_v2", "mids", "mid-094"],
		["find-local-gids-from-remote-gids", "gids", rid],
		["externalIds", "localRids", "local-094"],
	] as const) {
		expect(await result("PUT", name, { [key]: [value, "absent"] })).toEqual({ [value]: rid });
	}
	for (const name of ["load_local_ids_from_gids", "localIds"]) expect(await result("PUT", name, { gids: [rid, "missing"] })).toEqual({ [rid]: "local-094" });
	for (const name of ["load_mids_from_gids", "load_mids_from_gids_v2"]) expect(await result("PUT", name, { gids: [rid] })).toEqual({ [rid]: "mid-094" });
	expect(await result("PUT", "filter-peerable-artifact-ids", [rid, "missing"])).toEqual([rid]);
	expect(await result("PUT", "gatekeeper-rids", { artifactIds: [rid, "missing"] })).toEqual({ gatekeeperRidByArtifactId: { [rid]: rid } });
	expect(await result("PUT", `generally-available-artifact/${rid}`)).toBe(true);
	expect(await result("PUT", "generally-available-artifact/missing")).toBe(false);
	for (const name of ["check-artifact-permissions", "check-personal-artifact-permissions"]) {
		const access = await result("PUT", name, { artifactIds: [rid, "missing"] });
		expect(access[rid].discretionary).toBe("HAS_ACCESS");
		expect(access.missing.discretionary).toBe("NO_ACCESS");
	}
	expect((await result("PUT", `check-personal-artifact-permissions/${rid}`)).discretionary).toBe("HAS_ACCESS");
	expect(await result("PUT", "has-gatekeeper-operations", { artifactId: rid, operations: ["compass:view"] })).toBe(true);
	expect(await result("PUT", "has-gatekeeper-operations-bulk", { artifactIds: [rid, "missing"] })).toEqual({ [rid]: true, missing: false });
	expect((await result("PUT", "get-gatekeeper-operations", { artifactIds: [rid] }))[rid]).toContain("compass:view");
	const users = await result("PUT", `check-users-access-v2/${rid}`, { userIds: ["unknown-user", currentUser().id] });
	expect(users["unknown-user"].discretionary).toBe("NO_ACCESS");
	expect(users[currentUser().id].discretionary).toBe("HAS_ACCESS");
	const security = await result("PUT", "check-users-access-to-security", { securityId: rid, userIds: ["unknown-user", currentUser().id] });
	expect(security["unknown-user"].discretionary).toBe("NO_ACCESS");
	expect(security[currentUser().id].discretionary).toBe("HAS_ACCESS");
	await kvSet("artifact-service", "settings", { localSystemId: "local-artifact-system-094" });
	expect(await result("GET", "local_system_id")).toBe("local-artifact-system-094");
});

test("view and platform status persist; feature settings and marking categories read database state", async () => {
	await call(quiverArtifacts, "POST", `${base}/store_many`, { artifacts: [{ id: rid, type: "board", name: "Status board" }] });
	expect((await call(quiverArtifacts, "PUT", `${base}/store-view`, { artifactId: rid })).status).toBe(204);
	expect((await call(quiverArtifacts, "PUT", `${base}/store-platform-status`, { artifactId: rid, status: "healthy" })).status).toBe(204);
	expect((await kvGet<{ entries: Array<[string, { count: number }]> }>("artifact-service", "views"))?.entries[0][1].count).toBeGreaterThan(0);
	expect((await kvGet<{ entries: Array<[string, { status: string }]> }>("artifact-service", "platform-statuses"))?.entries[0][1].status).toBe("healthy");
	await kvSet("multipass-markings", "state", { categories: [{ id: "category-094", categoryType: "CONJUNCTIVE" }, { id: "other", categoryType: "DISJUNCTIVE" }], markings: [] });
	await kvSet("artifact-service", "feature-flags", { search: true });
	await kvSet("artifact-service", "settings", { midAware: true, multitenancyEnabled: true });
	expect(await result("GET", "conjunctive-authorization-marking-categories")).toEqual(["category-094"]);
	expect(await result("GET", "feature-flags")).toEqual({ search: true });
	expect(await result("GET", "mid-aware")).toBe(true);
	expect(await result("GET", "multitenancy-enabled")).toBe(true);
	const token = (await result("PUT", `token-with-expiration/${rid}`)).token;
	expect((await kvGet<{ entries: Array<[string, { artifactId: string }]> }>("artifact-service", "tokens"))?.entries.find(([key]) => key === token)?.[1].artifactId).toBe(rid);
	expect((await result("PUT", "token-for-security", { artifactId: rid })).token).toBeString();
	expect((await result("PUT", `service/token/${rid}`)).token).toBeString();
	expect((await call(quiverArtifacts, "DELETE", `${base}/token`, { token })).status).toBe(204);
	expect((await kvGet<{ entries: Array<[string, { revoked?: boolean }]> }>("artifact-service", "tokens"))?.entries.find(([key]) => key === token)?.[1].revoked).toBe(true);
});

test("versioned artifacts delegate to published quiver state", async () => {
	const prefix = "/quiver/api/artifacts/v1";
	const created = await (await call(quiver, "POST", prefix, { name: "Test board", metadata: { type: "DASHBOARD" } })).json();
	const artifactRid = created.id as string;
	const published = await (await call(quiver, "POST", `${prefix}/${artifactRid}/publish`, { value: { type: "dashboardArtifactValue", dashboardArtifactValue: { value: { title: "Original" }, signature: {} } } })).json();
	const version = published.version as string;
	const metadata = `${prefix}/${artifactRid}/version/${version}/metadata`;
	expect(await call(quiverArtifactVersions, "PUT", metadata, { analysisVersion: 3 })).toBeUndefined();
	expect((await call(quiver, "PUT", metadata, { analysisVersion: 3 })).status).toBe(200);
	expect((await (await call(quiver, "GET", `${prefix}/${artifactRid}`)).json()).artifact.analysisVersion).toBe(3);
	expect((await (await call(quiver, "GET", `${prefix}/${artifactRid}/history`)).json()).artifactVersions).toHaveLength(1);
	expect((await (await call(quiver, "GET", `${prefix}/${artifactRid}/versions/${version}`)).json()).artifactVersion).toBe(version);
	const provenance = `${prefix}/${artifactRid}/version/${version}/provenance`;
	expect(await call(quiverArtifactVersions, "PUT", provenance, { source: "test" })).toBeUndefined();
	expect((await call(quiver, "PUT", provenance, { source: "test" })).status).toBe(204);
	expect((await (await call(quiver, "GET", `${prefix}/${artifactRid}/versions/${version}`)).json()).provenance).toEqual({ source: "test" });
	expect((await call(contourArtifactVersions, "POST", "/contour/api/artifacts/v1/bulk/latest", { artifactRids: [rid] })).status).toBe(200);
	expect(await call(contourArtifacts, "GET", "/contour/api/artifact/nonsense")).toBeUndefined();
});
