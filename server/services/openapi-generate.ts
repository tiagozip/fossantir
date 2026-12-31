import { migrate, pg } from "../db";
import { authorize } from "../lib/access";
import { invalidArgument } from "../lib/conjure";
import type { Service } from "../router";

const prefix = "/ai-fde/api/openapi";
const jsonType = (type: unknown) => {
	const name = String(type).toLowerCase();
	if (["integer", "long", "short", "byte"].includes(name)) return "integer";
	if (["double", "float", "decimal"].includes(name)) return "number";
	return name === "boolean" ? "boolean" : "string";
};

export default {
	name: "openapi-generate",
	prefix,
	handle: async ({ method, path, body }) => {
		if (method !== "POST" || path !== `${prefix}/generate`) return undefined;
		const input = await body();
		if (input?.objectTypeRids !== undefined && !Array.isArray(input.objectTypeRids)) return invalidArgument("Default:InvalidArgument", { message: "objectTypeRids must be an array" });
		await migrate();
		const rows = await pg`select * from object_types order by id`;
		const requested = input?.objectTypeRids as string[] | undefined;
		const selected = rows.filter((row) => !requested || requested.includes(row.rid) || requested.includes(row.id));
		const decisions = await Promise.all(selected.map((row) => authorize(row.rid)));
		const types = selected.filter((_, index) => decisions[index].allowed);
		const paths: Record<string, unknown> = {};
		const schemas: Record<string, unknown> = {};
		for (const row of types) {
			const properties = Object.fromEntries((row.properties as { name?: string; id?: string; type?: string }[]).map((property) => [property.name ?? property.id ?? "value", { type: jsonType(property.type) }]));
			schemas[row.id] = { type: "object", properties, required: [row.primary_key] };
			paths[`/api/v2/ontologies/{ontologyRid}/objects/${row.id}`] = { get: { operationId: `list_${row.id}`, parameters: [{ name: "ontologyRid", in: "path", required: true, schema: { type: "string" } }], responses: { "200": { description: "Object page", content: { "application/json": { schema: { type: "object", properties: { data: { type: "array", items: { $ref: `#/components/schemas/${row.id}` } }, nextPageToken: { type: "string" } } } } } } } } };
		}
		return new Response(JSON.stringify({ openapi: "3.0.3", info: { title: "fossantir ontology API", version: "1.0.0" }, paths, components: { schemas } }), { headers: { "content-type": "application/octet-stream" } });
	},
} satisfies Service;
