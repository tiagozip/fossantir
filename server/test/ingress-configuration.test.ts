import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";
import { enrollmentRid } from "../lib/workspace-settings-store";

const endpoint = "/control-panel/api";
const call = async (method: string, operationPath: string, data?: unknown) => {
	const path = `${endpoint}${operationPath}`;
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${operationPath}`);
	return response;
};
const value = async (method: string, path: string, data?: unknown) => (await call(method, path, data)).json();

beforeAll(async () => { await loadServices(); });

test("ingress patches persist, update, apply, and filter by enrollment and domain", async () => {
	expect(await value("GET", `/ingress/enrollment/${enrollmentRid}/availability`)).toBe(true);
	const created = await value("POST", `/ingress/enrollment/${enrollmentRid}/create-patch`, {
		domain: "example.test",
		allowedCountries: ["GB", "CA"],
	});
	expect(created.enrollmentRid).toBe(enrollmentRid);
	expect(created.status).toBe("PENDING");
	expect(await value("GET", `/ingress/enrollment/${enrollmentRid}/pending-patch-rids`)).toContain(created.rid);
	const fetched = await value("PUT", "/ingress/patches", { patchRids: [created.rid, "missing"] });
	expect(fetched.map((patch: { rid: string }) => patch.rid)).toEqual([created.rid]);
	const updated = await value("PUT", `/ingress/patch/${encodeURIComponent(created.rid)}`, {
		status: "APPLIED",
		note: "approved",
	});
	expect(updated.configuration.note).toBe("approved");
	expect(await value("GET", `/ingress/enrollment/${enrollmentRid}/pending-patch-rids`)).not.toContain(created.rid);
	expect((await value("GET", `/ingress/enrollment/${enrollmentRid}/applied-patches/example.test`)).map((patch: { rid: string }) => patch.rid)).toContain(created.rid);
	expect(await value("GET", `/ingress/enrollment/${enrollmentRid}/applied-patches/unrelated.test`)).toEqual([]);
	const url = new URL(`http://localhost/control-panel/api/ingress/enrollment/${enrollmentRid}/domain/example.test/allowable-countries`);
	const routed = await dispatch(new Request(url), url, url.pathname);
	expect(routed?.status).toBe(200);
	expect((await routed?.json()).countries).toEqual(["GB", "CA"]);
	const proxied = await value("POST", `/ingress/enrollment/${enrollmentRid}/proxied-ingress/create-patch`, {
		domain: "proxy.test",
		cidrs: ["10.0.0.0/8"],
	});
	expect(proxied.proxied).toBe(true);
	expect((await value("PUT", "/ingress/patches", [proxied.rid]))[0].configuration.cidrs).toEqual(["10.0.0.0/8"]);
	expect((await call("POST", `/ingress/enrollment/${enrollmentRid}/create-patch`, [])).status).toBe(400);
	const wrapped = await value("PUT", `/ingress/patch/${encodeURIComponent(proxied.rid)}`, { patch: { cidrs: ["192.168.0.0/16"] } });
	expect(wrapped.configuration.cidrs).toEqual(["192.168.0.0/16"]);
	expect(wrapped.status).toBe("PENDING");
	expect((await call("PUT", `/ingress/patch/${encodeURIComponent(proxied.rid)}`, [])).status).toBe(400);
	expect((await call("PUT", "/ingress/patch/missing", { status: "APPLIED" })).status).toBe(404);
});

test("ingress migration, access, networking, country and proxy settings use stored state", async () => {
	expect((await value("PUT", `/ingress/enrollment/${enrollmentRid}/start-migration`)).status).toBe("IN_PROGRESS");
	expect((await value("GET", `/ingress/enrollment/${enrollmentRid}/migration-status`)).status).toBe("IN_PROGRESS");
	expect((await value("PUT", `/ingress/enrollment/${enrollmentRid}/complete-migration`)).status).toBe("COMPLETED");
	expect((await value("GET", `/ingress/enrollment/${enrollmentRid}/migration-status`)).status).toBe("COMPLETED");
	expect((await value("PUT", `/ingress/enrollment/${enrollmentRid}/revert-migration`)).status).toBe("REVERTED");
	expect((await value("GET", `/ingress/enrollment/${enrollmentRid}/migration-status`)).status).toBe("REVERTED");
	expect(await value("GET", `/ingress/enrollment/${enrollmentRid}/availability`)).toBe(false);
	expect((await value("PUT", `/ingress/enrollment/${enrollmentRid}/palantir-access?palantirAccessEnabled=true`)).enabled).toBe(true);
	expect((await value("PUT", `/ingress/enrollment/${enrollmentRid}/palantir-access`, { enabled: false })).enabled).toBe(false);
	expect((await value("GET", `/ingress/enrollment/${enrollmentRid}/contributors-can-approve`)).contributorsCanApprove).toBe(true);
	expect((await value("GET", `/ingress/enrollment/${enrollmentRid}/domain/unknown.test/allowable-countries`)).countries).toEqual(["US"]);
	expect((await value("GET", "/ingress/user-networking-info")).enrollmentRids).toContain(enrollmentRid);
	expect((await value("PUT", `/ingress/proxy-protocol/migrate/${enrollmentRid}`, {})).migrated).toBe(true);
	expect((await value("PUT", "/ingress/proxy-protocol/migrate", { enrollmentRids: [enrollmentRid] })).migratedEnrollmentRids).toEqual([
		enrollmentRid,
	]);
	const configuration = await value("GET", "/ingress/migration-configuration");
	expect(configuration.proxyProtocolMigratedEnrollmentRids).toContain(enrollmentRid);
	expect(configuration.enrollmentStatuses[enrollmentRid]).toBe("REVERTED");
	expect(await value("PUT", "/ingress/subdomains/by-rids", ["ri.control-panel.main.subdomain.missing"])).toEqual({});
});
