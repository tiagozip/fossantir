import { kvGet, kvSet, migrate } from "../db";
import { invalidArgument, permissionDenied } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { json, type Service } from "../router";

const prefix = "/ai-fde/api/configuration";
const configs = new Map([
	["aggregation-ingest", "aggregationIngestConfig"],
	["hierarchy", "hierarchyConfig"],
	["materiel-taxonomies", "materielTaxonomiesConfig"],
	["namespace", "namespaceConfig"],
	["promoted-hierarchies", "promotedHierarchiesConfig"],
]);
const store = "nexus-configuration";
const record = (value: unknown): value is Record<string, unknown> =>
	value !== null && typeof value === "object" && !Array.isArray(value);
const key = (scope: string, name: string) => JSON.stringify([scope, name]);

export default {
	name: "nexus-configuration",
	prefix,
	async handle({ path, method, body }) {
		if (method !== "PUT") return;
		const rest = path.slice(prefix.length);
		const operation = /^\/(get|set)-([a-z-]+)-config$/.exec(rest);
		const name = configs.get(operation?.[2] ?? "");
		if (!name && rest !== "/resolve-config") return;
		const input = await body();
		if (!record(input)) return invalidArgument();
		const scope = input.namespaceRid ?? enrollmentRid;
		if (typeof scope !== "string" || scope.length === 0)
			return invalidArgument();
		const read = (field: string) => kvGet(store, key(scope, field));
		if (!name) {
			const resolved = await Promise.all(
				Array.from(configs.values(), async (field) => [
					field,
				(await read(field)) ??
						(scope === enrollmentRid
							? {}
							: (await kvGet(store, key(enrollmentRid, field))) ?? {}),
				]),
			);
			return json(Object.fromEntries(resolved));
		}
		if (operation?.[1] === "get") return json((await read(name)) ?? {});
		if (!currentUser().isAdmin) return permissionDenied();
		const { namespaceRid: _, ...inline } = input;
		const value = input[name] ?? input.config ?? inline;
		if (!record(value)) return invalidArgument();
		await migrate();
		await kvSet(store, key(scope, name), value);
		return new Response(null, { status: 204 });
	},
} satisfies Service;
