import { beforeAll, expect, test } from "bun:test";
import { homePathOf } from "../lib/client-addresses";
import { fallbackUser, userContext } from "../lib/current-user";
import { now, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const call = async (path: string, body: unknown, user: typeof fallbackUser = fallbackUser, method = "POST") =>
	userContext.run(user, async () => {
		const url = new URL(`http://localhost${path}`);
		const response = await dispatch(
			new Request(url, {
				method,
				headers: { "content-type": "application/json" },
				body: method === "GET" ? undefined : JSON.stringify(body),
			}),
			url,
			url.pathname,
		);
		return { status: response?.status, body: await response?.json() };
	});

const projectRid = async () => {
	const rid = `ri.compass.main.folder.${crypto.randomUUID()}`;
	const stamp = now();
	resources.push({ rid, name: "Search arounds", type: "compass-project", parent: null, createdBy: fallbackUser.id, createdAt: stamp, updatedAt: stamp } as never);
	return rid;
};

const stranger = { ...fallbackUser, id: "address-stranger", isAdmin: false };

beforeAll(async () => {
	await loadServices();
});

test("a map made at the address the client calls is the same map at the old one", async () => {
	const created = await call("/gaia/api/public/createMap", { title: "Field survey" });
	expect(created.status).toBe(200);
	const { mapId } = created.body;
	const renamed = await call("/ai-fde/api/public/updateMetadata", { mapId, title: "Renamed" });
	expect(renamed.status).toBe(200);
	const copy = await call("/gaia/api/public/copyMap", { mapId, title: "Copy" });
	expect(copy.status).toBe(200);
	expect(copy.body.mapId).not.toBe(mapId);
});

test("a stranger is refused at both addresses", async () => {
	const { mapId } = (await call("/gaia/api/public/createMap", { title: "Private" })).body;
	for (const base of ["/gaia/api", "/ai-fde/api"]) {
		expect((await call(`${base}/public/updateMetadata`, { mapId, title: "taken" }, stranger)).status).toBe(403);
		expect((await call(`${base}/public/connections/${mapId}`, undefined, stranger, "GET")).status).toBe(403);
	}
});

test("a search around made at the opus address can be loaded in bulk and edited there", async () => {
	const project = await projectRid();
	const base = "/opus-server/api/search-around/v2";
	const { body: rid } = await call(base, { name: "neighbours", parentFolderRid: project, searchAround: { steps: [] } });
	const bulk = await call(`${base}/searchArounds`, { searchAroundRids: [rid] });
	expect(bulk.status).toBe(200);
	expect(Object.keys(bulk.body.searchArounds)).toEqual([rid]);
	const edited = await call(`${base}/${rid}`, { searchAround: { steps: [{ objectTypeRid: "a" }] } }, fallbackUser, "PUT");
	expect(edited.status).toBe(200);
	const loaded = await call(`${base}/${rid}`, undefined, fallbackUser, "GET");
	expect(loaded.body.searchAroundV2).toMatchObject({ version: 2, steps: [{ objectTypeRid: "a" }] });
});

test("only operations the client calls at an address are answered there", () => {
	expect(homePathOf("POST", "/gaia/api/public/createMap")).toBe("/ai-fde/api/public/createMap");
	expect(homePathOf("DELETE", "/gaia/api/public/createMap")).toBeUndefined();
	expect(homePathOf("POST", "/gaia/api/threads/create")).toBeUndefined();
	expect(homePathOf("POST", "/gaia/api/public/createMap/more")).toBeUndefined();
	expect(homePathOf("POST", "/ai-fde/api/public/createMap")).toBeUndefined();
});
