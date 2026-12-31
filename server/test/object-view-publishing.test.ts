import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

beforeAll(async () => {
	await loadServices();
});

const call = async (method: string, path: string, data: unknown = {}) => {
	const url = new URL(`http://localhost/hubble-server/api/object-views/v8/configuration${path}`);
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: method === "GET" ? undefined : JSON.stringify(data) });
	return (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 599 });
};
const config = (id: string) => ({ tabs: [{ id }], panels: [], objectSetPanels: [], fullWidthView: false });
const typeRid = () => `ri.ontology.main.object-type.publishing-${crypto.randomUUID().slice(0, 8)}`;

test("viewers keep the published configuration while a newer draft is only saved", async () => {
	const rid = typeRid();
	const tabOf = async (path: string) => (await (await call("POST", path)).json()).config.configuration.tabs[0].id;
	await call("PUT", `/v2/${rid}/store-config`, { config: config("live") });
	await call("PUT", `/v2/${rid}/publish-by-default`, false);
	await call("PUT", `/v2/${rid}/store-config`, { config: config("draft") });
	expect(await tabOf(`/${rid}/load-latest-saved-config`)).toBe("draft");
	for (const path of [`/v2/${rid}/load-config`, `/${rid}/load-config`, `/v3/${rid.replace("ontology.main.object-type", "object-view.main.object-view")}/load-latest-config`])
		expect(await tabOf(path)).toBe("live");
	expect((await call("PUT", `/v2/${rid}/2/publish`)).status).toBe(204);
	expect(await tabOf(`/v2/${rid}/load-config`)).toBe("draft");
	await Bun.sleep(5);
	expect((await call("PUT", `/v2/${rid}/1/publish`)).status).toBe(204);
	expect(await tabOf(`/v2/${rid}/load-config`)).toBe("live");
});

test("the auto-publish setting saved for an object type also applies on its branches", async () => {
	const rid = typeRid();
	const branchRid = "ri.branch.main.branch.feature";
	const query = `?branchRid=${branchRid}`;
	await call("PUT", `/v2/${rid}/publish-by-default`, false);
	expect(await (await call("GET", `/v2/${rid}/publish-by-default${query}`)).json()).toBe(false);
	await call("PUT", `/v2/${rid}/store-config`, { config: config("branch"), branch: { type: "rid", rid: branchRid } });
	const manifest = await (await call("POST", `/v2/${rid}/load-manifest`, { publishedOnly: true, branch: { type: "rid", rid: branchRid } })).json();
	expect(manifest.manifestPage.entries).toEqual([]);
});

test("loading a version that was never saved is not found", async () => {
	const rid = typeRid();
	await call("PUT", `/v2/${rid}/store-config`, { config: config("only") });
	expect((await call("POST", `/v2/${rid}/1/load-config`)).status).toBe(200);
	expect((await call("POST", `/v2/${rid}/7/load-config`)).status).toBe(404);
	expect((await call("POST", `/${rid}/7/load-config`)).status).toBe(404);
});
