import { kvGet, kvSet } from "../db";
import { markingsOf } from "../lib/markings-enforce";
import { byRid } from "../lib/store";
import { type Ctx, json, type Service } from "../router";
import { builderPipeline } from "./eddie";

const namespace = "pipeline-unmarking-settings";
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const error = () => json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound" }, 404);
const settings = async (ctx: Ctx, rid: string) => {
	if (!builderPipeline(rid)) return error();
	if (ctx.method === "GET") return json((await kvGet(namespace, rid)) ?? { enableUnmarkingInPipeline: false, requireReapproval: true });
	if (ctx.method !== "POST") return undefined;
	const body = await ctx.body();
	if (!record(body?.newSettings) || typeof body.newSettings.enableUnmarkingInPipeline !== "boolean" || typeof body.newSettings.requireReapproval !== "boolean") return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
	await kvSet(namespace, rid, body.newSettings);
	return json(body.newSettings);
};
const propagation = async (ctx: Ctx, rid: string) => {
	const body = await ctx.body();
	if (!record(body?.pipelineSnapshot)) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
	if (!builderPipeline(rid)) return error();
	const snapshot = body.pipelineSnapshot;
	const targets = Array.isArray(snapshot.targets) ? snapshot.targets : [];
	const transforms = new Map<string, Record<string, unknown>>();
	for (const transform of Array.isArray(snapshot.transforms) ? snapshot.transforms : [])
		if (record(transform) && typeof transform.id === "string") transforms.set(transform.id, transform);
	const result: Record<string, unknown> = {};
	const inputsForTargets: Record<string, unknown> = {};
	for (const target of targets) {
		if (!record(target) || typeof target.id !== "string") continue;
		const input = typeof target.input === "string" ? target.input : "";
		const sources = new Set<string>();
		const visited = new Set<string>();
		const visit = (ref: unknown) => {
			if (typeof ref !== "string" || visited.has(ref)) return;
			visited.add(ref);
			const transform = transforms.get(ref);
			if (!transform) { if (byRid(ref)) sources.add(ref); return; }
			visit(transform.input);
			visit(transform.left);
			visit(transform.right);
		};
		visit(input);
		const propagated = Object.fromEntries([...sources].map((source) => [source, markingsOf(source)]));
		const ids = [...new Set(Object.values(propagated).flat())];
		result[target.id] = { propagatedMarkings: propagated, groupPropagatedMarkings: {}, orgPropagatedMarkings: {}, orgGroupPropagatedMarkings: {}, resultingCbacMarkings: ids };
		inputsForTargets[target.id] = { connectedOnBuilderGraph: [...sources], inputsInheritedFromJobGrouping: [] };
	}
	return json({ markings: result, inputsForTargets });
};
const service = (prefix: string): Service => ({
	name: "pipeline-markings",
	prefix,
	async handle(ctx) {
		const match = ctx.path.slice(prefix.length).match(/^\/([^/]+)\/(settings|markings-propagation\/[^/]+)$/);
		if (!match) return undefined;
		const rid = decodeURIComponent(match[1]);
		if (match[2] === "settings") return settings(ctx, rid);
		return ctx.method === "POST" ? propagation(ctx, rid) : undefined;
	},
});
export const pipelineMarkings = service("/eddie/api/pipelines-v2/markings");
export const aiFdePipelineMarkings = service("/ai-fde/api/pipelines-v2/markings");
export default pipelineMarkings;
