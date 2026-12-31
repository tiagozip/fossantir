import { pg } from "../db";
import { authorize, READ } from "../lib/access";
import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { connections } from "../lib/store";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { type Ctx, json, type Service } from "../router";

const prefix = "/ai-fde/api/databases";
const scope = "oql-databases";
type Database = { rid: string; name: string; description: string; enrollmentRid: string; connectionRid: string; permissions: { readers: string[] }; ownerId: string };
const invalid = (message: string) => invalidArgument("Database:InvalidArgument", { message });
const missing = (rid: string) => resourceNotFound("Database:NotFound", { databaseRid: rid });
const denied = () => permissionDenied("Database:PermissionDenied");
const canRead = (database: Database) => {
	const { id, isAdmin } = currentUser();
	return isAdmin || database.ownerId === id || database.permissions.readers.includes(id);
};
export const connectionAllowed = async (rid: unknown): Promise<boolean> => typeof rid === "string" && connections.some((connection) => connection.rid === rid) && (await authorize(rid, READ)).allowed;
const handle = async ({ method, path, body, url }: Ctx) => {
	const rest = path.slice(prefix.length);
	if (!rest && method === "GET") {
		const enrollment = url.searchParams.get("enrollmentRid") ?? enrollmentRid;
		const rows = await pg`select value from kv where namespace = ${scope} and value->>'enrollmentRid' = ${enrollment} order by lower(value->>'name'), key`;
		const items = rows.map((row) => row.value as Database).filter(canRead);
		if (url.searchParams.get("sortOrder") === "DESC") items.reverse();
		const offset = Math.max(0, Math.trunc(Number(url.searchParams.get("pageToken"))) || 0);
		const limit = Math.max(1, Math.min(250, Math.trunc(Number(url.searchParams.get("limit"))) || 50));
		return json({ databases: items.slice(offset, offset + limit), nextPageToken: offset + limit < items.length ? String(offset + limit) : undefined });
	}
	if (!rest && method === "POST") {
		const user = currentUser();
		if (!user.isAdmin) return denied();
		const input = await body();
		const name = input?.name;
		const connectionRid = input?.connectionRid ?? input?.connection?.connectionRid;
		if (typeof name !== "string" || !name.trim() || !(await connectionAllowed(connectionRid))) return invalid("name and an accessible existing connectionRid are required");
		if (input.enrollmentRid != null && input.enrollmentRid !== enrollmentRid) return invalid("unknown enrollment");
		const rid = `ri.foundry-oql.main.database.${crypto.randomUUID()}`;
		const database: Database = { rid, name: name.trim(), description: typeof input.description === "string" ? input.description : "", enrollmentRid, connectionRid, permissions: { readers: [] }, ownerId: user.id };
		await pg`insert into kv (namespace, key, value) values (${scope}, ${rid}, ${database})`;
		return json({ database, databaseRid: rid });
	}
	const match = /^\/([^/]+)(?:\/(connection|permissions))?$/.exec(rest);
	if (!match) return undefined;
	const rid = decodeURIComponent(match[1]);
	const section = match[2];
	if (method === "GET" && !section) {
		const database = (await pg`select value from kv where namespace = ${scope} and key = ${rid}`)[0]?.value as Database | undefined;
		return database && canRead(database) ? json({ database }) : missing(rid);
	}
	if (method !== "PUT" && (method !== "DELETE" || section)) return undefined;
	if (!currentUser().isAdmin) return denied();
	if (method === "DELETE") {
		const rows = await pg`delete from kv where namespace = ${scope} and key = ${rid} returning key`;
		return rows.length ? new Response(null, { status: 204 }) : missing(rid);
	}
	const input = await body();
	const changes: Partial<Database> = {};
	if (section === "connection") {
		const connectionRid = input?.connectionRid ?? input?.connection?.connectionRid;
		if (!(await connectionAllowed(connectionRid))) return invalid("expected an accessible existing connectionRid");
		changes.connectionRid = connectionRid;
	} else if (section === "permissions") {
		const readers = input?.permissions?.readers ?? input?.readers;
		if (!Array.isArray(readers) || readers.length > 500 || readers.some((id) => typeof id !== "string" || !id)) return invalid("expected up to 500 reader principal IDs");
		changes.permissions = { readers: [...new Set<string>(readers)] };
	} else {
		if (input?.name !== undefined) {
			if (typeof input.name !== "string" || !input.name.trim()) return invalid("name must not be blank");
			changes.name = input.name.trim();
		}
		if (input?.description !== undefined) {
			if (typeof input.description !== "string") return invalid("description must be a string");
			changes.description = input.description;
		}
		if (!Object.keys(changes).length) return invalid("name or description is required");
	}
	const [updated] = await pg`update kv set value = value || ${changes}::jsonb, updated_at = now() where namespace = ${scope} and key = ${rid} returning value`;
	return updated ? json({ database: updated.value }) : missing(rid);
};

export default { name: "oql-databases", prefix, handle } satisfies Service;
