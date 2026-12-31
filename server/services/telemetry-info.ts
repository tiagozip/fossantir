import { pg } from "../db";
import { authorize } from "../lib/access";
import { invalidArgument } from "../lib/conjure";
import { type Ctx, json, type Service } from "../router";

const prefix = "/foundry-telemetry-service/api";
const container = (rid: string) => ({ containerRid: rid, owningRid: rid });
const visible = async (rid: string) => (await authorize(rid)).allowed;

export default {
	name: "telemetry-info",
	prefix,
	async handle({ path, method, body }: Ctx) {
		const rest = path.slice(prefix.length);
		if (!rest.startsWith("/info/")) return;
		const owner = rest.match(/^\/info\/containers\/by-owning-rid\/([^/]+)$/);
		if (owner && method === "GET") {
			const rid = decodeURIComponent(owner[1]);
			const [row] = await pg`select 1 from telemetry_sessions where owning_rid = ${rid} limit 1`;
			return json(row && await visible(rid) ? container(rid) : null);
		}
		const external = rest.match(/^\/info\/owning-rid\/([^/]+)\/by-external-id\/([^/]+)$/);
		if (external && method === "GET") {
			const rid = decodeURIComponent(external[1]);
			const id = decodeURIComponent(external[2]);
			const [row] = await pg`select session_id from telemetry_sessions where owning_rid = ${rid} and external_id = ${id} order by last_write desc, session_id limit 1`;
			return json(row && await visible(rid) ? { containerRid: rid, sessionId: row.session_id } : null);
		}
		if (method !== "POST") return;
		const kind = rest === "/info/sessions/by-run-rids/get-batch" ? "runRids" : rest === "/info/sessions/get-batch" ? "sessionIds" : rest === "/info/containers/get-batch" ? "containerRids" : undefined;
		if (!kind) return;
		const input = await body();
		const ids = input?.[kind];
		if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string")) return invalidArgument();
		if (kind === "containerRids") {
			const rows = await pg`select distinct owning_rid from telemetry_sessions where owning_rid = any(${ids}::text[])`;
			const entries = await Promise.all(rows.map(async ({ owning_rid }) => await visible(owning_rid) ? [[owning_rid, container(owning_rid)]] : []));
			return json({ containerRidsToContainerInfo: Object.fromEntries(entries.flat()) });
		}
		if (kind === "runRids") {
			const rows = await pg`select distinct on (run_rid) run_rid, owning_rid, session_id from telemetry_sessions where run_rid = any(${ids}::text[]) order by run_rid, last_write desc, session_id`;
			const entries = await Promise.all(rows.map(async (row) => await visible(row.owning_rid) ? [[row.run_rid, { containerRid: row.owning_rid, sessionId: row.session_id }]] : []));
			return json({ runRidsToContainerAndSessionIds: Object.fromEntries(entries.flat()) });
		}
		const rows = await pg`select * from telemetry_sessions where session_id = any(${ids}::text[])`;
		const entries = await Promise.all(rows.map(async (row) => await visible(row.owning_rid) ? [[row.session_id, { ...container(row.owning_rid), sessionId: row.session_id, runRid: row.run_rid, externalId: row.external_id }]] : []));
		return json({ sessionIdsToSessionInfo: Object.fromEntries(entries.flat()) });
	},
} satisfies Service;
