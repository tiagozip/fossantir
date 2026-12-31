import { kvGet, kvSet } from "../db";
import { readabilityFor } from "../lib/access";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";
import { filterCompassResources } from "./monocle-search";

const asRecord = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const prefix = "/ai-fde/api/unified-search";
const searcherId = "artifact";
const versionNonce = "local-compass-v1";
const namespace = "unified-search-feeds";
const feedKey = (id: string) => `${currentUser().id}:${id}`;
type Query = { text: string; filter?: unknown };
type Feed = { feedId: string; name: string; query: Query };

const normalizeQuery = (value: unknown): Query | undefined => {
	if (typeof value === "string" && value.length <= 4096) return { text: value.trim() };
	const query = asRecord(value);
	if (query.type === "matchAll") return { text: "" };
	const text = query.queryString ?? query.text ?? asRecord(query.textQuery).text ?? "";
	if (typeof text !== "string" || text.length > 4096 || (query.type != null && query.type !== "queryString")) return undefined;
	if (value == null || typeof value !== "object" || Array.isArray(value)) return undefined;
	return { text: text.trim(), filter: query.filter };
};

const search = async (query: Query, input: Record<string, unknown>) => {
	const visible = await readabilityFor();
	const { found } = await filterCompassResources({ text: query.text, filter: query.filter }, true);
	const matches = found.filter((item) => visible(item.rid)).sort((a, b) => a.name.localeCompare(b.name) || a.rid.localeCompare(b.rid));
	const offset = Number(input.pageToken ?? 0);
	const limit = Number(input.pageSize ?? input.limit ?? 50);
	if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 500) return invalidArgument();
	const results = matches.slice(offset, offset + limit).map(({ rid, name, description, type }) => ({ rid, name, description, type }));
	return json({ results, totalCount: matches.length, nextPageToken: offset + results.length < matches.length ? String(offset + results.length) : null });
};

export default {
	name: "unified-search",
	prefix,
	async handle(ctx) {
		const action = ctx.path.slice(prefix.length);
		if (ctx.method !== (action === "/create-feeds" ? "POST" : "PUT") || !["/capabilities-ruleset", "/inspect-query", "/search-v2", "/custom-search-v2", "/create-feeds"].includes(action)) return undefined;
		const raw = asRecord(await ctx.body());
		if (action === "/capabilities-ruleset") {
			const visible = await readabilityFor();
			const { found } = await filterCompassResources({}, true);
			const enabled = found.some((resource) => visible(resource.rid));
			return json({ versionNonce, searchers: enabled ? { [searcherId]: { displayName: "Compass", rootQuerySupport: { matchAll: true, queryString: ["keyword"], subQuery: [] } } } : {}, queryRules: { keyword: { type: "queryStringRule", queryStringRule: { syntax: "PLAIN_TEXT" } } }, fieldRules: {}, predicateRules: {}, validationRules: {}, fieldLocalizations: {} });
		}
		if (raw.searcherId != null && raw.searcherId !== searcherId) return invalidArgument();
		if (action === "/inspect-query") {
			const query = asRecord(raw.query);
			const placeholder = query.type === "placeholder" ? query.placeholder : undefined;
			const valid = placeholder === "MATCH_ALL" || placeholder === "QUERY_STRING" || normalizeQuery(raw.query) !== undefined;
			const keyword = placeholder === "QUERY_STRING" || query.type === "queryString" || !!normalizeQuery(raw.query)?.text;
			return json({ versionNonce, status: valid ? "VALID" : "INVALID", inspectedQuery: { childRules: {}, matchedRules: valid && keyword ? ["keyword"] : [] } });
		}
		if (action === "/custom-search-v2" && typeof raw.feedId === "string") {
			const feed = await kvGet<Feed>(namespace, feedKey(raw.feedId));
			return feed ? search(feed.query, raw) : resourceNotFound("UnifiedSearch:FeedNotFound", { feedId: raw.feedId });
		}
		const query = normalizeQuery(raw.query ?? raw.searchText);
		if (!query) return invalidArgument();
		if (action !== "/create-feeds") return search(query, raw);
		if (typeof raw.name !== "string" || !raw.name.trim() || raw.name.length > 200) return invalidArgument();
		const feedId = crypto.randomUUID();
		const feed: Feed = { feedId, name: raw.name.trim(), query };
		await kvSet(namespace, feedKey(feedId), feed);
		return json({ feedId });
	},
} satisfies Service;
