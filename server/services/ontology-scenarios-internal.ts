import { pg, transaction } from "../db";
import { conflict, invalidArgument } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";
import actions, { scenarios } from "./actions";

const prefix = "/ai-fde/api/internal/scenarios";
type Draft = { scenarioRid?: string; base?: unknown; rid?: string };
class ScenarioExists extends Error {}

const create = async (drafts: (Draft | string)[]) => {
	const entries = drafts.map((draft) => ({
		scenarioRid: typeof draft === "string" ? draft : draft?.scenarioRid ?? draft?.rid ?? "",
		base: typeof draft === "object" ? draft?.base : undefined,
		createdBy: currentUser().id,
		createdAt: new Date().toISOString(),
		status: "AVAILABLE",
		actionRids: [] as string[],
	}));
	if (entries.some(({ scenarioRid }) => typeof scenarioRid !== "string" || !scenarioRid)) {
		return invalidArgument("Default:InvalidArgument", { message: "scenarioRid is required" });
	}
	try {
		await transaction(async () => {
			for (const entry of entries) {
				const inserted = await pg`insert into action_scenarios (scenario_rid, created_by, created_at, status, base)
					values (${entry.scenarioRid}, ${entry.createdBy}, ${entry.createdAt}, ${entry.status}, ${(entry.base ?? null) as object | null})
					on conflict (scenario_rid) do nothing returning scenario_rid`;
				if (!inserted.length) throw new ScenarioExists(entry.scenarioRid);
			}
		});
	} catch (error) {
		if (error instanceof ScenarioExists) return conflict("Default:Conflict", { scenarioRid: error.message });
		throw error;
	}
	for (const entry of entries) scenarios.set(entry.scenarioRid, entry);
	return entries;
};

export default {
	name: "ontology-scenarios-internal",
	prefix,
	handle: async (ctx) => {
		if (ctx.method !== "POST") return undefined;
		const rest = ctx.path.slice(prefix.length);
		const input = await ctx.body();
		if (rest === "/create-scenario-with-preallocated-rid") {
			const result = await create([input]);
			return result instanceof Response ? result : json({ scenarioRid: result[0].scenarioRid });
		}
		if (rest === "/create-scenarios-with-preallocated-rid-and-resolve") {
			const requested = input?.scenarios ?? input?.scenarioRids ?? [];
			if (!Array.isArray(requested)) return invalidArgument();
			const result = await create(requested);
			if (result instanceof Response) return result;
			const forks = Object.fromEntries(result.map(({ scenarioRid, actionRids }) => [scenarioRid, { scenarioRid, actionRids, editedEntityTypes: [] }]));
			return json({ scenarios: forks, forks });
		}
		if (rest === "/delete-scenarios-metadata") {
			const rids = input?.scenarioRids ?? [];
			if (!Array.isArray(rids) || !rids.every((rid) => typeof rid === "string")) return invalidArgument();
			const caller = currentUser();
			const deleted = caller.isAdmin
				? await pg`delete from action_scenarios where scenario_rid in (select jsonb_array_elements_text(${rids as object}::jsonb)) returning scenario_rid`
				: await pg`delete from action_scenarios where scenario_rid in (select jsonb_array_elements_text(${rids as object}::jsonb)) and created_by = ${caller.id} returning scenario_rid`;
			for (const row of deleted) scenarios.delete(row.scenario_rid);
			return json({ deletedScenarioRids: deleted.map((row) => row.scenario_rid) });
		}
		if (rest === "/resolve-scenario-forks") return actions.handle({ ...ctx, path: "/actions/api/scenarios/resolve-scenario-forks" });
		return undefined;
	},
} satisfies Service;
