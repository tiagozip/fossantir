import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";

await loadServices();

const call = async (method: string, path: string, body?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await dispatch(new Request(url, { method, body: body === undefined ? undefined : JSON.stringify(body) }), url, url.pathname);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return { status: response.status, data: response.status === 204 ? undefined : await response.json() };
};
const upgradeVersion = (rid: string) => call("GET", `/ai-fde/api/marketplace/install-information/${rid}/upgrade-version`);

test("marketplace upgrade information follows the saved pipeline version", async () => {
	const created = await call("POST", "/eddie/api/pipelines-v2/create", { name: `Marketplace pipeline ${crypto.randomUUID()}` });
	expect(created.status).toBe(200);
	const rid = created.data.pipeline.rid;
	const sandbox = created.data.initialSandbox.id;
	const second = (await call("POST", "/eddie/api/pipelines-v2/create", { name: `Other marketplace pipeline ${crypto.randomUUID()}` })).data.pipeline.rid;
	const initial = await upgradeVersion(rid);
	expect(initial).toEqual({ status: 200, data: { marketplaceUpgradeVersion: null } });
	const path = `/eddie/api/pipelines-v2/${rid}/sandboxes/${sandbox}/push`;
	const first = await call("POST", path, { message: "Install version 1", snapshot: { marketplaceUpgradeVersion: "release-1" } });
	expect(first.status).toBe(200);
	expect((await upgradeVersion(rid)).data.marketplaceUpgradeVersion).toBe("release-1");
	expect((await upgradeVersion(second)).data.marketplaceUpgradeVersion).toBeNull();
	const next = await call("POST", path, { message: "Install version 2", snapshot: { marketplaceUpgradeVersion: "release-2" } });
	expect(next.data.newVersionId).not.toBe(first.data.newVersionId);
	expect(await upgradeVersion(rid)).toEqual({ status: 200, data: { marketplaceUpgradeVersion: "release-2" } });
	let stored = await kvGet<{ pipelines: Record<string, unknown>; snapshots: Record<string, { snapshot: { marketplaceUpgradeVersion: string } }> }>("eddie", "pipeline-state");
	for (let attempt = 0; attempt < 50 && !stored?.snapshots[next.data.newVersionId]; attempt++) {
		await Bun.sleep(100);
		stored = await kvGet<{ pipelines: Record<string, unknown>; snapshots: Record<string, { snapshot: { marketplaceUpgradeVersion: string } }> }>("eddie", "pipeline-state");
	}
	expect(stored?.snapshots[next.data.newVersionId].snapshot.marketplaceUpgradeVersion).toBe("release-2");
	expect((await upgradeVersion(`ri.eddie.main.pipeline.${crypto.randomUUID()}`)).status).toBe(404);
});
