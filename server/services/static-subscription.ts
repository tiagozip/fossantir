import { kvGet, kvSet } from "../db";
import { type Ctx, json, type Service } from "../router";

type Subscription = Record<string, unknown> & { feedId: string; namespaceRid: string };
const prefix = "/ai-fde/api";
const invalid = () => json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
const missing = () => json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound" }, 404);

const handle = async ({ path, method, url, body }: Ctx) => {
	const rest = path.slice(prefix.length);
	if (!/^\/static-subscriptions?(?:\/[^/]+)?$/.test(rest)) return undefined;
	const input = method === "GET" ? {} : await body();
	const namespaceRid = url.searchParams.get("namespaceRid") ?? input?.namespaceRid;
	if (typeof namespaceRid !== "string" || !namespaceRid) return invalid();
	const subscriptions = (await kvGet<Subscription[]>("static-subscription", namespaceRid)) ?? [];
	const save = () => kvSet("static-subscription", namespaceRid, subscriptions);
	if (method === "PUT" && rest === "/static-subscription/create") {
		const subscription = { ...input, namespaceRid, feedId: crypto.randomUUID() };
		subscriptions.push(subscription);
		await save();
		return json(subscription);
	}
	if (method === "PUT" && rest === "/static-subscription/edit") {
		const i = subscriptions.findIndex(({ feedId }) => feedId === input.feedId);
		if (i < 0) return missing();
		subscriptions[i] = { ...subscriptions[i], ...input, namespaceRid, feedId: subscriptions[i].feedId };
		await save();
		return json(subscriptions[i]);
	}
	if (method === "PUT" && rest === "/static-subscriptions/loadMany") {
		const ids = Array.isArray(input) ? input : input?.feedIds;
		if (!Array.isArray(ids)) return invalid();
		return json(Object.fromEntries(subscriptions.filter(({ feedId }) => ids.includes(feedId)).map((value) => [value.feedId, value])));
	}
	if (method === "GET" && rest === "/static-subscriptions") {
		const offset = Number(url.searchParams.get("pagingToken") ?? 0);
		if (!Number.isSafeInteger(offset) || offset < 0) return invalid();
		return json({ subscriptions: subscriptions.slice(offset, offset + 100), nextPageToken: offset + 100 < subscriptions.length ? String(offset + 100) : null });
	}
	if (method === "GET" && rest.startsWith("/static-subscriptions/")) {
		const id = decodeURIComponent(rest.split("/").at(-1) ?? "");
		const subscription = subscriptions.find(({ feedId }) => feedId === id);
		return subscription ? json(subscription) : missing();
	}
	return undefined;
};

export default { name: "static-subscription", prefix: `${prefix}/static-subscription`, handle } satisfies Service;
export const subscriptionsService = { name: "static-subscriptions", prefix: `${prefix}/static-subscriptions`, handle } satisfies Service;
