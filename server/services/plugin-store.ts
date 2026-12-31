import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { flush, resources } from "../lib/store";
import { json, type Service } from "../router";

type Plugin = { id: string; name: string; agentIds: string[]; migratedResourceRid?: string; parentRid?: string | null; [key: string]: unknown };
type Plugins = Record<string, Plugin>;
const prefix = "/magritte-coordinator/api/plugin-store";
const namespace = "magritte-plugins";
const read = async () => (await kvGet<Plugins>(namespace, "plugins")) ?? {};
const save = (plugins: Plugins) => kvSet(namespace, "plugins", plugins);
const find = (plugins: Plugins, id: string) => Object.hasOwn(plugins, id) ? plugins[id] : undefined;
const missing = (pluginId: string) => resourceNotFound("PluginStore:PluginNotFound", { pluginId });

const mutate = async <T>(change: (plugins: Plugins) => Promise<T>) => {
	await migrate();
	return transaction(async () => {
		await pg`select pg_advisory_xact_lock(hashtext(${namespace}), hashtext('plugins'))`;
		return change(await read());
	});
};

export default {
	name: "plugin-store",
	prefix,
	async handle({ path, method, body }) {
		const rest = path.slice(prefix.length);
		if (method === "POST" && rest === "/plugin/metadata") {
			const input = await body();
			const ids: unknown = Array.isArray(input) ? input : input?.pluginIds;
			if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string")) return invalidArgument();
			const plugins = await read();
			return json(Object.fromEntries(ids.flatMap((id: string) => {
				const plugin = find(plugins, id);
				return plugin ? [[id, plugin]] : [];
			})));
		}
		if (method === "GET") {
			if (rest === "/plugins") return json(await read());
			if (rest === "/plugins/rids") return json(Object.keys(await read()));
			if (rest === "/plugin/migration/status") {
				return json(Object.fromEntries(Object.values(await read()).map((plugin) => [plugin.id, plugin.migratedResourceRid ? { type: "migrated", migrated: { resourceRid: plugin.migratedResourceRid } } : { type: "notMigrated", notMigrated: {} }])));
			}
			const assigned = /^\/plugins\/agent\/([^/]+)$/.exec(rest);
			if (assigned) {
				const agentId = decodeURIComponent(assigned[1]);
				return json(Object.fromEntries(Object.values(await read()).filter((plugin) => plugin.agentIds.includes(agentId)).map((plugin) => [plugin.id, plugin])));
			}
			const agents = /^\/plugin\/([^/]+)\/agents$/.exec(rest);
			if (agents) {
				const id = decodeURIComponent(agents[1]);
				const plugin = find(await read(), id);
				return plugin ? json(plugin.agentIds) : missing(id);
			}
		}
		const assignment = /^\/plugin\/([^/]+)\/agent\/([^/]+)$/.exec(rest);
		if (method === "DELETE" && assignment) {
			if (!currentUser().isAdmin) return permissionDenied();
			const id = decodeURIComponent(assignment[1]);
			const agentId = decodeURIComponent(assignment[2]);
			return mutate(async (plugins) => {
				const plugin = find(plugins, id);
				if (!plugin) return missing(id);
				plugin.agentIds = plugin.agentIds.filter((agent) => agent !== agentId);
				await save(plugins);
				return json({});
			});
		}
		const migration = /^\/plugin\/([^/]+)\/migrate$/.exec(rest);
		if (method === "PUT" && migration) {
			if (!currentUser().isAdmin) return permissionDenied();
			const id = decodeURIComponent(migration[1]);
			const parent: unknown = (await body())?.parentRid;
			if (parent != null && typeof parent !== "string") return invalidArgument();
			const plugin = await mutate(async (plugins) => {
				const plugin = find(plugins, id);
				if (!plugin || plugin.migratedResourceRid) return plugin;
				plugin.migratedResourceRid = `ri.compass.main.connection.${crypto.randomUUID()}`;
				plugin.parentRid = parent ?? null;
				await save(plugins);
				return plugin;
			});
			const resourceRid = plugin?.migratedResourceRid;
			if (!resourceRid) return missing(id);
			if (!resources.some((resource) => resource.rid === resourceRid)) {
				const timestamp = new Date().toISOString();
				resources.push({ rid: resourceRid, name: plugin.name, type: "connection", parent: plugin.parentRid ?? null, createdBy: currentUser().id, createdAt: timestamp, updatedAt: timestamp });
			}
			await flush();
			return json({ pluginId: id, resourceRid });
		}
		const removal = /^\/plugin\/([^/]+)$/.exec(rest);
		if (method === "DELETE" && removal) {
			if (!currentUser().isAdmin) return permissionDenied();
			const id = decodeURIComponent(removal[1]);
			return mutate(async (plugins) => {
				const deleted = find(plugins, id);
				if (deleted) {
					delete plugins[id];
					await save(plugins);
				}
				return json({ deleted: deleted ?? null });
			});
		}
		return undefined;
	},
} satisfies Service;
