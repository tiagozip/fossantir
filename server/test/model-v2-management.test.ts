import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";

await loadServices();

const call = async (path: string, method = "GET", payload?: unknown) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await dispatch(new Request(url, { method, body: payload === undefined ? undefined : JSON.stringify(payload) }), url, url.pathname);
	expect(response).toBeDefined();
	expect(response!.status).toBe(200);
	return response!.json();
};

test("ModelV2Service updates the shared catalog and cleans only orphan variants", async () => {
	const variant = await call("/model/v2", "POST", { displayName: "Managed model", tags: ["obsolete", "retained"] });
	const rid = variant.modelVariantRid;
	await call(`/model/v2/${rid}/tag`, "DELETE", { tag: "obsolete" });
	expect((await call(`/model/v2/variant/${rid}`)).tags).toEqual(["retained"]);
	await call(`/model/v2/variant/${rid}`, "POST", { displayName: "Renamed model", description: "Round trip" });
	expect((await call(`/model/v2/variant/${rid}`)).name).toBe("Renamed model");
	const version = await call(`/model/v2/${rid}`, "POST", { description: "Initial" });
	const secondVersion = await call(`/model/v2/${rid}`, "POST", { description: "Second" });
	const firstPage = await call(`/model/v2/${rid}/versions?maxPageSize=1`);
	expect(Object.keys(firstPage.modelVersions)).toEqual([version.rid]);
	expect(firstPage.nextPageToken).toBe("1");
	const secondPage = await call(`/model/v2/${rid}/versions?maxPageSize=1&pageToken=${firstPage.nextPageToken}`);
	expect(Object.keys(secondPage.modelVersions)).toEqual([secondVersion.rid]);
	expect(secondPage.nextPageToken).toBeNull();
	expect(await call(`/model/v2/config/variant/${rid}/published/latest`)).toBeNull();
	await call(`/model/v2/version/${version.rid}`, "POST", { description: "Updated version" });
	expect((await call(`/model/v2/${version.rid}`)).description).toBe("Updated version");
	const configRid = await call(`/model/v2/config/${version.rid}`, "PUT", {});
	await call(`/model/v2/config/${configRid}`, "POST", { description: "Draft config" });
	expect((await call(`/model/v2/config/${configRid}`)).description).toBe("Draft config");
	const draft = await call(`/model/v2/config/${version.rid}/draft`);
	expect(Object.keys(draft)).toEqual([configRid]);
	expect(draft[configRid]).toBeString();
	await call(`/model/v2/config/${configRid}/publish`, "POST", { message: "Production" });
	expect(await call(`/model/v2/config/${version.rid}/draft`)).toEqual({});
	expect(await call(`/model/v2/config/variant/${rid}/published/latest`)).toBe(configRid);
	expect((await call(`/model/v2/config/${version.rid}/published`))[configRid].message).toBe("Production");
	const orphan = await call("/model/v2", "POST", { displayName: "Unused" });
	const cleanup = await call("/model/v2/variants?deleteOrphans=true", "DELETE");
	expect(cleanup.deleted).toContain(orphan.rid);
	expect(cleanup.deleted).not.toContain(rid);
	expect((await call(`/model/v2/variant/${rid}`)).modelVersionRids).toEqual([version.rid, secondVersion.rid]);
	const stored = await kvGet<{ variants: Array<[string, { description: string }]> }>("models", "catalog");
	expect(JSON.stringify(stored)).toContain("Draft config");
	expect(JSON.stringify(stored)).not.toContain(orphan.rid);
});
