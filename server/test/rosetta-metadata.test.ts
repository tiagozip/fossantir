import { expect, test } from "bun:test";
import { changeRosetta } from "../lib/rosetta-store";
import documentation from "../services/documentation";
import rosetta from "../services/rosetta";
import { call } from "./conjure-call";

test("metadata, links, navigation and paginated search derive from published documentation", async () => {
	await changeRosetta((state) => { state.products = {}; state.general = []; });
	const productId = `catalog-${crypto.randomUUID()}`;
	const serviceId = `catalog-service-${crypto.randomUUID()}`;
	await call(documentation, "POST", "/documentation/api/publish", {
		products: [{ productId, title: "Catalog", description: "Dataset API", pages: [
			{ reference: "intro", title: "Catalog introduction", content: "Read dataset files", section: "Guides" },
			{ reference: "files", title: "Catalog files", content: "Upload and download", section: "Guides" },
		], errors: [{ errorName: "Catalog:Missing", description: "Missing dataset" }], services: [{ serviceId, title: "Catalog API", definition: { version: 1 } }] }],
		general: [{ reference: "license", title: "License", content: "Local license terms", section: "legal" }],
	});
	const get = async (path: string) => {
		const response = await call(rosetta, "GET", `/documentation/api${path}`);
		expect(response.status).toBe(200);
		return response.json();
	};
	expect(await get("/metadata/product-ids")).toEqual([productId]);
	expect(await get("/metadata/service-ids")).toEqual([serviceId]);
	expect((await get("/metadata/details"))[0]).toEqual({ productId, title: "Catalog", description: "Dataset API", pageCount: 2, serviceIds: [serviceId] });
	expect((await get(`/metadata/details/${productId}`)).title).toBe("Catalog");
	expect((await get("/metadata/errors"))[0]).toMatchObject({ productId, errorName: "Catalog:Missing" });
	expect((await get(`/metadata/errors/${productId}`))[0].description).toBe("Missing dataset");
	expect((await get("/metadata/service-details"))[0]).toMatchObject({ productId, serviceId, title: "Catalog API" });
	expect((await get(`/metadata/service-details/${serviceId}`)).definition).toEqual({ version: 1 });
	expect((await get("/metadata/homepage-config")).sections[0].entries[0]).toMatchObject({ productId, title: "Catalog" });
	expect((await get("/metadata/table-of-contents/api")).sections[0].entries[0].title).toBe("Catalog API");
	expect((await get("/metadata/table-of-contents/legal")).sections[0].entries[0].link).toContain("general/license");
	expect((await get(`/metadata/table-of-contents/product/${productId}`)).sections[0].entries.map((e: { title: string }) => e.title)).toEqual(["Catalog introduction", "Catalog files"]);
	const links = await (await call(rosetta, "POST", "/documentation/api/metadata/rosetta-links", { requests: [{ productId, reference: "intro" }, { productId, reference: "license" }, { productId, reference: "missing" }] })).json();
	expect(links.responses).toHaveLength(2);
	expect(links.responses[0].resolvedLink).toContain(`${productId}/intro`);
	expect(links.responses[1].resolvedLink).toContain("general/license");
	const search = async (input: unknown) => (await call(rosetta, "POST", "/documentation/api/metadata/search", input)).json();
	const first = await search({ query: "catalog", pageSize: 1 });
	expect(first.values).toHaveLength(1);
	expect(first.nextPageToken).toBe("1");
	const second = await search({ query: "catalog", pageSize: 1, pageToken: first.nextPageToken });
	expect(second.values[0].reference).not.toBe(first.values[0].reference);
	expect(second.nextPageToken).toBeNull();
	expect((await search({ query: "download" })).values[0].reference).toBe("files");
	expect((await search({ query: "download", productIds: ["other"] })).values).toEqual([]);
	expect((await search({ query: "nonexistent" })).values).toEqual([]);
	await call(documentation, "DELETE", `/documentation/api/documentation/custom/${productId}`);
	expect(await get("/metadata/product-ids")).toEqual([]);
	expect((await search({ query: "catalog" })).values).toEqual([]);
	expect((await call(rosetta, "GET", `/documentation/api/metadata/details/${productId}`)).status).toBe(404);
});
