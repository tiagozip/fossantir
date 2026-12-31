import { kvGet, kvSet } from "../db";
import { authorize, READ, WRITE } from "../lib/access";
import { json, type Service } from "../router";

type Backup = {
	id: string;
	objectTypeRid: string;
	primaryKey: Record<string, unknown>;
	ontologyVersion: string;
	createdAt: string;
	expiration: string;
	payload: unknown;
};

export const createBackup = async (
	backup: Omit<Backup, "id" | "createdAt"> & { id?: string; createdAt?: string },
) => {
	const value: Backup = {
		...backup,
		id: backup.id ?? crypto.randomUUID(),
		createdAt: backup.createdAt ?? new Date().toISOString(),
	};
	await kvSet("object-backups", value.id, value);
	const ids = (await kvGet<string[]>("object-backups", "index")) ?? [];
	if (!ids.includes(value.id)) await kvSet("object-backups", "index", [...ids, value.id]);
	return value;
};

const allowed = async (backup: Backup, operation = READ) => (await authorize(backup.objectTypeRid, operation)).allowed;
const notFound = () => json({ errorName: "Backup:NotFound" }, 404);

const service: Service = {
	name: "backups",
	prefix: "/ai-fde/api/backup",
	handle: async ({ path, method, body }) => {
		if (path === `${service.prefix}/backups` && method === "POST") {
			const request = (await body()) ?? {};
			const ids = (await kvGet<string[]>("object-backups", "index")) ?? [];
			const stored = (await Promise.all(ids.map((id) => kvGet<Backup>("object-backups", id))))
				.filter((entry): entry is Backup => !!entry)
				.filter((entry) => !request.objectTypeRid || entry.objectTypeRid === request.objectTypeRid);
			const visible = await Promise.all(stored.map((entry) => allowed(entry)));
			const all = stored
				.filter((_, index) => visible[index])
				.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
			const offset = Math.max(0, Number(request.pageToken ?? 0));
			const size = Math.max(1, Math.min(100, Number(request.pageSize ?? 20)));
			return json({
				backups: all.slice(offset, offset + size),
				...(all.length > offset + size ? { pageToken: String(offset + size) } : {}),
			});
		}
		if (path === `${service.prefix}/extend` && method === "POST") {
			const request = (await body()) ?? {};
			const backup = await kvGet<Backup>("object-backups", request.backupId);
			if (!backup || !(await allowed(backup, WRITE))) return notFound();
			const expiration = new Date(request.expiration);
			if (!Number.isFinite(expiration.valueOf()) || expiration <= new Date(backup.expiration))
				return json({ errorName: "Backup:InvalidExpiration" }, 400);
			const updated = { ...backup, expiration: expiration.toISOString() };
			await kvSet("object-backups", backup.id, updated);
			return json(updated);
		}
		const match = path.match(/^\/ai-fde\/api\/backup\/([^/]+)$/);
		if (!match || method !== "GET") return undefined;
		const backup = await kvGet<Backup>("object-backups", decodeURIComponent(match[1]));
		return backup && (await allowed(backup)) ? json(backup) : notFound();
	},
};

export const objectsDataFunnelBackups: Service = {
	name: "objects-data-funnel-backups",
	prefix: "/objects-data-funnel/api/backup",
	handle: (ctx) => service.handle({ ...ctx, path: ctx.path.replace("/objects-data-funnel/api", "/ai-fde/api") }),
};

export default service;
