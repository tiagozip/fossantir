import { expect, test } from "bun:test";
import { generateKeyPairSync, sign } from "node:crypto";
import { kvGet, kvSet } from "../db";
import { userContext, fallbackUser } from "../lib/current-user";
import marketplace from "../services/marketplace";
import { marketplaceCall } from "./marketplace-api-call";

const call = marketplaceCall(marketplace);
const store = "ri.marketplace.main.marketplace.demo";

test("bulk transport enforces the remaining quota before changing packages", async () => {
	const user = { ...fallbackUser, id: `quota-${crypto.randomUUID()}`, isAdmin: true };
	const key = generateKeyPairSync("ed25519", { publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
	const products = [0, 1].map((index) => ({ id: `quota-${user.id}-${index}`, name: "quota", marketplaceRid: store, versions: [] }));
	const archive = (items: typeof products) => ({ format: "fossantir-block-sets-v1", products: items, publicKey: key.publicKey, signature: sign(null, Buffer.from(JSON.stringify(items)), key.privateKey).toString("base64") });
	await userContext.run(user, async () => {
		await kvSet("marketplace-transport-quota", user.id, { used: 99 });
		const url = new URL(`http://localhost/marketplace/api/block-set-transport/${store}/upload/bulk`);
		const payload = archive(products);
		const response = await marketplace.handle({ req: new Request(url, { method: "POST", body: JSON.stringify(payload) }), url, path: url.pathname, method: "POST", body: async () => payload });
		expect(response?.status).toBe(403);
		expect((await kvGet<{ used: number }>("marketplace-transport-quota", user.id))?.used).toBe(99);
		expect((await kvGet<{ id: string }[]>("marketplace-packaging", "products"))?.some((product) => products.some((item) => item.id === product.id)) ?? false).toBe(false);
		expect((await call(`/block-set-transport/${store}/upload/bulk`, "POST", archive(products.slice(0, 1)))).imported).toEqual([products[0].id]);
		expect((await kvGet<{ used: number }>("marketplace-transport-quota", user.id))?.used).toBe(100);
	});
});

test("transport exports signed packaged versions and imports them into stores", async () => {
	const productId = `transport-${crypto.randomUUID()}`;
	await call("/packaging/products", "POST", { id: productId, name: "transport", marketplaceRid: store });
	const version = await call(`/packaging/products/${productId}/versions`, "POST", { resources: [{ rid: "dataset-source", kind: "dataset", name: "source", schema: [{ name: "id", type: "STRING" }] }], roots: ["dataset-source"] });
	const key = await call("/block-set-transport/signing-key");
	expect(key.publicKey).toContain("BEGIN PUBLIC KEY");
	expect(await call("/block-set-transport/signing-key")).toEqual(key);
	expect((await call(`/block-set-transport/${store}/permission`, "POST")).allowed).toBe(true);
	expect((await call(`/block-set-transport/${store}/permission/export`, "POST")).allowed).toBe(true);
	const before = await call("/block-set-transport/permissions/user-upload-quota");
	const single = await call(`/block-set-transport/${store}/version/${version.versionId}`, "POST", {});
	const parsed = JSON.parse(new TextDecoder().decode(single));
	expect(parsed.publicKey).toBe(key.publicKey);
	const tampered = { ...parsed, products: [{ ...parsed.products[0], name: "tampered" }] };
	const uploadUrl = new URL(`http://localhost/marketplace/api/block-set-transport/${store}/upload`);
	const rejected = await marketplace.handle({ req: new Request(uploadUrl, { method: "POST", body: JSON.stringify(tampered) }), url: uploadUrl, path: uploadUrl.pathname, method: "POST", body: async () => tampered });
	expect(rejected?.status).toBe(400);
	expect(await call("/block-set-transport/permissions/user-upload-quota")).toEqual(before);
	expect(parsed.products[0].versions[0].manifest.blocks[0].resourceRid).toBe("dataset-source");
	const bulk = await call(`/block-set-transport/${store}/bulk`, "POST", { blockSetVersions: [version.versionId] });
	expect(JSON.parse(new TextDecoder().decode(bulk)).products[0].id).toBe(productId);
	const target = "ri.marketplace.main.marketplace.aipnow-reference-resources";
	expect((await call(`/block-set-transport/${target}/upload`, "POST", single)).imported).toContain(productId);
	expect((await call(`/block-set-transport/${target}/upload/bulk`, "POST", bulk)).imported).toContain(productId);
	expect((await call(`/block-set-transport/${target}/upload/asCode/ri.compass.main.folder.proj-demo`, "POST", single)).parentRid).toBe("ri.compass.main.folder.proj-demo");
	expect((await kvGet<{ products: string[] }>("marketplace-transport-as-code", "ri.compass.main.folder.proj-demo"))?.products).toContain(productId);
	expect((await call("/block-set-transport/permissions/user-upload-quota")).used).toBe(before.used + 3);
	const persisted = await kvGet<{ id: string; marketplaceRid: string }[]>("marketplace-packaging", "products");
	expect(persisted?.some((item) => item.id === productId && item.marketplaceRid === target)).toBe(true);
	await userContext.run({ ...fallbackUser, isAdmin: false, id: "unprivileged" }, async () => {
		expect((await call(`/block-set-transport/${store}/permission`, "POST")).allowed).toBe(false);
		expect((await call(`/block-set-transport/${store}/permission/export`, "POST")).allowed).toBe(true);
		expect((await call("/block-set-transport/permissions/user-upload-quota")).isUploadFromMarketplaceEnabled).toBe(false);
	});
});
