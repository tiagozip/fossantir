import { kvGet, migrate, pg } from "../db";
import { assertAccess, WRITE } from "./access";
import { currentUser } from "./current-user";
import { invalidArgument, permissionDenied } from "./conjure";
import { json, type Ctx } from "../router";

const prefix = "/ai-fde/api";
const paths = new Set([
	"PUT /debug/delete/integration/force",
	"PUT /debug/delete/integration/peered",
	"PUT /debug/integrationRid/backresolve",
	"PUT /debug/integrations/bySchema",
	"PUT /debug/integrations/gatekeeper-rids",
	"POST /debug/integrations/remove-inactive-marking",
	"PUT /debug/integrations/safeName",
	"PUT /debug/schema/delete",
]);
type Json = Record<string, unknown>;
const record = (value: unknown): Json => value && typeof value === "object" && !Array.isArray(value) ? value as Json : {};

export const geotimeCatalogDebug = async (ctx: Ctx): Promise<Response | undefined> => {
	const path = ctx.path.slice(prefix.length);
	if (!paths.has(`${ctx.method} ${path}`)) return undefined;
	if (!currentUser().isAdmin) return permissionDenied();
	const input = record(await ctx.body());
	await migrate();
	if (path === "/debug/integrations/bySchema") {
		const schemaId = input.schemaId;
		if (typeof schemaId !== "string" || !schemaId) return invalidArgument();
		const rows = await pg`select rid, namespace, value from geotime_catalog where kind = 'integration' and value->'id'->>'observationSpecId' = ${schemaId} order by rid`;
		return json({ integrations: Object.fromEntries(rows.map((row) => [row.rid, row.value])) });
	}
	if (path === "/debug/integrationRid/backresolve") {
		const ids = input.integrationRids ?? (input.integrationRid ? [input.integrationRid] : undefined);
		if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string")) return invalidArgument();
		const rows = await pg`select rid, namespace, value from geotime_catalog where kind = 'integration' and rid = any(${ids})`;
		return json({ integrations: Object.fromEntries(rows.map((row) => [row.rid, { namespace: row.namespace, id: row.value.id }])) });
	}
	if (path === "/debug/integrations/gatekeeper-rids") {
		const ids = input.integrationRids ?? (input.integrationRid ? [input.integrationRid] : undefined);
		if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string")) return invalidArgument();
		const rows = await pg`select rid, namespace from geotime_catalog where kind = 'integration' and rid = any(${ids})`;
		return json({ gatekeeperRids: Object.fromEntries(rows.map((row) => [row.rid, row.namespace])) });
	}
	if (path === "/debug/schema/delete") {
		if (typeof input.schemaId !== "string" || typeof input.namespace !== "string") return invalidArgument();
		await assertAccess(input.namespace, WRITE);
		const rows = await pg`delete from geotime_catalog where kind = 'schema' and rid = ${input.schemaId} and namespace = ${input.namespace} returning rid`;
		return json({ deleted: rows.length > 0 });
	}
	const id = input.integrationRid;
	if (typeof id !== "string" || !id) return invalidArgument();
	const rows = await pg`select rid, namespace, value from geotime_catalog where kind = 'integration' and rid = ${id}`;
	for (const row of rows) await assertAccess(row.namespace, WRITE);
	if (path === "/debug/integrations/safeName") {
		if (typeof input.safeName !== "string" || !input.safeName) return invalidArgument();
		const updated = await pg`update geotime_catalog set value = value || ${{ safeName: input.safeName }} where kind = 'integration' and rid = ${id} returning rid`;
		return json({ updated: updated.length });
	}
	if (path === "/debug/integrations/remove-inactive-marking") {
		const stored = (await kvGet<{ markings?: { id: string; isDeleted: boolean }[] }>("multipass-markings", "state"))?.markings ?? [];
		const active = new Set(stored.filter((marking) => !marking.isDeleted).map((marking) => marking.id));
		const removed: string[] = [];
		for (const row of rows) {
			const markings: unknown[] = Array.isArray(row.value.markings) ? row.value.markings : [];
			const kept = markings.filter((marking) => typeof marking === "string" && active.has(marking));
			removed.push(...markings.filter((marking): marking is string => typeof marking === "string" && !active.has(marking)));
			await pg`update geotime_catalog set value = jsonb_set(value, '{markings}', ${kept}, true) where kind = 'integration' and rid = ${row.rid} and namespace = ${row.namespace}`;
		}
		return json({ removedMarkings: removed });
	}
	if (path === "/debug/delete/integration/peered") {
		const deleted = await pg`delete from geotime_catalog where kind = 'integration' and rid = ${id} and value->>'peered' = 'true' returning rid`;
		return json({ deleted: deleted.length });
	}
	const deleted = await pg`delete from geotime_catalog where kind = 'integration' and rid = ${id} returning rid`;
	return json({ deleted: deleted.length });
};
