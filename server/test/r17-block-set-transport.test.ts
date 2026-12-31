import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";

await loadServices();
const call = async (method: string, path: string, payload?: unknown) => {
	const url = new URL(`/marketplace/api${path}`, "http://localhost");
	const binary = payload instanceof Uint8Array;
	const response = await dispatch(new Request(url, { method, headers: { "content-type": binary ? "application/octet-stream" : "application/json" }, body: payload === undefined ? undefined : binary ? payload : JSON.stringify(payload) }), url, url.pathname);
	expect(response?.status).toBeGreaterThanOrEqual(200);
	expect(response?.status).toBeLessThan(300);
	return response!.headers.get("content-type")?.includes("application/json") ? response!.json() : new Uint8Array(await response!.arrayBuffer());
};

test("transport exports and imports signed persisted packages", async () => {
	const store = "ri.marketplace.main.marketplace.demo";
	const target = "ri.marketplace.main.marketplace.aipnow-reference-resources";
	const product = `transport-${crypto.randomUUID()}`;
	await call("POST", "/packaging/products", { id: product, name: "transport", marketplaceRid: store });
	const version = await call("POST", `/packaging/products/${product}/versions`, { resources: [{ rid: "source", kind: "dataset" }], roots: ["source"] });
	const key = await call("GET", "/block-set-transport/signing-key");
	expect(key.publicKey).toContain("BEGIN PUBLIC KEY");
	expect(await call("GET", "/block-set-transport/signing-key")).toEqual(key);
	expect(await call("POST", `/block-set-transport/${store}/permission`)).toMatchObject({ allowed: true });
	expect(await call("POST", `/block-set-transport/${store}/permission/export`)).toMatchObject({ allowed: true });
	const single = await call("POST", `/block-set-transport/${store}/version/${version.versionId}`, {});
	const parsed = JSON.parse(new TextDecoder().decode(single));
	expect(parsed.publicKey).toBe(key.publicKey);
	expect(parsed.products[0].versions[0].manifest.blocks[0].resourceRid).toBe("source");
	const bulk = await call("POST", `/block-set-transport/${store}/bulk`, { blockSetVersions: [version.versionId] });
	expect(JSON.parse(new TextDecoder().decode(bulk)).products[0].id).toBe(product);
	expect((await call("POST", `/block-set-transport/${target}/upload`, single)).imported).toContain(product);
	expect((await call("POST", `/block-set-transport/${target}/upload/bulk`, bulk)).imported).toContain(product);
	const parent = "ri.compass.main.folder.proj-demo";
	expect((await call("POST", `/block-set-transport/${target}/upload/asCode/${parent}`, single)).parentRid).toBe(parent);
	expect((await kvGet<{ products: string[] }>("marketplace-transport-as-code", parent))?.products).toContain(product);
	expect((await kvGet<{ id: string; marketplaceRid: string }[]>("marketplace-packaging", "products"))?.some((item) => item.id === product && item.marketplaceRid === target)).toBe(true);
});
