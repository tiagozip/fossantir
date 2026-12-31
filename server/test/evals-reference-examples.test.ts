import { expect, test } from "bun:test";
import { marketplaceResolvers, remoteMarketplaceStore } from "../services/marketplace-data";

test("the evals splash page finds installable reference examples tagged evals", () => {
	const store = marketplaceResolvers.remoteMarketplace({
		remoteId: "marketplace-aipnow-product-referenceresources-bundle",
	}) as { rid: string };
	expect(store.rid).toBe(remoteMarketplaceStore.rid);
	const page = marketplaceResolvers.searchMarketplaceProducts({
		filter: {
			type: "AND",
			clauses: [
				{ marketplaceRids: [store.rid], tags: [{ category: "SPLASH_PAGE", tag: "evals" }] },
				{ productStatus: "INSTALLABLE" },
			],
		},
		pageSize: 500,
		sort: { direction: "ASCENDING", field: "NAME" },
	}) as { values: { id: string; status: string }[] };
	expect(page.values.map((product) => product.id)).toEqual(["incident-response-starter", "supply-chain-starter"]);
	expect(page.values.every((product) => product.status === "INSTALLABLE")).toBe(true);
});
