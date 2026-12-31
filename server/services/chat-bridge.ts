import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

type Body = Record<string, unknown>;
type Entry = Body & { id: string };

const invalid = (message: string) =>
	json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument", parameters: { message } }, { status: 400 });
const record = (value: unknown): value is Body =>
	value !== null && typeof value === "object" && !Array.isArray(value);
const values = (request: unknown, kind: string): unknown[] => {
	if (Array.isArray(request)) return request;
	if (!record(request)) return [];
	const incoming = request[kind] ?? request.values ?? request.accounts;
	return Array.isArray(incoming) ? incoming : [];
};
const identifier = (entry: Body) => entry.id ?? entry.rid ?? entry.gatewayId ?? entry.bridgeAccountId;

const handler = (prefix: string): Service["handle"] => async ({ path, method, body, url }) => {
	const action = path.slice(prefix.length);
	const account = action.includes("bridge-accounts");
	const kind = account ? "bridgeAccounts" : "gateways";
	const known = ["/admin/bridge-accounts", "/admin/bridge-accounts-v2", "/admin/create-or-update-bridge-accounts", "/admin/gateways", "/admin/gateways-v2", "/admin/list-gateways", "/admin/create-gateways"];
	if (!known.includes(action)) return undefined;
	if (!currentUser().isAdmin)
		return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, { status: 403 });
	const raw = method === "GET" ? {} : await body();
	const request = record(raw) ? raw : {};
	const namespace = String(request.namespace ?? url.searchParams.get("namespace") ?? "default");
	const key = `${namespace}:${kind}`;
	const legacy = action === "/admin/bridge-accounts" || action === "/admin/gateways";
	const listing = (method === "GET" && legacy) || (method === "PUT" && ["/admin/bridge-accounts-v2", "/admin/gateways-v2", "/admin/list-gateways"].includes(action));
	const read = async () => (await kvGet<Entry[]>("chat-bridge", key)) ?? [];
	const mutate = async (change: (entries: Entry[]) => Entry[]) => {
		await migrate();
		return transaction(async () => {
			await pg`select pg_advisory_xact_lock(hashtextextended(${`chat-bridge:${key}`}, 0))`;
			const next = change(await read());
			await kvSet("chat-bridge", key, next);
			return next;
		});
	};
	if (listing) {
		const stored = await read();
		const selected = stored.filter((entry) => !request.ids || (Array.isArray(request.ids) && request.ids.includes(entry.id)));
		if (method === "GET") return json({ [kind]: selected, ...(account ? { accounts: selected } : {}) });
		const offset = Math.max(0, Math.trunc(Number(request.pageToken) || 0));
		const size = Math.min(500, Math.max(1, Math.trunc(Number(request.pageSize) || 50)));
		const page = selected.slice(offset, offset + size);
		return json({ [kind]: page, values: page, data: page, items: page, results: page, nextPageToken: offset + size < selected.length ? String(offset + size) : null });
	}
	if (method === "DELETE" && legacy) {
		const ids = request.ids ?? request.gatewayIds ?? request.bridgeAccountIds ?? values(raw, kind).map((entry) => record(entry) ? identifier(entry) : entry);
		if (!Array.isArray(ids) || !ids.length) return invalid("ids must be a nonempty array");
		await mutate((stored) => stored.filter((entry) => !ids.includes(entry.id)));
		return json({});
	}
	if (method !== "PUT" || action === "/admin/bridge-accounts") return undefined;
	const incoming = values(raw, kind);
	if (!incoming.length || incoming.some((entry) => !record(entry) || typeof identifier(entry) !== "string" || !identifier(entry)))
		return invalid(`${kind} must contain entries with string ids`);
	const updated = await mutate((stored) => {
		const merged = new Map(stored.map((entry) => [entry.id, entry]));
		for (const rawEntry of incoming) {
			const entry = rawEntry as Body;
			const id = String(identifier(entry));
			merged.set(id, { ...merged.get(id), ...entry, id });
		}
		return [...merged.values()];
	});
	return json({ [kind]: updated, ...(account ? { accounts: updated } : {}) });
};

export const aiFdeBridgeAdmin: Service = {
	name: "ai-fde-bridge-admin",
	prefix: "/ai-fde/api/admin",
	handle: handler("/ai-fde/api"),
};

export default {
	name: "chat-bridge",
	prefix: "/chat-bridge/api",
	handle: handler("/chat-bridge/api"),
} satisfies Service;
