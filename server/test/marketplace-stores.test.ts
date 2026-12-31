import { expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

await loadServices();

const call = async (method: string, rest: string, input?: unknown) => {
	const url = new URL(rest.startsWith("/marketplace/api/") ? rest : `/marketplace/api${rest}`, "http://localhost");
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: input === undefined ? undefined : JSON.stringify(input) });
	const res = await dispatch(req, url, url.pathname);
	if (!res?.ok) throw new Error(`${method} ${rest}: ${await res?.text()}`);
	return res.status === 204 ? null : res.json();
};

test("create a marketplace, bulk look it up and read metadata history", async () => {
	const { marketplaceRid } = await call("POST", "/marketplace/api/marketplaces",  { name: "Test catalogue", definition: { type: "local", local: {} } });
	const path = `/marketplaces/${marketplaceRid}`;
	const metadata = `/marketplaces/${marketplaceRid}/metadata`;
	expect(await call("GET", path)).toMatchObject({ marketplaceRid, name: "Test catalogue" });
	const query = new URLSearchParams({ marketplaceBulkRequest: JSON.stringify({ marketplaceRids: [marketplaceRid] }) });
	expect(Object.keys(await call("GET", `/marketplaces/bulk?${query}`))).toEqual([marketplaceRid]);
	expect(await call("GET", metadata)).toEqual({ categories: [] });
	const first = { categories: ["Finance"] };
	const second = { categories: ["Operations"] };
	const { version } = await call("PUT", metadata, first);
	const latest = await call("PUT", metadata, second);
	expect(Number(latest.version)).toBe(Number(version) + 1);
	expect(await call("GET", metadata)).toEqual(second);
	expect(await call("GET", `/marketplaces/${marketplaceRid}/metadata/${version}`)).toEqual(first);
	expect(await call("GET", metadata)).toEqual(second);
	await expect(call("GET", `${metadata}/999999`)).rejects.toThrow("Default:NotFound");
	await expect(call("PUT", metadata, [])).rejects.toThrow("Default:InvalidArgument");
	expect(await call("GET", metadata)).toEqual(second);
	const other = await call("POST", "/marketplace/api/marketplaces", { name: "Separate catalogue", definition: { type: "local", local: {} } });
	expect(other.marketplaceRid).not.toBe(marketplaceRid);
	expect(await call("GET", `/marketplaces/${other.marketplaceRid}/metadata`)).toEqual({ categories: [] });
});

test("look up managed stores and isolate organization settings", async () => {
	const { managedStores } = await call("GET", "/marketplaces/managedStores");
	const id = "FOUNDRY_RULES_STORE_V2";
	expect(await call("GET", `/marketplaces/managedStores/${id}`)).toMatchObject({ storeName: "Foundry Rules Store V2", rid: managedStores[id].rid });
	expect(await call("PUT", "/marketplaces/managedStores", { managedMarketplaceId: "FOUNDRY_RULES_STORE" })).toEqual(managedStores.FOUNDRY_RULES_STORE);
	const path = `/marketplaces/managedStoresSettings/${crypto.randomUUID()}`;
	await call("POST", path, { enabledStores: [id] });
	expect(await call("GET", path)).toEqual({ enabledStores: [id] });
	await call("POST", `${path}-other`, { enabledStores: [] });
	await call("POST", path, { enabledStores: ["FOUNDRY_RULES_STORE"] });
	expect(await call("GET", path)).toEqual({ enabledStores: ["FOUNDRY_RULES_STORE"] });
	expect(await call("GET", `${path}-other`)).toEqual({ enabledStores: [] });
	expect(await call("PUT", "/marketplaces/managedStores", { managedMarketplaceId: id })).toEqual(managedStores[id]);
});

test("concurrent marketplace creation retains both stores and independent metadata", async () => {
 const names = ["Concurrent store A", "Concurrent store B"];
 const created = await Promise.all(names.map((name) => call("POST", "/marketplace/api/marketplaces", { name, definition: { type: "local", local: {} } })));
 const rids = created.map(({ marketplaceRid }) => marketplaceRid);
 expect(new Set(rids).size).toBe(2);
 const query = new URLSearchParams({ marketplaceBulkRequest: JSON.stringify({ marketplaceRids: rids }) });
 const stored = await call("GET", `/marketplaces/bulk?${query}`);
 for (const [index, rid] of rids.entries()) {
  expect(stored[rid]).toMatchObject({ marketplaceRid: rid, name: names[index] });
 }
 await call("PUT", `/marketplaces/${rids[0]}/metadata`, { categories: ["Only A"] });
 expect(await call("GET", `/marketplaces/${rids[0]}/metadata`)).toEqual({ categories: ["Only A"] });
 expect(await call("GET", `/marketplaces/${rids[1]}/metadata`)).toEqual({ categories: [] });
});

test("concurrent metadata writes retain both immutable snapshots", async () => {
	const { marketplaceRid } = await call("POST", "/marketplace/api/marketplaces", { name: "Concurrent catalogue", definition: { type: "local", local: {} } });
	const path = `/marketplaces/${marketplaceRid}/metadata`;
	const snapshots = [{ categories: ["First writer"] }, { categories: ["Second writer"] }];
	const results = await Promise.all(snapshots.map((snapshot) => call("PUT", path, snapshot)));
	expect(results.map(({ version }) => Number(version)).sort()).toEqual([2, 3]);
	for (const [index, result] of results.entries()) {
		expect(await call("GET", `${path}/${result.version}`)).toEqual(snapshots[index]);
	}
	expect(await call("GET", `${path}/1`)).toEqual({ categories: [] });
	const latest = results.findIndex(({ version }) => version === "3");
	expect(await call("GET", path)).toEqual(snapshots[latest]);
});
