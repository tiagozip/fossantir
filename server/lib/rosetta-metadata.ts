import { conjureErrorResponse } from "./conjure";
import { pageLink, readRosetta, type RosettaPage, type RosettaProduct } from "./rosetta-store";
import { type Ctx, json } from "../router";

const notFound = (errorName: string, parameters: Record<string, unknown>) =>
	conjureErrorResponse("NOT_FOUND", errorName, parameters);
const details = (p: RosettaProduct) => ({
	productId: p.productId,
	title: p.title,
	description: p.description ?? "",
	pageCount: p.pages.length,
	serviceIds: p.services.map((s) => s.serviceId),
});
const entries = (productId: string | undefined, pages: RosettaPage[]) => {
	const bySection = new Map<string, RosettaPage[]>();
	for (const page of pages) bySection.set(page.section ?? "", [...(bySection.get(page.section ?? "") ?? []), page]);
	return [...bySection].map(([title, list]) => ({
		title,
		entries: list.map((page) => ({ title: page.title, link: pageLink(productId, page.reference), children: [] })),
	}));
};
const textOf = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

export const handleRosettaMetadata = async (rest: string, method: string, body: Ctx["body"]) => {
	if (!rest.startsWith("/metadata/")) return undefined;
	if (method === "GET") {
		const state = await readRosetta();
		const products = Object.values(state.products).sort((a, b) => a.productId.localeCompare(b.productId));
		const services = products.flatMap((p) => p.services.map((s) => ({ productId: p.productId, ...s })));
		if (rest === "/metadata/product-ids") return json(products.map((p) => p.productId));
		if (rest === "/metadata/details") return json(products.map(details));
		if (rest === "/metadata/errors") return json(products.flatMap((p) => p.errors.map((e) => ({ productId: p.productId, ...e }))));
		if (rest === "/metadata/service-ids") return json(services.map((s) => s.serviceId));
		if (rest === "/metadata/service-details") return json(services.map((s) => ({ serviceId: s.serviceId, productId: s.productId, title: s.title, definition: s.definition })));
		if (rest === "/metadata/homepage-config") return json({ sections: [{ title: "Products", entries: products.map((p) => ({ productId: p.productId, title: p.title, description: p.description ?? "", link: p.pages[0] ? pageLink(p.productId, p.pages[0].reference) : "" })) }] });
		if (rest === "/metadata/table-of-contents/api") return json({ sections: [{ title: "API", entries: services.map((s) => ({ title: s.title, link: `/workspace/documentation/api/${encodeURIComponent(s.serviceId)}`, children: [] })) }] });
		if (rest === "/metadata/table-of-contents/legal") return json({ sections: entries(undefined, state.general.filter((p) => p.section === "legal")) });
		const id = decodeURIComponent(rest.split("/").pop() ?? "");
		const product = Object.hasOwn(state.products, id) ? state.products[id] : undefined;
		if (rest.startsWith("/metadata/table-of-contents/product/")) return json({ sections: entries(id, product?.pages ?? []) });
		if (rest.startsWith("/metadata/details/")) return product ? json(details(product)) : notFound("RosettaMetadataService:ProductNotFound", { productId: id });
		if (rest.startsWith("/metadata/errors/")) return product ? json(product.errors) : notFound("RosettaMetadataService:ProductNotFound", { productId: id });
		if (rest.startsWith("/metadata/service-details/")) {
			const service = services.find((s) => s.serviceId === id);
			return service ? json({ serviceId: service.serviceId, productId: service.productId, title: service.title, definition: service.definition }) : notFound("RosettaMetadataService:ServiceNotFound", { serviceId: id });
		}
		return undefined;
	}
	if (method !== "POST") return undefined;
	if (rest === "/metadata/rosetta-links") {
		const state = await readRosetta();
		const requests: ({ productId?: string; reference?: string } | null)[] = (await body())?.requests ?? [];
		if (!Array.isArray(requests)) return conjureErrorResponse("INVALID_ARGUMENT");
		const responses = requests.flatMap((request) => {
			const { productId, reference } = request ?? {};
			if (typeof reference !== "string" || !reference || (productId !== undefined && typeof productId !== "string")) return [];
			const pages = productId && Object.hasOwn(state.products, productId) ? state.products[productId].pages : undefined;
			const found = pages?.some((p) => p.reference === reference) ? productId : state.general.some((p) => p.reference === reference) ? undefined : null;
			if (found === null) return [];
			return [{ productId, reference, resolvedLink: pageLink(found, reference) }];
		});
		return json({ responses });
	}
	if (rest === "/metadata/search") {
		const input = (await body()) ?? {};
		const query = String(input.query ?? input.searchTerm ?? "").trim().toLowerCase();
		const state = await readRosetta();
		const wanted: string[] = Array.isArray(input.productIds) ? input.productIds : [];
		const pool = [
			...Object.values(state.products).filter((p) => !wanted.length || wanted.includes(p.productId)).flatMap((p) => p.pages.map((page) => ({ productId: p.productId, page }))),
			...(wanted.length ? [] : state.general.map((page) => ({ productId: undefined as string | undefined, page }))),
		];
		const hits = query
			? pool.map(({ productId, page }) => {
					const text = textOf(page.content);
					const inTitle = page.title.toLowerCase().includes(query);
					const at = text.toLowerCase().indexOf(query);
					return { productId, page, score: (inTitle ? 2 : 0) + (at >= 0 ? 1 : 0), at, text };
				}).filter((hit) => hit.score > 0).sort((a, b) => b.score - a.score || a.page.title.localeCompare(b.page.title))
			: [];
		const size = Math.max(1, Math.min(100, Math.trunc(Number(input.pageSize ?? input.limit)) || 20));
		const token = Number(input.pageToken);
		const offset = Number.isSafeInteger(token) && token > 0 ? token : 0;
		return json({
			values: hits.slice(offset, offset + size).map((hit) => ({ productId: hit.productId, reference: hit.page.reference, title: hit.page.title, link: pageLink(hit.productId, hit.page.reference), snippet: hit.at >= 0 ? hit.text.slice(Math.max(0, hit.at - 40), hit.at + 120) : hit.text.slice(0, 120) })),
			nextPageToken: offset + size < hits.length ? String(offset + size) : null,
		});
	}
	return undefined;
};
