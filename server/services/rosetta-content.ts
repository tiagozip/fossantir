import { conjureErrorResponse } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { changeRosetta, readRosetta, type RosettaPage, type RosettaProduct } from "../lib/rosetta-store";
import { json, type Service } from "../router";

const prefix = "/documentation/api";
const pagesValid = (value: unknown): value is RosettaPage[] => Array.isArray(value) && value.every((page) => page && typeof page.reference === "string" && page.reference.length > 0 && typeof page.title === "string" && typeof page.content === "string") && new Set(value.map((page) => page.reference)).size === value.length;

export default {
	name: "rosetta-content",
	prefix,
	async handle({ path, method, body }) {
		const rest = path.slice(prefix.length);
		if (rest === "/publish" && method === "POST") {
			if (!currentUser().isAdmin) return conjureErrorResponse("PERMISSION_DENIED");
			const input = await body();
			const products = input?.products;
			if (!Array.isArray(products) || !products.every((p) => p && typeof p.productId === "string" && p.productId.length > 0 && typeof p.title === "string" && pagesValid(p.pages) && Array.isArray(p.errors ?? []) && Array.isArray(p.services ?? []) && (p.services ?? []).every((s: RosettaProduct["services"][number]) => s && typeof s.serviceId === "string" && typeof s.title === "string" && s.definition && typeof s.definition === "object")) || !pagesValid(input.general ?? [])) return conjureErrorResponse("INVALID_ARGUMENT");
			await changeRosetta((state) => {
				for (const product of products) {
					const { productId, title, description, pages, errors = [], services = [] } = product;
					state.products = { ...state.products, [productId]: { productId, title, description, pages, errors, services } };
				}
				if (input.general) state.general = input.general;
			});
			return new Response(null, { status: 204 });
		}
		const custom = rest.match(/^\/documentation\/custom\/([^/]+)$/);
		if (custom && method === "DELETE") {
			if (!currentUser().isAdmin) return conjureErrorResponse("PERMISSION_DENIED");
			await changeRosetta((state) => { delete state.products[decodeURIComponent(custom[1])]; });
			return new Response(null, { status: 204 });
		}
		if (method !== "GET") return undefined;
		const product = rest.match(/^\/documentation\/product\/([^/]+)\/([^/]+)$/);
		const general = rest.match(/^\/documentation\/general\/([^/]+)$/);
		const service = rest.match(/^\/conjure\/service\/([^/]+)$/);
		if (!product && !general && !service) return undefined;
		const state = await readRosetta();
		if (service) {
			const found = Object.values(state.products).flatMap((p) => p.services).find((s) => s.serviceId === decodeURIComponent(service[1]));
			return found ? json(found.definition) : conjureErrorResponse("NOT_FOUND");
		}
		const productId = product ? decodeURIComponent(product[1]) : undefined;
		const pages = productId === undefined ? state.general : Object.hasOwn(state.products, productId) ? state.products[productId].pages : undefined;
		const reference = decodeURIComponent(product?.[2] ?? general?.[1] ?? "");
		const page = pages?.find((p) => p.reference === reference);
		return page ? json({ ...page, contentAsHtml: page.content }) : conjureErrorResponse("NOT_FOUND");
	},
} satisfies Service;
