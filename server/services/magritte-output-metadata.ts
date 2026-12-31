import { pg } from "../db";
import { permissionDenied } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { magritteSourceOf } from "./magritte-coordinator";
import { json, type Service } from "../router";

const prefix = "/magritte-coordinator/api/output-metadata";
const invalid = () => json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
const mayUse = (sourceId: string) => {
	const user = currentUser();
	if (user.isAdmin) return true;
	const source = magritteSourceOf(sourceId);
	return !source || source.createdBy === user.id;
};
const record = (v: unknown): v is Record<string, unknown> => v != null && typeof v === "object" && !Array.isArray(v);

const svc: Service = {
	name: "magritte-output-metadata",
	prefix,
	handle: async ({ path, method, body }) => {
		const route = path.slice(prefix.length);
		const match = route.match(/^\/resource\/([^/]+)$/);
		const source = route.match(/^\/(?:bulk\/source\/([^/]+)|source\/([^/]+)\/resource\/([^/]+))$/);
		if (!match && !source && route !== "/bulk") return undefined;
		if (source ? method !== "PUT" && method !== "POST" : method !== "POST" && !(match && method === "DELETE")) return undefined;
		const input = await body();
		const key = input?.metadataKey;
		if (typeof key !== "string" || !key) return invalid();
		if (source) {
			const sourceId = decodeURIComponent(source[1] ?? source[2]);
			if (!mayUse(sourceId)) return permissionDenied();
			const values = source[3] ? { [decodeURIComponent(source[3])]: input.metadata } : input.metadataByResourceIdentifier;
			if (!record(values) || Object.values(values).some((value) => !record(value))) return invalid();
			const patch = method === "POST";
			await pg.begin(async (tx) => {
				for (const [resource, metadata] of Object.entries(values).sort(([a], [b]) => a.localeCompare(b))) {
					await tx`insert into magritte_output_metadata (source_id, resource_identifier, metadata_key, metadata)
						values (${sourceId}, ${resource}, ${key}, ${metadata as object})
						on conflict (resource_identifier, metadata_key, source_id) do update set
						metadata = case when ${patch} then magritte_output_metadata.metadata || excluded.metadata else excluded.metadata end,
						updated_at = clock_timestamp()`;
				}
			});
			return json({});
		}
		if (match && method === "DELETE") {
			const owned = (await pg`select distinct source_id from magritte_output_metadata where resource_identifier=${decodeURIComponent(match[1])} and metadata_key=${key}`).map((row) => row.source_id as string);
			if (owned.some((sourceId) => !mayUse(sourceId))) return permissionDenied();
			await pg`delete from magritte_output_metadata where resource_identifier=${decodeURIComponent(match[1])} and metadata_key=${key}`;
			return json({});
		}
		const resources = match ? [decodeURIComponent(match[1])] : input.resourceIdentifiers;
		if (!Array.isArray(resources) || resources.some((rid) => typeof rid !== "string")) return invalid();
		const found = await pg`select distinct on (resource_identifier) resource_identifier, source_id, metadata from magritte_output_metadata
			where resource_identifier in ${pg(resources.length ? resources : [null])} and metadata_key=${key}
			order by resource_identifier, updated_at desc, source_id`;
		const rows = found.filter((row) => mayUse(row.source_id as string));
		const metadata = Object.fromEntries(rows.map((row) => [row.resource_identifier, { sourceId: row.source_id, metadata: { metadata: row.metadata } }]));
		if (match) return json(Object.values(metadata)[0] ?? null);
		return json({ metadataByResourceIdentifier: metadata });
	},
};
export default svc;
