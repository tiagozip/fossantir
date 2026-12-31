import { createHash } from "node:crypto";
import { migrate, pg } from "../db";
import { assertAccess, WRITE } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { byRid, now, resources, scheduleFlush } from "../lib/store";
import { json, type Service } from "../router";

import { putBlob } from "./blobster";

const prefix = "/magritte-coordinator/api/driver-store";
type DriverRow = { created_by: string | null; id: string; file_name: string; parent_rid: string | null; metadata: Record<string, unknown>; migration_status: string; migrated_resource_rid: string | null; content: Uint8Array };
const view = (row: DriverRow) => ({ driverId: row.id, driverFileName: row.file_name, parentRid: row.parent_rid, ...row.metadata, migrationStatus: row.migration_status, resourceRid: row.migrated_resource_rid });
const asMap = (rows: DriverRow[]) => Object.fromEntries(rows.map((row) => [row.id, view(row)]));
const forbidden = () => json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied", errorInstanceId: crypto.randomUUID(), parameters: {} }, 403);
const manages = (row: DriverRow) => {
	const user = currentUser();
	return user.isAdmin || row.created_by === user.id;
};
const missing = (driverId: string) => json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound", parameters: { driverId } }, 404);

const svc: Service = {
	name: "jdbc-drivers",
	prefix,
	handle: async ({ path, method, req, url, body }) => {
		const rest = path.slice(prefix.length);
		await migrate();
		const upload = rest.match(/^\/driver\/upload\/(?:v2\/)?([^/]+)$/);
		if (upload && method === "POST") {
			const content = Buffer.from(await req.arrayBuffer());
			if (!content.length) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
			if (url.searchParams.get("verifySignature") === "true") return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument", parameters: { reason: "signature verification requires a configured trust store" } }, 400);
			const name = decodeURIComponent(upload[1]);
			const id = `ri.magritte.main.jdbc-driver.${crypto.randomUUID()}`;
			const metadata = { sha256: createHash("sha256").update(content).digest("hex"), sizeBytes: content.length };
			await pg`insert into jdbc_drivers (id, file_name, content, parent_rid, metadata, created_by) values (${id}, ${name}, ${content}, ${url.searchParams.get("parentRid")}, ${metadata}, ${currentUser().id})`;
			return json(view((await pg`select * from jdbc_drivers where id = ${id}`)[0]));
		}
		if (rest === "/drivers" && method === "GET") return json(asMap(await pg`select * from jdbc_drivers order by created_at, id`));
		if (rest === "/driver/metadata" && method === "POST") {
			const input = await body();
			const ids = Array.isArray(input) ? input : input?.driverIds ?? [];
			return json(asMap(await pg`select * from jdbc_drivers where id = any(${ids}::text[])`));
		}
		if (rest === "/driver/migration/status" && method === "GET") {
			const rows = await pg`select id, migration_status from jdbc_drivers`;
			return json(Object.fromEntries(rows.map((row) => [row.id, row.migration_status])));
		}
		const assigned = rest.match(/^\/drivers\/agent\/([^/]+)$/);
		if (assigned && method === "GET") {
			const id = decodeURIComponent(assigned[1]);
			return json(asMap(await pg`select d.* from jdbc_drivers d join jdbc_driver_agents a on d.id = a.driver_id where a.agent_id = ${id}`));
		}
		const single = rest.match(/^\/driver\/([^/]+)(?:\/(agents|migrate|agent)(?:\/([^/]+))?)?$/);
		if (!single) return undefined;
		const id = decodeURIComponent(single[1]);
		const [driver] = await pg`select * from jdbc_drivers where id = ${id}`;
		if (!driver) return missing(id);
		if (method !== "GET" && !manages(driver)) return forbidden();
		if (!single[2] && method === "DELETE") {
			await pg`delete from jdbc_drivers where id = ${id}`;
			return new Response(null, { status: 204 });
		}
		if (single[2] === "agents" && method === "GET") return json((await pg`select agent_id from jdbc_driver_agents where driver_id = ${id} order by agent_id`).map((row) => row.agent_id));
		if (single[2] === "agent" && single[3]) {
			const agentId = decodeURIComponent(single[3]);
			if (method === "PUT") {
				await pg`insert into jdbc_driver_agents (driver_id, agent_id) values (${id}, ${agentId}) on conflict do nothing`;
				return new Response(null, { status: 204 });
			}
			if (method === "DELETE") {
				await pg`delete from jdbc_driver_agents where driver_id = ${id} and agent_id = ${agentId}`;
				return new Response(null, { status: 204 });
			}
		}
		if (single[2] !== "migrate" || method !== "PUT") return undefined;
		const input = (await body()) ?? {};
		if (driver.migrated_resource_rid) return json(view(driver));
		const parentRid = input.parentRid ?? driver.parent_rid;
		if (!parentRid || !byRid(parentRid)) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument", parameters: { reason: "a Compass parent is required" } }, 400);
		await assertAccess(parentRid, WRITE);
		const resourceRid = `ri.blobster.main.file.${crypto.randomUUID()}`;
		await putBlob(resourceRid, driver.content, "application/octet-stream");
		resources.push({ rid: resourceRid, name: driver.file_name, type: "blobster-file", parent: parentRid, createdBy: currentUser().id, createdAt: now(), updatedAt: now() });
		scheduleFlush();
		await pg`update jdbc_drivers set migration_status = 'MIGRATED', migrated_resource_rid = ${resourceRid}, parent_rid = ${input.parentRid ?? driver.parent_rid}, updated_at = now() where id = ${id}`;
		return json(view((await pg`select * from jdbc_drivers where id = ${id}`)[0]));
	},
};

export default svc;
