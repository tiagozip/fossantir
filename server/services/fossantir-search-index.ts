import { visibilityFor } from "../lib/access";
import { resources } from "../lib/store";
import { json, type Service } from "../router";

const tokenize = (value: string) =>
	value
		.normalize("NFKC")
		.toLowerCase()
		.match(/[\p{L}\p{N}]+/gu) ?? [];

const documents = resources.map((resource) => ({
	resource: { ...resource },
	terms: tokenize(resource.name),
}));
const index = new Map<string, Map<number, number>>();

for (const [id, document] of documents.entries()) {
	for (const term of document.terms) {
		const postings = index.get(term) ?? new Map<number, number>();
		postings.set(id, (postings.get(id) ?? 0) + 1);
		index.set(term, postings);
	}
}

const service: Service = {
	name: "fossantir-search-index",
	prefix: "/fossantir/api/search-index",
	async handle(ctx) {
		const path = ctx.path.slice(service.prefix.length).replace(/\/$/, "");
		if (ctx.method === "GET" && path === "/stats") {
			return json({
				documentCount: documents.length,
				termCount: index.size,
				tokenCount: documents.reduce((sum, doc) => sum + doc.terms.length, 0),
			});
		}
		if (ctx.method !== "POST" || path !== "/query") return undefined;

		const body = await ctx.body();
		if (typeof body?.query !== "string" || body.query.length > 4096) {
			return json(
				{ error: "query must be a string of at most 4096 characters" },
				{ status: 400 },
			);
		}
		const limit = body.limit ?? 20;
		if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
			return json(
				{ error: "limit must be an integer between 1 and 100" },
				{ status: 400 },
			);
		}
		const terms = [...new Set(tokenize(body.query))];
		const scores = new Map<number, number>();
		for (const term of terms) {
			const postings = index.get(term);
			if (!postings) continue;
			const weight = Math.log(1 + documents.length / postings.size);
			for (const [id, frequency] of postings) {
				const score = (frequency / documents[id].terms.length) * weight;
				scores.set(id, (scores.get(id) ?? 0) + score);
			}
		}
		const visible = await visibilityFor();
		const matches = [...scores]
			.filter(([id]) => visible(documents[id].resource.rid))
			.map(([id, score]) => ({
				...documents[id].resource,
				score,
			}));
		matches.sort(
			(a, b) =>
				b.score - a.score ||
				a.name.localeCompare(b.name) ||
				a.rid.localeCompare(b.rid),
		);
		return json({
			query: body.query,
			total: matches.length,
			matches: matches.slice(0, limit),
		});
	},
};

export default service;
