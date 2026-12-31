import { migrate, pg } from "../db";
import { assertAccess, WRITE } from "./access";
import { currentUser } from "./current-user";
import { invalidArgument, permissionDenied } from "./conjure";
import { json, type Ctx } from "../router";

const paths = new Set([
	"POST /admin/integrations/dispatch-migrated",
	"PUT /admin/integrations/dispatch-migrated/move",
	"PUT /admin/integrations/roles/update",
	"PUT /admin/v1/geotime/live/schema/metadata/override",
]);
type Json = Record<string, unknown>;
const record = (value: unknown): Json => value && typeof value === "object" && !Array.isArray(value) ? value as Json : {};

export const geotimeCatalogAdmin = async (ctx: Ctx): Promise<Response | undefined> => {
	const path = ctx.path.slice("/ai-fde/api".length);
	if (!paths.has(`${ctx.method} ${path}`)) return undefined;
	if (!currentUser().isAdmin) return permissionDenied();
	const input = record(await ctx.body());
	await migrate();
	if (path === "/admin/integrations/dispatch-migrated") {
		const namespace = String(input.namespace ?? "");
		const rows = await pg`select rid, namespace, value from geotime_catalog where kind = 'integration' and value->>'dispatchMigrated' = 'true' and (${namespace} = '' or namespace = ${namespace}) order by rid`;
		return json({ integrations: Object.fromEntries(rows.map((row) => [row.rid, row.value])) });
	}
	if (path === "/admin/integrations/dispatch-migrated/move") {
		const ids = input.integrationRids;
		const destination = record(input.destination).namespace ?? input.namespace;
		if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string") || typeof destination !== "string" || !destination) return invalidArgument();
		await assertAccess(destination, WRITE);
		const rows = await pg`select rid, namespace from geotime_catalog where kind = 'integration' and rid = any(${ids})`;
		for (const row of rows) await assertAccess(row.namespace, WRITE);
		const moved = await pg`update geotime_catalog set namespace = ${destination}, value = value - 'dispatchMigrated' where kind = 'integration' and rid = any(${ids}) and value->>'dispatchMigrated' = 'true' returning rid`;
		return json({ moved: moved.map((row) => row.rid) });
	}
	if (path === "/admin/integrations/roles/update") {
		if (typeof input.integrationRid !== "string" || (input.operation !== "ADD" && input.operation !== "REMOVE")) return invalidArgument();
		const [row] = await pg`select namespace, value from geotime_catalog where kind = 'integration' and rid = ${input.integrationRid}`;
		if (!row) return json({ type: "failure", failure: { type: "notFound" } });
		await assertAccess(row.namespace, WRITE);
		const targets = record(input.targets);
		const roles = record(row.value.serviceProjectRoles);
		const groups = new Set<string>(Array.isArray(roles.groups) ? roles.groups : []);
		let everyone = roles.everyone === true;
		if (targets.type === "everyone") everyone = input.operation === "ADD";
		else if (targets.type === "groups" && Array.isArray(targets.groups)) {
			for (const group of targets.groups) {
				if (typeof group !== "string") return invalidArgument();
				if (input.operation === "ADD") groups.add(group);
				else groups.delete(group);
			}
		} else return invalidArgument();
		const next = { everyone, groups: [...groups] };
		await pg`update geotime_catalog set value = jsonb_set(value, '{serviceProjectRoles}', ${next}, true) where kind = 'integration' and rid = ${input.integrationRid} and namespace = ${row.namespace}`;
		return json({ type: "success", success: { roles: next } });
	}
	const schemaId = input.schemaId ?? record(input.schema).id;
	const namespace = record(input.destination).namespace ?? input.namespace;
	const metadata = record(input.metadata);
	if (typeof schemaId !== "string" || typeof namespace !== "string" || !Object.keys(metadata).length) return invalidArgument();
	await assertAccess(namespace, WRITE);
	const rows = await pg`update geotime_catalog set value = jsonb_set(value, '{metadata}', coalesce(value->'metadata','{}'::jsonb) || ${metadata}, true) where kind = 'schema' and rid = ${schemaId} and namespace = ${namespace} returning value`;
	return json({ type: rows.length ? "success" : "failure", ...(rows.length ? { success: { schema: rows[0].value } } : { failure: { type: "notFound" } }) });
};
