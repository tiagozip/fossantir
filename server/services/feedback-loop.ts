import { kvGet, kvSet, migrate, pg } from "../db";
import { authorize, deniedResponse, READ, WRITE } from "../lib/access";
import { conflict, invalidArgument, resourceNotFound } from "../lib/conjure";
import { json, type Service } from "../router";

type Definition = { executionTargets: { locator: unknown }[] };
type Entry = { feedbackLoop: Definition & { rid: string; name: string; parentRid: string }; version: number };
type Input = { rid?: string; rids?: string[]; feedbackLoopRid?: string; feedbackLoopRids?: string[]; name?: string; parentRid?: string; feedbackLoop?: Definition; target?: unknown; version?: number };
const prefix = "/foundry-evals/api/feedback-loop";
const namespace = "feedback-loop";
const read = (rid: string) => kvGet<Entry>(namespace, rid);
const valid = (value: Definition | undefined): value is Definition =>
	Array.isArray(value?.executionTargets) && value.executionTargets.every((target) => target?.locator != null);
const visible = async (entry: Entry, operation: string) => (await authorize(entry.feedbackLoop.parentRid, operation)).allowed;
const visibleOnly = async (entries: Entry[]) => {
	const kept: Entry[] = [];
	for (const entry of entries) if (await visible(entry, READ)) kept.push(entry);
	return kept;
};
const success = (entry: Entry) => json({ type: "success", success: entry });
const configurationFailure = () => json({
	type: "failure",
	failure: { configErrors: [{ type: "generic", generic: { errorCode: "INVALID_ARGUMENT", message: "Each execution target needs a locator" } }] },
});

export default {
	name: namespace,
	prefix,
	async handle({ method, path, body }) {
		if (method !== "PUT") return undefined;
		const action = path.slice(prefix.length + 1);
		const input: Input = (await body()) ?? {};
		const rid = input.feedbackLoopRid ?? input.rid;
		if (action === "create") {
			if (typeof input.parentRid !== "string" || !input.parentRid || typeof input.name !== "string" || !input.name.trim()) return invalidArgument();
			if (!valid(input.feedbackLoop)) return configurationFailure();
			const parent = await authorize(input.parentRid, WRITE);
			if (!parent.allowed) return deniedResponse(parent);
			const rid = `ri.foundry-evals.main.feedback-loop.${crypto.randomUUID()}`;
			const entry: Entry = { feedbackLoop: { ...input.feedbackLoop, rid, name: input.name, parentRid: input.parentRid }, version: 1 };
			await migrate();
			await kvSet(namespace, rid, entry);
			return success(entry);
		}
		if (action === "get" || action === "update") {
			if (!rid || typeof rid !== "string") return invalidArgument();
			const previous = await read(rid);
			if (!previous) return resourceNotFound(undefined, { rid });
			const decision = await authorize(previous.feedbackLoop.parentRid, action === "get" ? READ : WRITE);
			if (!decision.allowed) return deniedResponse(decision);
			if (action === "get") return json(previous);
			if (!valid(input.feedbackLoop)) return configurationFailure();
			if (input.name !== undefined && (typeof input.name !== "string" || !input.name.trim())) return invalidArgument();
			if (input.version !== undefined && input.version !== previous.version) return conflict(undefined, { rid });
			const { parentRid, name } = previous.feedbackLoop;
			const entry = { feedbackLoop: { ...input.feedbackLoop, rid, parentRid, name: input.name ?? name }, version: previous.version + 1 };
			const updated = await pg`update kv set value = ${entry}, updated_at = now()
				where namespace = ${namespace} and key = ${rid} and (value->>'version')::int = ${previous.version}
				returning key`;
			return updated.length ? success(entry) : conflict(undefined, { rid });
		}
		if (action === "batch-get") {
			const ids = input.feedbackLoopRids ?? input.rids;
			if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string")) return invalidArgument();
			await migrate();
			const rows: { value: Entry }[] = await pg`select kv.value from unnest(${pg.array([...new Set(ids)], "TEXT")}::text[]) with ordinality as requested(rid, position)
				join kv on kv.namespace = ${namespace} and kv.key = requested.rid order by requested.position`;
			return json({ feedbackLoops: await visibleOnly(rows.map(({ value }) => value)) });
		}
		if (action === "get-for-target") {
			if (!input.target) return invalidArgument();
			await migrate();
			const rows: { value: Entry }[] = await pg`select value from kv where namespace = ${namespace} and exists (
				select 1 from jsonb_array_elements(value #> '{feedbackLoop,executionTargets}') as targets(target)
				where target -> 'locator' = ${JSON.stringify(input.target)}::text::jsonb
			) order by key`;
			return json({ feedbackLoops: await visibleOnly(rows.map(({ value }) => value)) });
		}
		return undefined;
	},
} satisfies Service;
