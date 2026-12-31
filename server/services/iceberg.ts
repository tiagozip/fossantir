import { kvGet, kvWriter } from "../db";
import { authorize, READ, WRITE } from "../lib/access";
import { currentUser } from "../lib/current-user";
import {
	hasFiles,
	materialize,
	readMetadata,
	removeTable,
	type TableState,
	writeMetadata,
} from "../lib/iceberg";
import { byRid, isDataset, me, onTransactionCommit } from "../lib/store";
import { type Ctx, json, type Service } from "../router";

type RecordValue = Record<string, unknown> & {
	rid: string;
	createdBy: string;
	createdAt: string;
	updatedAt: string;
};

type Stored = { record: RecordValue; state?: TableState };

const prefix = "/iceberg/api";
const managed = [
	"rid",
	"createdBy",
	"createdAt",
	"updatedAt",
	"tableUuid",
	"location",
	"metadataLocation",
	"currentSnapshotId",
	"snapshotCount",
	"rowCount",
	"truncated",
	"lastRefreshedAt",
];

const tables = new Map<string, Stored>(
	((await kvGet<Stored[]>("iceberg", "tables")) ?? []).map((stored) => [
		stored.record.rid,
		stored,
	]),
);

const save = kvWriter("iceberg", "tables", () => [...tables.values()]);

const queues = new Map<string, Promise<unknown>>();
const serialized = <T>(rid: string, run: () => Promise<T>) => {
	const next = (queues.get(rid) ?? Promise.resolve()).then(run, run);
	queues.set(
		rid,
		next.catch(() => undefined),
	);
	return next;
};

const view = (stored: Stored): RecordValue => stored.record;

const permitted = async (stored: Stored, operation: string) => {
	const datasetRid = stored.record.datasetRid;
	if (typeof datasetRid === "string" && isDataset(datasetRid))
		return (await authorize(datasetRid, operation)).allowed;
	const user = currentUser();
	return user.isAdmin || stored.record.createdBy === user.id;
};

const readable = async () => {
	const out: Stored[] = [];
	for (const stored of tables.values()) if (await permitted(stored, READ)) out.push(stored);
	return out;
};

const denied = () => error(403, "PERMISSION_DENIED", "Default:PermissionDenied");

const error = (
	status: number,
	errorCode: string,
	errorName: string,
	extra = {},
) => json({ errorCode, errorName, ...extra }, { status });

const refresh = (stored: Stored) =>
	serialized(stored.record.rid, async () => {
		const datasetRid = stored.record.datasetRid as string;
		const uuid =
			stored.state?.uuid ??
			stored.record.rid.slice(stored.record.rid.lastIndexOf(".") + 1);
		const state = await materialize(datasetRid, uuid, stored.state);
		const metadata = readMetadata(uuid, state.version);
		stored.state = state;
		Object.assign(stored.record, {
			tableUuid: uuid,
			location: metadata.location,
			metadataLocation: `${metadata.location}/metadata/v${state.version}.metadata.json`,
			currentSnapshotId: metadata["current-snapshot-id"],
			snapshotCount: metadata.snapshots.length,
			rowCount: state.rowCount,
			truncated: state.truncated,
			lastRefreshedAt: new Date().toISOString(),
			updatedAt: new Date().toISOString(),
		});
		await save();
		return stored;
	});

onTransactionCommit((datasetRid) => {
	for (const stored of tables.values()) {
		if (stored.record.datasetRid !== datasetRid) continue;
		refresh(stored).catch((cause) =>
			console.error(`[iceberg] refresh ${stored.record.rid} failed`, cause),
		);
	}
});

const failure = (cause: unknown) =>
	error(500, "INTERNAL", "IcebergService:MaterializeFailed", {
		parameters: { message: String((cause as Error)?.message ?? cause) },
	});

const tableOperations = async (ctx: Ctx, path: string) => {
	const match = path.match(/^\/tables\/([^/]+)\/iceberg\/(history|metadata|schemas|snapshots|branches)$/);
	if (!match) return undefined;
	const [, encodedRid, action] = match;
	if (ctx.method !== (["metadata", "history"].includes(action) ? "GET" : "POST")) return undefined;
	const rid = decodeURIComponent(encodedRid);
	const target = tables.get(rid);
	if (target && !(await permitted(target, action === "branches" ? WRITE : READ))) return denied();
	return serialized(rid, async () => {
		const stored = tables.get(rid);
		if (!stored) return error(404, "NOT_FOUND", "IcebergService:TableNotFound");
		const state = stored.state;
		if (!state || !hasFiles(state.uuid, state.version)) return error(404, "NOT_FOUND", "IcebergService:TableNotMaterialized");
		const metadata = readMetadata(state.uuid, state.version);
		if (action === "metadata") return new Response(JSON.stringify(metadata), { headers: { "content-type": "application/octet-stream" } });
		if (action === "history") return json({ history: metadata["snapshot-log"] });
		const body = await ctx.body();
		if (action === "schemas" || action === "snapshots") {
			const ids = body?.[action === "schemas" ? "schemaIds" : "snapshotIds"] ?? (Array.isArray(body) ? body : undefined);
			if (ids !== undefined && (!Array.isArray(ids) || !ids.every(id => (typeof id === "string" && /^\d+$/.test(id)) || Number.isSafeInteger(id)))) return error(400, "INVALID_ARGUMENT", "IcebergService:InvalidRequest");
			const requested = ids === undefined ? undefined : new Set(ids.map(String));
			if (action === "schemas") return json({ schemas: metadata.schemas.filter(schema => !requested || requested.has(String(schema["schema-id"]))) });
			return json({ snapshots: metadata.snapshots.filter(snapshot => !requested || requested.has(String(snapshot["snapshot-id"]))) });
		}
		const name = body?.branchName ?? body?.name;
		if (typeof name !== "string" || !/^[\w.-]{1,128}$/.test(name) || ["__proto__", "constructor", "prototype"].includes(name)) return error(400, "INVALID_ARGUMENT", "IcebergService:InvalidRequest");
		if (name === "main" || Object.hasOwn(metadata.refs ?? {}, name)) return error(409, "CONFLICT", "IcebergService:BranchAlreadyExists");
		const id = body?.snapshotId ?? metadata["current-snapshot-id"];
		const snapshot = metadata.snapshots.find(item => String(item["snapshot-id"]) === String(id));
		if (!snapshot) return error(404, "NOT_FOUND", "IcebergService:SnapshotNotFound");
		const snapshotId = snapshot["snapshot-id"];
		const version = state.version + 1;
		const stamp = Date.now();
		writeMetadata(state.uuid, version, {
			...metadata,
			refs: { ...metadata.refs, main: { type: "branch", "snapshot-id": metadata["current-snapshot-id"] }, [name]: { type: "branch", "snapshot-id": snapshotId } },
			"last-updated-ms": stamp,
			"metadata-log": [...metadata["metadata-log"], { "timestamp-ms": metadata["last-updated-ms"], "metadata-file": String(stored.record.metadataLocation) }],
		});
		stored.state = { ...state, version };
		stored.record.metadataLocation = `${metadata.location}/metadata/v${version}.metadata.json`;
		stored.record.updatedAt = new Date(stamp).toISOString();
		await save();
		return json({ branchName: name, snapshotId });
	});
};

export const icebergTableService = {
	name: "iceberg-table",
	prefix: "/tables/api",
	handle: (ctx: Ctx) => tableOperations(ctx, ctx.path.slice("/tables/api".length)),
} satisfies Service;

export default {
	name: "iceberg",
	prefix,
	async handle(ctx: Ctx) {
		const path = ctx.path.slice(prefix.length);
		const operation = await tableOperations(ctx, path);
		if (operation) return operation;

		if (path.startsWith("/v1/")) {
			if (path === "/v1/config" && ctx.method === "GET") {
				return json({ defaults: {}, overrides: {} });
			}
			if (path === "/v1/namespaces" && ctx.method === "GET") {
				return json({ namespaces: [["default"]] });
			}
			if (path.match(/^\/v1\/namespaces\/([^/]+)$/) && ctx.method === "GET") {
				return json({ namespace: ["default"] });
			}
			if (path.match(/^\/v1\/namespaces\/([^/]+)\/tables$/) && ctx.method === "GET") {
				return json({
					identifiers: (await readable()).map((stored) => ({
						namespace: ["default"],
						name: stored.record.name || stored.record.rid,
					}))
				});
			}
			const loadMatch = path.match(/^\/v1\/namespaces\/([^/]+)\/tables\/([^/]+)$/);
			if (loadMatch && ctx.method === "GET") {
				const name = decodeURIComponent(loadMatch[2]);
				const stored = (await readable()).find(t => (t.record.name || t.record.rid) === name);
				if (!stored) {
					return error(404, "NOT_FOUND", "NoSuchTableException", { message: `Table not found: ${name}` });
				}
				if (!stored.state || !hasFiles(stored.state.uuid, stored.state.version)) {
					return error(404, "NOT_FOUND", "NoSuchTableException", { message: `Table not materialized: ${name}` });
				}
				return json({
					"metadata-location": `${stored.record.location}/metadata/v${stored.state.version}.metadata.json`,
					metadata: readMetadata(stored.state.uuid, stored.state.version),
					config: {}
				});
			}
			return undefined;
		}

		if (path === "/tables" && ctx.method === "GET") {
			return json({
				values: (await readable()).map(view),
				nextPageToken: null,
			});
		}
		const match = path.match(/^\/tables\/([^/]+)(?:\/(refresh|metadata))?$/);
		if (path !== "/tables" && !match) return undefined;
		const action = match?.[2];
		if (action === "refresh" && ctx.method !== "POST") return undefined;
		if (action === "metadata" && ctx.method !== "GET") return undefined;
		if (!["GET", "POST", "PUT", "DELETE"].includes(ctx.method))
			return undefined;
		if (!match && ctx.method !== "POST") return undefined;
		if (match && !action && ctx.method === "POST") return undefined;
		const rid = match ? decodeURIComponent(match[1]) : undefined;
		const existing = rid ? tables.get(rid) : undefined;
		if (rid && !existing) {
			return error(404, "NOT_FOUND", "IcebergService:TableNotFound", {
				parameters: { rid },
			});
		}
		if (existing && !(await permitted(existing, ctx.method === "GET" ? READ : WRITE))) return denied();
		if (existing && action === "metadata") {
			if (
				!existing.state ||
				!hasFiles(existing.state.uuid, existing.state.version)
			)
				return error(404, "NOT_FOUND", "IcebergService:TableNotMaterialized", {
					parameters: { rid },
				});
			return json(readMetadata(existing.state.uuid, existing.state.version));
		}
		if (existing && action === "refresh") {
			if (typeof existing.record.datasetRid !== "string")
				return error(400, "INVALID_ARGUMENT", "IcebergService:NoSourceDataset");
			if (!isDataset(existing.record.datasetRid))
				return error(404, "NOT_FOUND", "IcebergService:DatasetNotFound");
			try {
				await refresh(existing);
			} catch (cause) {
				return failure(cause);
			}
			return json(view(existing));
		}
		if (ctx.method === "GET" && existing) return json(view(existing));
		if (ctx.method === "DELETE" && rid) {
			const uuid = existing?.state?.uuid;
			await serialized(rid, async () => undefined);
			tables.delete(rid);
			if (uuid) removeTable(uuid);
			await save();
			return new Response(null, { status: 204 });
		}
		const body = await ctx.body();
		if (!body || typeof body !== "object" || Array.isArray(body)) {
			return error(400, "INVALID_ARGUMENT", "IcebergService:InvalidRequest");
		}
		const parentRid = body.parentRid ?? existing?.record.parentRid;
		if (
			parentRid !== undefined &&
			(typeof parentRid !== "string" || !byRid(parentRid))
		) {
			return error(404, "NOT_FOUND", "IcebergService:ParentNotFound");
		}
		const datasetRid = body.datasetRid ?? existing?.record.datasetRid;
		if (datasetRid !== undefined) {
			if (typeof datasetRid !== "string")
				return error(400, "INVALID_ARGUMENT", "IcebergService:InvalidRequest");
			if (!isDataset(datasetRid))
				return error(404, "NOT_FOUND", "IcebergService:DatasetNotFound", {
					parameters: { datasetRid },
				});
			if (!(await authorize(datasetRid, WRITE)).allowed) return denied();
		}
		const now = new Date().toISOString();
		const editable = Object.fromEntries(
			Object.entries(body).filter(([key]) => !managed.includes(key)),
		);
		const stored: Stored = existing ?? {
			record: {
				rid: `ri.iceberg.main.table.${crypto.randomUUID()}`,
				createdBy: me.id,
				createdAt: now,
				updatedAt: now,
			},
		};
		const sourceChanged =
			datasetRid !== undefined && datasetRid !== existing?.record.datasetRid;
		if (sourceChanged && stored.state) {
			removeTable(stored.state.uuid);
			stored.state = undefined;
		}
		Object.assign(stored.record, editable, { updatedAt: now });
		tables.set(stored.record.rid, stored);
		if (datasetRid !== undefined && (sourceChanged || !stored.state)) {
			try {
				await refresh(stored);
			} catch (cause) {
				if (!existing) tables.delete(stored.record.rid);
				return failure(cause);
			}
		} else await save();
		return json(view(stored));
	},
} satisfies Service;
