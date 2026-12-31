import { migrate, pg } from "../db";
import { type Ctx, json } from "../router";
import { authorize, WRITE } from "./access";
import { customInterfaceTypes } from "./ontology-changes";
import { objectTypeDefs } from "./store";

type Json = Record<string, any>;
const object = (value: unknown): Json => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Json : {};
const invalid = (message: string) => json({ errorCode: "INVALID_ARGUMENT", errorName: "GeotimeCatalog:InvalidArgument", parameters: { message } }, 400);

export const geotimeCatalogExtras = async (ctx: Ctx): Promise<Response | undefined> => {
	const path = ctx.path.slice("/ai-fde/api".length);
	if (ctx.method !== "PUT") return undefined;
	if (path === "/available-target-destinations") {
		const body = object(await ctx.body());
		const requested = body.namespaceRids ?? (body.namespace ? [body.namespace] : null);
		if (requested !== null && !Array.isArray(requested)) return invalid("namespaceRids must be an array");
		await migrate();
		const projects = await pg`select rid from resources where type = 'compass-project'`;
		const destinations = [];
		for (const project of projects) {
			if ((!requested || requested.includes(project.rid)) && (await authorize(project.rid, WRITE)).allowed) destinations.push({ namespace: project.rid, systemId: "local" });
		}
		return json({ destinations });
	}
	if (path === "/integrations/interface-mappings/validate") {
		const body = object(await ctx.body());
		if (!Array.isArray(body.interfaceMappings)) return invalid("interfaceMappings must be an array");
		const interfaces = new Set(customInterfaceTypes().map((type) => type.rid));
		const failures = body.interfaceMappings.flatMap((value: unknown, index: number) => {
			const mapping = object(value);
			return interfaces.has(mapping.interfaceTypeRid) && mapping.propertyMappings && typeof mapping.propertyMappings === "object" ? [] : [{ index, interfaceTypeRid: mapping.interfaceTypeRid, message: "unknown interface or missing property mappings" }];
		});
		return json({ failures, valid: failures.length === 0 });
	}
	if (path === "/ontology-mapping/object-types") {
		const body = object(await ctx.body());
		if (!Array.isArray(body.mappingRequests)) return invalid("mappingRequests must be an array");
		const mappings = [];
		await migrate();
		for (const value of body.mappingRequests) {
			const request = object(value);
			const objectType = objectTypeDefs.find((item) => item.rid === request.objectTypeRid);
			if (!objectType) {
				mappings.push({ type: "failure", failure: { type: "objectType", objectType: {} } });
				continue;
			}
			const [dataset] = await pg`select rid from resources where rid = ${objectType.datasetRid}`;
			if (!dataset || !(await authorize(dataset.rid)).allowed) {
				mappings.push({ type: "failure", failure: { type: "objectTypeDatasource", objectTypeDatasource: {} } });
				continue;
			}
			const rows = await pg`select rid, namespace, value from geotime_catalog where kind = 'integration' and value->'interfaceMapping'->>'objectTypeRid' = ${request.objectTypeRid}`;
			const linked = [];
			for (const row of rows) {
				if ((await authorize(row.namespace)).allowed) linked.push({ integrationRid: row.rid, propertyMappings: row.value.interfaceMapping.propertyMappings ?? [] });
			}
			mappings.push({ type: "success", success: { mappings: linked } });
		}
		return json({ mappings });
	}
	if (path === "/namespace/behavior" || path === "/namespace/behavior/batch") {
		const body = object(await ctx.body());
		const namespace = String(body.namespaceRid ?? body.namespace ?? "");
		const namespaces = path.endsWith("/batch") ? body.namespaceRids : [namespace];
		if (!Array.isArray(namespaces) || namespaces.some((rid: unknown) => typeof rid !== "string" || !rid)) return invalid("namespace is required");
		await migrate();
		const rows = await pg`select namespace, kind, count(*)::int as count from geotime_catalog where namespace = any(${namespaces}) group by namespace, kind`;
		const behaviors: Json = {};
		for (const rid of namespaces) {
			if (!(await authorize(rid)).allowed) continue;
			behaviors[rid] = {
				integrationCount: rows.find((row) => row.namespace === rid && row.kind === "integration")?.count ?? 0,
				schemaCount: rows.find((row) => row.namespace === rid && row.kind === "schema")?.count ?? 0,
			};
		}
		return json(path.endsWith("/batch") ? { behaviors } : { behavior: behaviors[namespace] ?? null });
	}
	if (path === "/v1/resolve/gtsrs") {
		const body = object(await ctx.body());
		const references = body.geotimeSeriesReferences ?? body.references;
		if (!Array.isArray(references)) return invalid("geotimeSeriesReferences must be an array");
		await migrate();
		const rids = references.map((ref: unknown) => String(object(ref).integrationRid ?? ""));
		const rows = await pg`select rid, namespace, value from geotime_catalog where kind = 'integration' and rid = any(${rids})`;
		const permitted = [];
		for (const row of rows) if ((await authorize(row.namespace)).allowed) permitted.push(row);
		const byRid = new Map(permitted.map((row) => [row.rid, row]));
		const resolved = references.map((ref: unknown) => {
			const { id, integrationRid } = object(ref);
			const row = byRid.get(integrationRid);
			return row && typeof id === "string" ? { reference: ref, namespace: row.namespace, integration: row.value } : null;
		});
		return json({ resolved: resolved.filter(Boolean), invalid: references.filter((_: unknown, index: number) => !resolved[index]) });
	}
	return undefined;
};
