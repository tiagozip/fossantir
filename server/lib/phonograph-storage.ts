import { migrate, pg } from "../db";

export type StorageEvent = {
	id: number;
	kind: string;
	objectRid: string | null;
	objectTypeId: string | null;
	relationId: string | null;
	sourceObjectRid: string | null;
	targetObjectRid: string | null;
	payload: unknown;
	customMetadata: Record<string, unknown>;
	createdBy: string | null;
	createdAt: string;
};

type EventInput = {
	kind: string;
	objectRid?: string;
	objectTypeId?: string;
	relationId?: string;
	sourceObjectRid?: string;
	targetObjectRid?: string;
	payload: unknown;
	customMetadata?: Record<string, unknown>;
	createdBy?: string;
};

export const appendStorageEvent = async (event: EventInput) => {
	await migrate();
	const [row] = await pg`
		insert into phonograph_storage_events
		(kind, object_rid, object_type_id, relation_id, source_rid, target_rid, payload, custom_metadata, created_by)
		values (${event.kind}, ${event.objectRid ?? null}, ${event.objectTypeId ?? null},
			${event.relationId ?? null}, ${event.sourceObjectRid ?? null},
			${event.targetObjectRid ?? null}, ${event.payload as object},
			${(event.customMetadata ?? {}) as object}, ${event.createdBy ?? null})
		returning id`;
	return Number(row.id);
};

const mapped = (row: Record<string, unknown>): StorageEvent => ({
	id: Number(row.id),
	kind: String(row.kind),
	objectRid: row.object_rid === null ? null : String(row.object_rid),
	objectTypeId: row.object_type_id === null ? null : String(row.object_type_id),
	relationId: row.relation_id === null ? null : String(row.relation_id),
	sourceObjectRid: row.source_rid === null ? null : String(row.source_rid),
	targetObjectRid: row.target_rid === null ? null : String(row.target_rid),
	payload: row.payload,
	customMetadata: (row.custom_metadata ?? {}) as Record<string, unknown>,
	createdBy: row.created_by === null ? null : String(row.created_by),
	createdAt: new Date(String(row.created_at)).toISOString(),
});

export const storageEvents = async (
	where: { objectRid?: string; objectTypeId?: string; relationId?: string },
	offset: number,
	limit: number,
	reverse = false,
) => {
	await migrate();
	const rows = (await pg.unsafe(
		`select * from phonograph_storage_events
		 where ($1::text is null or object_rid = $1 or source_rid = $1 or target_rid = $1)
		 and ($2::text is null or object_type_id = $2)
		 and ($3::text is null or relation_id = $3)
		 order by id ${reverse ? "asc" : "desc"} offset $4 limit $5`,
		[
			where.objectRid ?? null,
			where.objectTypeId ?? null,
			where.relationId ?? null,
			offset,
			limit,
		],
	)) as Record<string, unknown>[];
	return rows.map(mapped);
};

export const storageEventsByIds = async (ids: number[]) => {
	await migrate();
	if (!ids.length) return [];
	const rows = (await pg.unsafe(
		"select * from phonograph_storage_events where id = any($1::bigint[])",
		[ids],
	)) as Record<string, unknown>[];
	return rows.map(mapped);
};

export const latestStoredLinks = async (relationId?: string) => {
	await migrate();
	const rows = (await pg.unsafe(
		`select distinct on (relation_id, source_rid, target_rid) *
		 from phonograph_storage_events where kind = 'link'
		 and ($1::text is null or relation_id = $1)
		 order by relation_id, source_rid, target_rid, id desc`,
		[relationId ?? null],
	)) as Record<string, unknown>[];
	return rows.map(mapped);
};
