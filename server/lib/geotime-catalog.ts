import { migrate, pg, transaction } from "../db";
import { assertAccess, authorize, WRITE } from "./access";
import { json, type Ctx } from "../router";
import { validateGeotimeIntegration, validateGeotimeSchema } from "./geotime-validation";

type RecordValue = Record<string, any>;
const record = (value: unknown): RecordValue =>
	value && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : {};
const namespaceOf = (value: unknown) => {
	if (typeof value === "string") return value;
	return String(record(value).namespace ?? "");
};
const visible = async <T extends { namespace: string }>(rows: T[]) => {
	const allowed = new Set<string>();
	for (const namespace of new Set(rows.map((row) => row.namespace))) {
		if ((await authorize(namespace)).allowed) allowed.add(namespace);
	}
	return rows.filter((row) => allowed.has(row.namespace));
};
const invalid = (message: string) => json({ errorCode: "INVALID_ARGUMENT", errorName: "GeotimeCatalog:InvalidArgument", parameters: { message } }, 400);

export const geotimeCatalog = async (ctx: Ctx): Promise<Response | undefined> => {
	const path = ctx.path.slice("/ai-fde/api".length);
	if (ctx.method !== "PUT" && ctx.method !== "POST") return undefined;
	if (path === "/v1/geotime/live/schema/register" && ctx.method === "PUT") {
		const body = record(await ctx.body());
		const schema = record(body.schema);
		const namespace = namespaceOf(body.destination) || namespaceOf(body.originatingNamespace);
		const id = typeof schema.id === "string" ? schema.id : "";
		if (!namespace || !id || !schema.schema || typeof schema.schema !== "object") return invalid("schema id, schema and destination namespace are required");
		const validation = validateGeotimeSchema(schema);
		if (validation.type === "failure") return json(validation);
		await assertAccess(namespace, WRITE);
		await migrate();
		await pg`insert into geotime_catalog (kind, rid, namespace, value) values ('schema', ${id}, ${namespace}, ${schema}) on conflict (kind, rid, namespace) do update set value = excluded.value`;
		return json({ type: "success", success: {} });
	}
	if ((path === "/integrations/register" && ctx.method === "POST") || (path === "/v1/integrations/register" && ctx.method === "PUT")) {
		const body = record(await ctx.body());
		const entries = Array.isArray(body.integrations) ? body.integrations : Array.isArray(body.registrations) ? body.registrations : [];
		if (!entries.length) return invalid("integrations must be a nonempty array");
		await migrate();
		const registered: RecordValue = {};
		const prepared = entries.map((entry: unknown) => {
			const item = record(entry);
			const integration = record(item.integration ?? entry);
			const namespace = namespaceOf(item.destination ?? body.destination ?? item.namespace ?? body.namespace);
			return { item, integration, namespace };
		});
		if (prepared.some(({ integration, namespace }: RecordValue) => !namespace || validateGeotimeIntegration(integration))) return invalid("valid integration and destination namespace are required");
		for (const { namespace } of prepared) await assertAccess(namespace, WRITE);
		await transaction(async () => { for (const { item, integration, namespace } of prepared) {
			const rid = String(item.integrationRid ?? item.rid ?? integration.rid ?? `ri.geotime-catalog.main.integration.${crypto.randomUUID()}`);
			const sourceSystemId = String(record(integration.id).sourceSystemId ?? "");
			await pg`insert into geotime_catalog (kind, rid, namespace, source_system_id, value) values ('integration', ${rid}, ${namespace}, ${sourceSystemId}, ${integration}) on conflict (kind, rid, namespace) do update set value = excluded.value, source_system_id = excluded.source_system_id`;
			await pg`delete from geotime_catalog where kind = 'reservation' and rid = ${rid}`;
			registered[rid] = integration;
		} });
		return json({ type: "success", success: { integrations: registered }, integrations: registered, failures: [] });
	}
	if ((path === "/geotime/live/integrations/update" && ctx.method === "POST") || (path === "/v1/geotime/live/integrations/update" && ctx.method === "PUT")) {
		const body = record(await ctx.body());
		if (!Array.isArray(body.updates)) return invalid("updates must be an array");
		await migrate();
		const failures: unknown[] = [];
		for (const update of body.updates) {
			const item = record(update);
			const integration = record(item.integration);
			const namespace = namespaceOf(item.destination);
			if (!namespace || validateGeotimeIntegration(integration)) {
				failures.push({ update, type: "invalid" });
				continue;
			}
			await assertAccess(namespace, WRITE);
			const rows = await pg`update geotime_catalog set value = ${integration} where kind = 'integration' and namespace = ${namespace} and value->'id' = ${integration.id} returning rid`;
			if (!rows.length) failures.push({ update, type: "notFound" });
		}
		return json({ failures });
	}
	if (path === "/v1/delete/integration" && ctx.method === "PUT") {
		const body = record(await ctx.body());
		if (typeof body.integrationRid !== "string") return invalid("integrationRid is required");
		await migrate();
		const [existing] = await pg`select namespace from geotime_catalog where kind = 'integration' and rid = ${body.integrationRid}`;
		if (existing) await assertAccess(existing.namespace, WRITE);
		const rows = await pg`delete from geotime_catalog where kind = 'integration' and rid = ${body.integrationRid} returning rid`;
		return json({ live: rows.length ? { type: "success", success: {} } : { type: "failure", failure: { type: "notFound", notFound: {} } } });
	}
	if ((path === "/v2/resolve/rids" || path === "/v1/resolve/rids") && ctx.method === "PUT") {
		const body = record(await ctx.body());
		if (!Array.isArray(body.integrationRids) || body.integrationRids.some((rid: unknown) => typeof rid !== "string")) return invalid("integrationRids must be an array of strings");
		await migrate();
		const rows = await visible(await pg`select rid, namespace, value from geotime_catalog where kind = 'integration' and rid = any(${body.integrationRids})`);
		const mapping = Object.fromEntries(rows.map((row) => [row.rid, { integrations: [{ type: "geotimeLive", geotimeLive: { integration: row.value } }] }]));
		return json({ mapping, invalid: body.integrationRids.filter((rid: string) => !(rid in mapping)) });
	}
	if (path === "/v1/geotime/live/schema/validate" && ctx.method === "PUT") {
		const body = record(await ctx.body());
		return json(validateGeotimeSchema(record(body.schema)));
	}
	if (path === "/integrations/validate" && ctx.method === "PUT") {
		const body = record(await ctx.body());
		const entries = Array.isArray(body.integrations) ? body.integrations : [];
		if (!entries.length) return invalid("integrations must be a nonempty array");
		const failures = entries.flatMap((entry: unknown, index: number) => {
			const item = record(entry);
			const error = validateGeotimeIntegration(record(item.integration ?? entry));
			return error ? [{ index, message: error }] : [];
		});
		return json({ failures, valid: failures.length === 0 });
	}
	if (path === "/integration/rid/preallocate" && ctx.method === "PUT") {
		await migrate();
		const rid = `ri.geotime-catalog.main.integration.${crypto.randomUUID()}`;
		await pg`insert into geotime_catalog (kind, rid, namespace, value) values ('reservation', ${rid}, '', '{}')`;
		return json({ rid, integrationRid: rid });
	}
	if (path.startsWith("/v1/load/") || path.startsWith("/v2/load/")) {
		if (ctx.method !== "PUT") return undefined;
		const body = record(await ctx.body());
		await migrate();
		if (path.endsWith("/load/schema")) {
			const id = String(body.schemaId ?? body.id ?? "");
			const namespace = namespaceOf(body.namespace ?? body.namespaceRid);
			if (!id || !namespace) return invalid("schemaId and namespace are required");
			await assertAccess(namespace);
			const [row] = await pg`select value from geotime_catalog where kind = 'schema' and rid = ${id} and namespace = ${namespace}`;
			return json({ schema: row?.value ?? null });
		}
		if (path.endsWith("/load/schemas/all") || path.endsWith("/load/schemas-for-namespaces") || path.endsWith("/load/schemas-for-integration-rids")) {
			const namespaceRids = Array.isArray(body.namespaceRids) ? body.namespaceRids : [];
			const integrationRids = Array.isArray(body.integrationRids) ? body.integrationRids : [];
			const integrationRows = integrationRids.length ? await pg`select namespace, value->'id'->>'observationSpecId' as schema_id from geotime_catalog where kind = 'integration' and rid = any(${integrationRids})` : [];
			const namespaces = [...new Set([...namespaceRids, ...integrationRows.map((row) => row.namespace)])];
			const rows = await visible(namespaces.length ? await pg`select rid, namespace, value from geotime_catalog where kind = 'schema' and namespace = any(${namespaces})` : path.endsWith("/load/schemas/all") ? await pg`select rid, namespace, value from geotime_catalog where kind = 'schema'` : []);
			const schemas: RecordValue = Object.create(null);
			for (const row of rows) {
				if (path.endsWith("/load/schemas-for-integration-rids") && !integrationRows.some((integration) => integration.namespace === row.namespace && integration.schema_id === row.rid)) continue;
				if (!schemas[row.namespace]) schemas[row.namespace] = Object.create(null);
				schemas[row.namespace][row.rid] = row.value;
			}
			return json({ schemas });
		}
		if (path.endsWith("/load/namespaces-for-integration-rids")) {
			if (!Array.isArray(body.integrationRids)) return invalid("integrationRids must be an array");
			const rows = await visible(await pg`select rid, namespace from geotime_catalog where kind = 'integration' and rid = any(${body.integrationRids})`);
			return json({ namespaces: Object.fromEntries(rows.map((row) => [row.rid, row.namespace])) });
		}
		if (path.endsWith("/load/integrations-for-integration-rids")) {
			if (!Array.isArray(body.integrationRids)) return invalid("integrationRids must be an array");
			const rows = await visible(await pg`select rid, namespace, value from geotime_catalog where kind = 'integration' and rid = any(${body.integrationRids})`);
			return json({ integrations: Object.fromEntries(rows.map((row) => [row.rid, row.value])) });
		}
		if (path.endsWith("/load/integrationsBySourceSystemIds")) {
			if (!Array.isArray(body.sourceSystemIds)) return invalid("sourceSystemIds must be an array");
			const namespace = namespaceOf(body.namespace);
			const rows = await visible(await pg`select rid, namespace, value from geotime_catalog where kind = 'integration' and source_system_id = any(${body.sourceSystemIds}) and (${namespace} = '' or namespace = ${namespace})`);
			return json({ integrations: Object.fromEntries(rows.map((row) => [row.rid, row.value])) });
		}
		if (path.endsWith("/load/integrations")) {
			const namespace = namespaceOf(body.namespace);
			if (!namespace) return invalid("namespace is required");
			await assertAccess(namespace);
			const rows = await pg`select rid, value from geotime_catalog where kind = 'integration' and namespace = ${namespace} order by rid`;
			const offset = Math.max(0, Number(body.pageToken) || 0);
			const size = Math.min(500, Math.max(1, Number(body.pageSize) || 100));
			const page = rows.slice(offset, offset + size);
			return json({ integrations: Object.fromEntries(page.map((row) => [row.rid, row.value])), nextPage: offset + page.length < rows.length ? String(offset + page.length) : null });
		}
	}
	return undefined;
};
