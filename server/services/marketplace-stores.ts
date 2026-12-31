import { kvGet, kvSet, pg, transaction } from "../db";
import { authorize, claimOf, READ, WRITE } from "../lib/access";
import { permissionDenied } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { type Ctx, json } from "../router";
import { marketplaceStore, remoteMarketplaceStore } from "./marketplace-data";

type Marketplace = {
	marketplaceRid: string;
	name: string;
	parentRid?: string;
	createdBy?: string;
	markings: string[];
	definition: Record<string, unknown>;
};
type MetadataHistory = { versions: Record<string, unknown>[] };
type ManagedStores = Record<string, { rid: string; storeName: string }>;
const namespace = "marketplace-stores";
const seeds: Marketplace[] = [marketplaceStore, remoteMarketplaceStore].map((store) => ({
	marketplaceRid: store.rid,
	name: store.metadata.name,
	markings: [],
	definition: store === marketplaceStore ? { type: "local", local: {} } : { type: "remote", remote: { remoteId: remoteMarketplaceStore.remoteId } },
}));
const missing = () => json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound", parameters: {}, errorInstanceId: crypto.randomUUID() }, { status: 404 });
const invalid = () => json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument", parameters: {}, errorInstanceId: crypto.randomUUID() }, { status: 400 });
export const getMarketplaces = async () => (await kvGet<Marketplace[]>(namespace, "marketplaces")) ?? seeds;
const readable = async ({ parentRid }: Marketplace) => !parentRid || (await authorize(parentRid, READ)).allowed;
export const editable = async ({ marketplaceRid, parentRid, createdBy }: Marketplace) => {
	if (parentRid) return (await authorize(parentRid, WRITE)).allowed;
	const user = currentUser();
	return user.isAdmin || (createdBy ?? claimOf(marketplaceRid)?.createdBy) === user.id;
};
const findMarketplace = async (rid: string) => {
	const store = (await getMarketplaces()).find((entry) => entry.marketplaceRid === rid);
	return store && (await readable(store)) ? store : undefined;
};
const view = ({ createdBy, ...store }: Marketplace) => store;
const managedStores = async (): Promise<ManagedStores> => {
	const configured = await kvGet<ManagedStores>(namespace, "managed");
	if (configured) return configured;
	const defaults = Object.fromEntries(["FOUNDRY_RULES_STORE", "FOUNDRY_RULES_STORE_V2"].map((id) => [id, { rid: remoteMarketplaceStore.rid, storeName: id === "FOUNDRY_RULES_STORE" ? "Foundry Rules Store" : "Foundry Rules Store V2" }]));
	await pg`insert into kv (namespace, key, value) values (${namespace}, 'managed', ${defaults}) on conflict do nothing`;
	return (await kvGet<ManagedStores>(namespace, "managed")) ?? defaults;
};

export const handleMarketplaceStores = async (rest: string, { method, body, url }: Pick<Ctx, "method" | "body" | "url">) => {
	if (!rest.startsWith("/marketplaces")) return undefined;
	if (rest === "/marketplaces" && method === "POST") {
		const input = await body();
		if (typeof input?.name !== "string" || !input.name.trim() || !input.definition?.type) return invalid();
		return transaction(async () => {
			await pg`select pg_advisory_xact_lock(hashtext(${namespace}))`;
			const stores = await getMarketplaces();
			const created: Marketplace = { marketplaceRid: `ri.marketplace.main.marketplace.${crypto.randomUUID()}`, name: input.name.trim(), parentRid: input.parentRid, createdBy: currentUser().id, markings: input.markings ?? [], definition: input.definition };
			await kvSet(namespace, "marketplaces", [...stores, created]);
			await kvSet(namespace, `metadata:${created.marketplaceRid}`, { versions: [{ categories: [] }] });
			return json({ marketplaceRid: created.marketplaceRid });
		});
	}
	if (rest === "/marketplaces/bulk" && method === "GET") {
		const raw = url.searchParams.get("marketplaceBulkRequest");
		let input: unknown;
		try { input = raw ? JSON.parse(raw) : {}; } catch { return invalid(); }
		const requested = Array.isArray(input) ? input : (input as { marketplaceRids?: string[] } | null)?.marketplaceRids ?? [];
		if (!Array.isArray(requested)) return invalid();
		const stores = await Promise.all([...new Set(requested)].map(findMarketplace));
		return json(Object.fromEntries(stores.flatMap((store) => (store ? [[store.marketplaceRid, view(store)]] : []))));
	}
	if (rest === "/marketplaces/managedStores") {
		if (method === "GET") return json({ managedStores: await managedStores() });
		if (method !== "PUT") return undefined;
		const input = await body();
		const id = input?.managedMarketplaceId;
		if (typeof id !== "string") return invalid();
		const stores = await managedStores();
		const store = stores[id];
		return store ? json(store) : missing();
	}
	const managed = rest.match(/^\/marketplaces\/managedStores\/([^/]+)$/);
	if (managed && method === "GET") {
		const store = (await managedStores())[decodeURIComponent(managed[1])];
		return store ? json(store) : missing();
	}
	const settings = rest.match(/^\/marketplaces\/managedStoresSettings\/([^/]+)$/);
	if (settings) {
		const key = `settings:${decodeURIComponent(settings[1])}`;
		if (method === "GET") return json((await kvGet(namespace, key)) ?? {});
		if (method !== "POST") return undefined;
		if (!currentUser().isAdmin) return permissionDenied();
		const input = await body();
		if (!input || typeof input !== "object" || Array.isArray(input)) return invalid();
		await kvSet(namespace, key, input);
		return new Response(null, { status: 204 });
	}
	const metadata = rest.match(/^\/marketplaces\/([^/]+)\/metadata(?:\/([^/]+))?$/);
	if (metadata) {
		const rid = decodeURIComponent(metadata[1]);
		const store = await findMarketplace(rid);
		if (!store) return missing();
		const key = `metadata:${rid}`;
		if (method === "PUT" && !metadata[2]) {
			if (!(await editable(store))) return permissionDenied();
			const input = await body();
			if (!input || typeof input !== "object" || Array.isArray(input)) return invalid();
			return transaction(async () => {
				await pg`select pg_advisory_xact_lock(hashtext(${key}))`;
				const history = (await kvGet<MetadataHistory>(namespace, key)) ?? { versions: [{ categories: [] }] };
				history.versions.push(input);
				await kvSet(namespace, key, history);
				return json({ version: String(history.versions.length) });
			});
		}
		if (method !== "GET") return undefined;
		const history = (await kvGet<MetadataHistory>(namespace, key)) ?? { versions: [{ categories: [] }] };
		const version = metadata[2] ? Number(decodeURIComponent(metadata[2])) : history.versions.length;
		const value = history.versions[version - 1];
		return value ? json(value) : missing();
	}
	const byId = rest.match(/^\/marketplaces\/([^/]+)$/);
	if (byId && method === "GET") {
		const store = await findMarketplace(decodeURIComponent(byId[1]));
		return store ? json(view(store)) : missing();
	}
	return undefined;
};
