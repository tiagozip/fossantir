import { kvGet, pg } from "../db";
import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { byRid } from "../lib/store";
import { markingsOf } from "../lib/markings-enforce";
import { json, type Service } from "../router";
import { magritteSourceOf } from "./magritte-coordinator";

type State = { isEnabled: boolean; isEnabledWithoutMarkingsValidation: boolean; markingsAllowedForExport: string[] };
const namespace = "export-control";
const prefix = "/magritte-coordinator/api/export-control";
const defaultState = (): State => ({ isEnabled: false, isEnabledWithoutMarkingsValidation: false, markingsAllowedForExport: [] });
const stateOf = async (id: string): Promise<State> => (await kvGet<State>(namespace, id)) ?? defaultState();
const updateState = (id: string, change: (state: State) => State) => pg.begin(async (tx) => {
	await tx`insert into kv (namespace, key, value) values (${namespace}, ${id}, ${defaultState()}) on conflict (namespace, key) do nothing`;
	const [row] = await tx`select value from kv where namespace = ${namespace} and key = ${id} for update`;
	const state = change(row.value as State);
	await tx`update kv set value = ${state}, updated_at = now() where namespace = ${namespace} and key = ${id}`;
	return json(view(state));
});
const view = (state: State) => ({ ...state, markingsAllowedForExport: state.markingsAllowedForExport.map((id) => ({ id })) });
const idsOf = (input: unknown) => {
	const value = input as { markingIds?: unknown; markings?: unknown };
	const ids = Array.isArray(input) ? input : value?.markingIds ?? value?.markings;
	return Array.isArray(ids) && ids.every((id) => typeof id === "string") ? ids as string[] : undefined;
};

export default {
	name: namespace,
	prefix,
	async handle({ path, method, body }) {
		const relative = path.slice(prefix.length);
		if (relative === "/export-control/state/bulk" && method === "POST") {
			const input = await body();
			const ids = Array.isArray(input) ? input : input?.sourceIds ?? input?.sourceRids;
			if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string")) return invalidArgument();
			return json({ exportStates: Object.fromEntries(await Promise.all(ids.map(async (id) => [id, view(await stateOf(id))]))) });
		}
		if (relative === "/can-export-markings" && method === "POST") {
			const input = await body();
			if (typeof input.sourceRid !== "string" || typeof input.gatekeeperResource !== "string") return invalidArgument();
			if (!magritteSourceOf(input.sourceRid)) return resourceNotFound(undefined, { sourceId: input.sourceRid });
			if (!byRid(input.gatekeeperResource)) return resourceNotFound(undefined, { rid: input.gatekeeperResource });
			const state = await stateOf(input.sourceRid);
			const required = markingsOf(input.gatekeeperResource);
			return json({ canExport: state.isEnabled && (state.isEnabledWithoutMarkingsValidation || required.every((id) => state.markingsAllowedForExport.includes(id))) });
		}
		if (relative === "/create-hidden-resource" && method === "POST") {
			if (!currentUser().isAdmin) return permissionDenied();
			const input = await body();
			if (typeof input.sourceRid !== "string" || !magritteSourceOf(input.sourceRid)) return invalidArgument();
			const key = `hidden:${input.sourceRid}`;
			const rid = `ri.magritte.main.export.${crypto.randomUUID()}`;
			const rows = await pg`insert into kv (namespace, key, value) values (${namespace}, ${key}, ${{ rid, sourceRid: input.sourceRid }})
				on conflict (namespace, key) do update set value = kv.value returning value`;
			return json(rows[0].value.rid);
		}
		const match = /^\/(state|markings|v2\/markings)\/([^/]+)$/.exec(relative);
		if (!match) return undefined;
		const [, action, encodedId] = match;
		if (!((action === "state" && (method === "GET" || method === "POST")) || (action !== "state" && (method === "POST" || (method === "DELETE" && action === "markings"))))) return undefined;
		const sourceId = decodeURIComponent(encodedId);
		if (!magritteSourceOf(sourceId)) return resourceNotFound(undefined, { sourceId });
		if (method === "GET") return json(view(await stateOf(sourceId)));
		if (!currentUser().isAdmin) return permissionDenied();
		const input = await body();
		if (action === "state") {
			if (typeof input?.isEnabled !== "boolean" || (input.isEnabledWithoutMarkingsValidation !== undefined && typeof input.isEnabledWithoutMarkingsValidation !== "boolean")) return invalidArgument();
			return updateState(sourceId, (state) => ({ ...state, isEnabled: input.isEnabled, isEnabledWithoutMarkingsValidation: input.isEnabledWithoutMarkingsValidation ?? state.isEnabledWithoutMarkingsValidation }));
		}
		const ids = idsOf(input);
		if (!ids) return invalidArgument();
		return updateState(sourceId, (state) => ({
			...state,
			markingsAllowedForExport: method === "DELETE" ? state.markingsAllowedForExport.filter((id) => !ids.includes(id)) : action === "v2/markings" ? [...new Set(ids)] : [...new Set([...state.markingsAllowedForExport, ...ids])],
		}));
	},
} satisfies Service;
