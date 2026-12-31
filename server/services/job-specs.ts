import { persistentMap } from "../lib/persistent-state";
import { currentUser } from "../lib/current-user";
import { authorize, READ, requireWrite, writableSet } from "../lib/access";
import { json, type Ctx } from "../router";

type Spec = Record<string, unknown>;
type Entry = { spec: Spec; branch: string; historical: boolean; updatedAt: string; updatedBy: string };
const { map: specs, save } = await persistentMap<string, Entry>("build2", "job-specs");
const { map: history, save: saveHistory } = await persistentMap<string, Entry>("build2", "job-spec-history");
const list = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
const requests = (input: unknown): Spec[] => {
	const values = Array.isArray(input) ? input : (input as { putJobSpecRequests?: unknown } | null)?.putJobSpecRequests;
	return Array.isArray(values) ? values.filter((value): value is Spec => !!value && typeof value === "object") : [];
};
const locators = (spec: Spec, field: "inputSpecs" | "outputSpecs") =>
	(Array.isArray(spec[field]) ? spec[field] as Array<{ datasetLocator?: { datasetRid?: string } }> : [])
		.flatMap((value) => typeof value?.datasetLocator?.datasetRid === "string" ? [value.datasetLocator.datasetRid] : []);
const datasetRids = (spec: Spec) => [...locators(spec, "inputSpecs"), ...locators(spec, "outputSpecs")];
const shape = (rid: string, entry: Entry) => ({ ...entry.spec, rid, branch: entry.branch });
const all = (fallback: () => Spec[]) => [
	...[...specs.entries()].map(([rid, entry]) => ({ rid, ...entry, spec: shape(rid, entry) })),
	...fallback().map((spec) => ({ rid: String(spec.rid), branch: String(spec.branch ?? "master"), historical: false, spec })),
];
const existing = (rid: string, fallback: () => Spec[]) => all(fallback).find((entry) => entry.rid === rid);
const missing = (rid: string) => json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound", errorInstanceId: crypto.randomUUID(), parameters: { rid } }, 404);
const empty = () => new Response(null, { status: 204 });
export const readable = async (spec: Spec) => {
	for (const rid of datasetRids(spec)) if (!(await authorize(rid, READ)).allowed) return false;
	return true;
};
const visibleEntry = async <T extends { spec: Spec }>(entry: T | undefined) =>
	entry && (await readable(entry.spec)) ? entry : undefined;

export const storedJobSpec = async (datasetRid: string, branch?: string) => {
	const candidates = [...specs.entries()]
		.filter(([, entry]) => !entry.historical && (!branch || entry.branch === branch) && locators(entry.spec, "outputSpecs").includes(datasetRid))
		.sort(([, left], [, right]) => right.updatedAt.localeCompare(left.updatedAt));
	const [latest] = candidates;
	if (!latest) return undefined;
	const [rid, entry] = latest;
	return (await readable(entry.spec)) ? { jobSpec: shape(rid, entry), branch: entry.branch } : undefined;
};

export const storedJobSpecs = async (datasetRid: string) => {
	const branches = new Set([...specs.values()].filter((entry) => locators(entry.spec, "outputSpecs").includes(datasetRid)).map((entry) => entry.branch));
	const found = await Promise.all([...branches].map((branch) => storedJobSpec(datasetRid, branch)));
	return found.filter((item) => item !== undefined);
};

export const handleJobSpecs = async (ctx: Ctx, fallback: () => Spec[]): Promise<Response | undefined> => {
	const { path, method, body } = ctx;
	const parts = path.slice("/build2/api/jobspecs".length).split("/").filter(Boolean).map(decodeURIComponent);
	const [a, b, c] = parts;
	if (method === "POST" && ["put-jobspecs", "put-jobspecs2", "put-jobspecs-on-behalf-of", "put-historical-jobspec"].includes(a ?? "")) {
		const input = requests(await body());
		const replacing = input.flatMap((spec) =>
			typeof spec.rid === "string" ? datasetRids(specs.get(spec.rid)?.spec ?? history.get(spec.rid)?.spec ?? {}) : []);
		await requireWrite(...input.flatMap(datasetRids), ...replacing);
		const delegate = ctx.req.headers.get("On-Behalf-Of");
		const updatedBy = delegate && currentUser().isAdmin ? delegate : currentUser().id;
		const rids: string[] = [];
		for (const spec of input) {
			const rid = typeof spec.rid === "string" ? spec.rid : `ri.foundry.main.job-spec.${crypto.randomUUID()}`;
			const branch = typeof spec.branch === "string" ? spec.branch : "master";
			const entry = { spec: { ...spec, rid }, branch, historical: a === "put-historical-jobspec", updatedAt: new Date().toISOString(), updatedBy };
			history.set(rid, entry);
			if (!entry.historical) {
				const outputs = new Set(locators(spec, "outputSpecs"));
				for (const [other, previous] of specs) {
					const produced = locators(previous.spec, "outputSpecs");
					if (other !== rid && previous.branch === branch && produced.length && produced.every((output) => outputs.has(output))) specs.delete(other);
				}
				specs.set(rid, entry);
			}
			rids.push(rid);
		}
		await saveHistory();
		if (a !== "put-historical-jobspec") await save();
		return a === "put-jobspecs2" ? json(rids) : empty();
	}
	if (method === "POST" && (a === "remove-jobspecs" || a === "remove-jobspecs2")) {
		const input = await body();
		const rids = list(input?.jobSpecRids ?? input);
		await requireWrite(...rids.flatMap((rid) => datasetRids(specs.get(rid)?.spec ?? {})));
		for (const rid of rids) specs.delete(rid);
		await save();
		return empty();
	}
	if (method === "GET" && a === "get-historical-jobspec" && b && parts.length === 2) {
		const entry = await visibleEntry(history.get(b));
		return entry ? json(shape(b, entry)) : undefined;
	}
	if (method === "GET" && a && parts.length === 1) {
		const entry = await visibleEntry(existing(a, fallback));
		return entry ? json(entry.spec) : missing(a);
	}
	if (method === "POST" && ["get-jobspecs", "get-historical-jobspecs"].includes(a ?? "")) {
		const input = await body();
		const found = await Promise.all(list(input?.jobSpecRids ?? input).map(async (rid) => {
			const entry = await visibleEntry(a === "get-historical-jobspecs" ? (history.get(rid) ?? existing(rid, fallback)) : existing(rid, fallback));
			return entry ? ([[rid, entry.spec]] as [string, Spec][]) : [];
		}));
		return json(Object.fromEntries(found.flat()));
	}
	if (method === "POST" && ["can-edit-jobspecs-with-workers", "can-put-jobspecs", "can-remove-jobspecs"].includes(a ?? "")) {
		const input = await body();
		const rids = list(input?.jobSpecRids);
		const canWrite = await writableSet(rids.flatMap((rid) => datasetRids(existing(rid, fallback)?.spec ?? {})));
		return json(Object.fromEntries(rids.map((rid) => {
			const entry = existing(rid, fallback);
			const targets = entry ? datasetRids(entry.spec) : [];
			return [rid, !!entry && targets.every((target) => canWrite.has(target))];
		})));
	}
	if (method === "POST" && a === "branches" && ["connecting-jobspecs", "connecting-jobspec-nodes", "downstream-jobspecs-nodes", "upstream-jobspec-nodes"].includes(c ?? "")) {
		const input = await body();
		const seeds = list(input?.datasetRids);
		const branch = b ?? "master";
		const permitted = await Promise.all(all(fallback).map((entry) => visibleEntry(entry)));
		const entries = permitted.filter((entry) => !!entry && entry.branch === branch && !entry.historical);
		const ignored = new Set(list(input?.datasetRidsToIgnore));
		const walk = (roots: string[], downstream: boolean, depth: number) => {
			const selected = new Set<string>();
			const visited = new Set(roots);
			let frontier = roots;
			for (let level = 0; frontier.length && level < depth; level++) {
				const next: string[] = [];
				for (const entry of entries) {
					const inputs = locators(entry.spec, "inputSpecs");
					const outputs = locators(entry.spec, "outputSpecs");
					if (!frontier.some((rid) => (downstream ? inputs : outputs).includes(rid))) continue;
					if (outputs.some((rid) => ignored.has(rid))) continue;
					selected.add(entry.rid);
					for (const rid of downstream ? outputs : inputs) {
						if (visited.has(rid) || ignored.has(rid)) continue;
						visited.add(rid);
						next.push(rid);
					}
				}
				frontier = next;
			}
			return selected;
		};
		const depth = Number.isFinite(input?.depth) ? Math.max(0, Math.min(entries.length + 1, Number(input.depth))) : entries.length + 1;
		const connecting = c === "connecting-jobspecs" || c === "connecting-jobspec-nodes";
		const downstream = walk(list(input?.sourceDatasetRids).length ? list(input.sourceDatasetRids) : seeds, true, depth);
		const upstream = walk(list(input?.targetDatasetRids).length ? list(input.targetDatasetRids) : seeds, false, depth);
		const matching = entries.filter((entry) => connecting ? downstream.has(entry.rid) && upstream.has(entry.rid) : (c === "downstream-jobspecs-nodes" ? downstream : upstream).has(entry.rid));
		return json(c === "connecting-jobspecs" ? matching.map((entry) => ({ jobSpec: entry.spec, branch })) : matching.map((entry) => ({ rid: entry.rid, jobSpecRid: entry.rid, datasetRid: locators(entry.spec, "outputSpecs")[0], branch })));
	}
	return undefined;
};
