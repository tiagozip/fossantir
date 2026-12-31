import { expect, test } from "bun:test";
import marketplace from "../services/marketplace";
import { marketplaceCall } from "./marketplace-api-call";

const call = marketplaceCall(marketplace);

test("bulk export selects only requested versions from the requested store", async () => {
	const store = "ri.marketplace.main.marketplace.demo";
	const ids = [crypto.randomUUID(), crypto.randomUUID()];
	const versions = [];
	for (const id of ids) {
		await call("/packaging/products", "POST", { id, name: id, marketplaceRid: store });
		versions.push(await call(`/packaging/products/${id}/versions`, "POST", { resources: [{ rid: `dataset-${id}`, kind: "dataset" }], roots: [`dataset-${id}`] }));
	}
	const archive = JSON.parse(new TextDecoder().decode(await call(`/block-set-transport/${store}/bulk`, "POST", { blockSetVersions: [versions[1].versionId] })));
	expect(archive.products.map((product: { id: string }) => product.id)).toEqual([ids[1]]);
	expect(archive.products[0].versions[0].versionId).toBe(versions[1].versionId);
	const url = new URL(`http://localhost/marketplace/api/block-set-transport/${store}/bulk`);
	const response = await marketplace.handle({ url, path: url.pathname, method: "POST", req: new Request(url, { method: "POST" }), body: async () => ({ blockSetVersions: ["missing"] }) });
	expect(response?.status).toBe(404);
});
