import { permissionDenied } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { persistentMap } from "../lib/persistent-state";
import { type Ctx, json, type Service } from "../router";
import { saveSources, sources } from "./magritte-coordinator";

const prefix = "/magritte-coordinator/api/cloud-migration-v2";
type Migration = { sourceId: string; representativeAgentId: string; egressPolicies: unknown[]; driver: unknown; certificates: unknown; migratedAt: string; originalAgents: string[] };
const { map: migrations, save } = await persistentMap<string, Migration>("magritte-coordinator", "cloud-migrations");
const owns = (source: { createdBy: string }) => currentUser().isAdmin || source.createdBy === currentUser().id;
const missing = (sourceId: string) => json({ errorCode: "NOT_FOUND", errorName: "MagritteSourceStore:SourceNotFound", parameters: { sourceRid: sourceId } }, 404);

export default {
	name: "cloud-migration-v2",
	prefix,
	async handle(ctx: Ctx) {
		const rest = ctx.path.slice(prefix.length);
		if (rest === "/migrate-source" && ctx.method === "POST") {
			const input = await ctx.body();
			const source = sources.find((item) => item.rid === input?.sourceId);
			if (!source) return missing(String(input?.sourceId ?? ""));
			if (!owns(source)) return permissionDenied();
			if (typeof input.representativeAgentId !== "string" || !input.representativeAgentId) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
			if (migrations.has(source.rid)) return json({ errorCode: "CONFLICT", errorName: "Default:Conflict" }, 409);
			if (!source.agentRids.includes(input.representativeAgentId)) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
			const migration: Migration = {
				sourceId: source.rid, representativeAgentId: input.representativeAgentId,
				egressPolicies: Array.isArray(input.egressPolicies) ? input.egressPolicies : [], driver: input.driver ?? null,
				certificates: input.certificates ?? null, migratedAt: new Date().toISOString(), originalAgents: source.agentRids,
			};
			migrations.set(source.rid, migration);
			source.agentRids = [];
			source.updatedAt = migration.migratedAt;
			await Promise.all([save(), saveSources()]);
			return json({ sourceId: source.rid, migrationStatus: "MIGRATED", representativeAgentId: migration.representativeAgentId });
		}
		const match = /^\/(source-migration-info|revert-source-migration)\/([^/]+)$/.exec(rest);
		if (!match || ctx.method !== "POST") return undefined;
		const sourceId = decodeURIComponent(match[2]);
		const source = sources.find((item) => item.rid === sourceId);
		if (!source) return missing(sourceId);
		if (!owns(source)) return permissionDenied();
		const migration = migrations.get(sourceId);
		if (match[1] === "source-migration-info") return json({ sourceId, migrationStatus: migration ? "MIGRATED" : "NOT_MIGRATED", migration: migration ? { ...migration, originalAgents: undefined } : null });
		if (!migration) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
		source.agentRids = migration.originalAgents;
		source.updatedAt = new Date().toISOString();
		migrations.delete(sourceId);
		await Promise.all([save(), saveSources()]);
		return json({ sourceId, migrationStatus: "NOT_MIGRATED", representativeAgentId: migration.representativeAgentId });
	},
} satisfies Service;
