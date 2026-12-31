import { kvGet, kvSet, migrate, pg } from "../db";
import { conjureErrorResponse } from "../lib/conjure";
import { type Ctx, json } from "../router";

type Entry = Record<string, unknown>;
type Projection = Entry & { projectionId: string; projectionDatasetRid: string; enabled: boolean };
type Friend = { sourceColumnId: string; friendColumnId: string };
const object = (value: unknown): Entry => value && typeof value === "object" && !Array.isArray(value) ? value as Entry : {};
const text = (value: unknown) => typeof value === "string" && value ? value : undefined;
const key = (...parts: string[]) => JSON.stringify(parts);
const read = <T = Entry>(kind: string, ...parts: string[]) => kvGet<T>(`noho-${kind}`, key(...parts));
const save = async (kind: string, parts: string[], value: unknown) => {
	await migrate();
	await kvSet(`noho-${kind}`, key(...parts), value);
};
const remove = async (kind: string, ...parts: string[]) => {
	await migrate();
	await pg`delete from kv where namespace = ${`noho-${kind}`} and key = ${key(...parts)}`;
};
const list = async <T = Entry>(kind: string, dataset: string) => {
	await migrate();
	const rows = await pg`select value from kv where namespace = ${`noho-${kind}`} and starts_with(key, ${`[${JSON.stringify(dataset)},`}) order by key`;
	return rows.map((row) => row.value as T);
};
const projection = (dataset: string, id: string) => read<Projection>("projection", dataset, id);
const projections = async (dataset: string) => ({ projections: (await list<Projection>("projection", dataset)).map((p) => ({ projectionId: p.projectionId, projection: p })) });
const committed = async (dataset: string) => {
	await migrate();
	return pg`select rid, branch_id from transactions where dataset_rid = ${dataset} and status = 'COMMITTED' order by seq`;
};
const resources = async (dataset: string) => ({ resources: (await committed(dataset)).map((row) => row.rid) });
const create = async (dataset: string, input: Entry) => {
	const projectionId = text(input.projectionId) ?? crypto.randomUUID();
	const description = object(input.projectionDefinition);
	const optimized = object(description.type);
	const columns = description.includedColumns ?? { type: "all", all: {} };
	const join = object(optimized.optimizedForJoin);
	const physicalDefinition = optimized?.type === "optimizedForJoin" && join
		? { type: "sortedBucketedParquet", sortedBucketedParquet: { columns, bucketing: { columns: join.joinColumns, numBuckets: join.numBuckets }, sorting: { columns: join.joinColumns } } }
		: { type: "sortedSoho", sortedSoho: { columns, sort: { columns: object(optimized.optimizedForFilter).lookupColumns ?? [] } } };
	const value = { ...input, projectionId, definition: input.definition ?? physicalDefinition, description: input.projectionDefinition ?? input.description, projectionDatasetRid: text(input.projectionDatasetRid) ?? `ri.foundry.main.dataset.${projectionId}`, enabled: true };
	await save("projection", [dataset, projectionId], value);
	return json(value);
};

export const handleNoho = async (ctx: Ctx): Promise<Response | undefined> => {
	const path = ctx.path.replace(/^\/soho-service\/api/, "");
	if (!path.startsWith("/noho/")) return undefined;
	const segments = path.split("/").slice(2).map(decodeURIComponent);
	const [dataset, area, id, action, branch, last, extra] = segments;
	const method = ctx.method;
	const body = async () => object(await ctx.body());
	if (segments.some((segment) => !segment) || segments.length > 7) return undefined;
	if (dataset === "projections" && area === "batch-get" && method === "POST") {
		const request = await body();
		const ids = request.datasetRids ?? [];
		if (!Array.isArray(ids) || !ids.every((rid) => typeof rid === "string")) return conjureErrorResponse("INVALID_ARGUMENT");
		const projectionsByDataset = Object.fromEntries(await Promise.all(ids.map(async (rid: string) => [rid, await projections(rid)])));
		return json({ projectionsByDataset, projections: projectionsByDataset });
	}
	if (dataset === "projections" && area === "lost" && method === "POST") {
		const request = await body();
		const builds = request.projections ?? request.builds ?? [];
		if (!Array.isArray(builds)) return conjureErrorResponse("INVALID_ARGUMENT");
		const lost = [];
		for (const item of builds.map(object)) {
			const rid = text(item.datasetRid ?? item.dataset);
			const pid = text(item.projectionId);
			if (!rid || !pid) continue;
			const coordinates = [rid, pid, text(item.branch) ?? "master"];
			const previous = await read("build", ...coordinates);
			if (!previous) continue;
			await save("build", coordinates, { ...previous, status: "LOST" });
			lost.push(coordinates);
		}
		return json({ lost: lost.length });
	}
	if (dataset === "buildState" && id) {
		if (method === "POST") { const value = await body(); await save("transaction", [area, id], value); return json(value); }
		if (method === "GET") return json((await read("transaction", area, id)) ?? null);
	}
	if (dataset === "builds" && id === "availableResources" && method === "GET") return json(await resources(area));
	if (area === "friend-columns") {
		if (!id && method === "GET") {
			const friendColumns: Record<string, string[]> = Object.create(null);
			for (const { sourceColumnId, friendColumnId } of await list<Friend>("friends", dataset)) {
				friendColumns[sourceColumnId] ??= [];
				friendColumns[sourceColumnId].push(friendColumnId);
			}
			return json({ friendColumns });
		}
		if (id && action) {
			if (method === "POST") { const value = { sourceColumnId: id, friendColumnId: action }; await save("friends", [dataset, id, action], value); return json(value); }
			if (method === "DELETE") { await remove("friends", dataset, id, action); return json(null); }
		}
		if (id && !action && method === "DELETE") {
			await migrate();
			await pg`delete from kv where namespace = 'noho-friends' and starts_with(key, ${`[${JSON.stringify(dataset)},${JSON.stringify(id)},`})`;
			return json(null);
		}
	}
	if (area !== "projections" && area !== "projections2" && area !== "projections3") return undefined;
	if ((area === "projections2" || area === "projections3" || area === "projections") && !id) {
		if (method === "GET") return json(await projections(dataset));
		if (method === "POST" && area !== "projections2") return create(dataset, await body());
	}
	if (area === "projections" && id === "highLevel" && !action && method === "POST") return create(dataset, await body());
	if (id === "update" && method === "PUT") {
		const input = await body();
		const pid = text(input.projectionId);
		if (!pid) return conjureErrorResponse("INVALID_ARGUMENT");
		const current = await projection(dataset, pid);
		if (!current) return conjureErrorResponse("NOT_FOUND");
		const value = { ...current, ...input };
		await save("projection", [dataset, pid], value);
		return json(value);
	}
	if (id === "freshness" && action && method === "GET") {
		const ids = ctx.url.searchParams.getAll("projectionIds").flatMap((v) => v.split(",")).filter(Boolean);
		const refBranch = ctx.url.searchParams.get("branch") ?? action;
		const buildStatuses = Object.fromEntries(await Promise.all(ids.map(async (pid) => {
			const build = await read("build", dataset, pid, refBranch);
			return [pid, build ? { ...build, record: build.status === "SUCCEEDED" ? { type: "complete", complete: {} } : { type: "partial", partial: { currentProgress: { type: "unknown" } } } } : null];
		})));
		const view = (await committed(dataset)).filter((row) => row.branch_id === refBranch);
		const result = Object.fromEntries(ids.map((pid) => {
			const build = buildStatuses[pid];
			const index = view.findIndex((row) => row.rid === (build?.canonicalTransactionRid ?? build?.transactionRid));
			return [pid, build?.status === "SUCCEEDED" ? { type: "built", built: { uncoveredTransactions: view.length - index - 1 } } : { type: "unbuilt", unbuilt: {} }];
		}));
		return json({ buildStatuses, result });
	}
	if (!id) return undefined;
	const current = await projection(dataset, id);
	if ((area === "projections3" || area === "projections") && !action) {
		if (method === "GET") return current ? json(current) : conjureErrorResponse("NOT_FOUND");
		if (method === "DELETE" && area === "projections") {
			await pg`delete from kv where namespace in ('noho-projection', 'noho-compaction', 'noho-build', 'noho-mapping', 'noho-pending-mapping') and (key = ${key(dataset, id)} or starts_with(key, ${`${key(dataset, id).slice(0, -1)},`}))`;
			return json({ deleted: id });
		}
	}
	if (!current) return conjureErrorResponse("NOT_FOUND");
	if (action === "availableResources" && !branch && method === "GET") return json(await resources(current.projectionDatasetRid));
	if (action === "status" && method === "GET") {
		const builds = await list("build", dataset);
		return json({ enabled: current?.enabled ?? false, builds: builds.filter((b) => b.projectionId === id) });
	}
	if ((action === "enable" || action === "disable") && method === "POST") {
		const value = { ...current, enabled: action === "enable", disabledReason: action === "disable" ? await body() : null };
		await save("projection", [dataset, id], value);
		return json(value);
	}
	if (action === "updateProjectionDatasetRid" && method === "PUT") {
		const input: unknown = await ctx.body();
		const valueBody = object(input);
		const rid = text(input) ?? text(valueBody.projectionDatasetRid ?? valueBody.datasetRid);
		if (typeof rid !== "string" || !rid) return conjureErrorResponse("INVALID_ARGUMENT");
		const value = { ...current, projectionDatasetRid: rid };
		await save("projection", [dataset, id], value);
		return json(value);
	}
	if (action === "builds" && branch) {
		if (method === "DELETE") { await remove("build", dataset, id, branch); return json(null); }
		if (method === "POST" || method === "PUT") {
			const value = { ...(await read("build", dataset, id, branch)), ...(await body()), datasetRid: dataset, projectionId: id, branch, status: "PENDING" };
			await save("build", [dataset, id, branch], value);
			return json(value);
		}
	}
	if (action === "compaction") {
		if (method === "GET") return json({ compaction: (await read("compaction", dataset, id)) ?? null });
		if (method === "POST") { const value = await body(); await save("compaction", [dataset, id], value); return json({ compaction: value }); }
		if (method === "DELETE") { await remove("compaction", dataset, id); return json(null); }
	}
	if (action === "mapping" && !branch && method === "POST") {
		const value = await body();
		await save(value.conditional === true ? "pending-mapping" : "mapping", [dataset, id, text(value.branch) ?? "master", text(value.ref) ?? "master"], value);
		return json(value);
	}
	if (action === "mapping" && branch === "conditional" && last && extra === "process" && method === "POST") {
		const input = await body();
		const ref = text(input.ref) ?? "master";
		const coordinates = [dataset, id, last, ref];
		await migrate();
		const pendingKey = key(...coordinates);
		const promoted = await pg`with pending as (
			delete from kv where namespace = 'noho-pending-mapping' and key = ${pendingKey}
			and exists (select 1 from transactions where dataset_rid = ${current.projectionDatasetRid}
				and status = 'COMMITTED' and rid = coalesce(kv.value->>'projectionTransactionRid', kv.value->>'transactionRid'))
			returning value
		)
		insert into kv (namespace, key, value) select 'noho-mapping', ${pendingKey}, value from pending
		on conflict (namespace, key) do update set value = excluded.value, updated_at = now()
		returning key`;
		return json({ processed: promoted.length > 0 });
	}
	if (action === "mapping" && branch && !last && method === "GET") return json((await read("mapping", dataset, id, ctx.url.searchParams.get("branch") ?? "master", branch)) ?? null);
	if (action === "state" && branch && method === "GET") return json((await read("build", dataset, id, branch)) ?? null);
	if (action === "start" && branch && method === "POST") {
		const value = { ...(await read("build", dataset, id, branch)), datasetRid: dataset, projectionId: id, branch, status: "STARTED" };
		await save("build", [dataset, id, branch], value);
		return json(value);
	}
	if (action === "branch" && branch && last && method === "POST" && ["done", "retry", "event"].includes(last)) {
		const previous = await read("build", dataset, id, branch);
		const input = await body();
		const value = last === "event"
			? { ...previous, datasetRid: dataset, projectionId: id, branch, events: [...(Array.isArray(previous?.events) ? previous.events : []), input] }
			: { ...previous, ...input, datasetRid: dataset, projectionId: id, branch, status: last === "done" ? "SUCCEEDED" : "RETRYING" };
		await save("build", [dataset, id, branch], value);
		return json(value);
	}
	if (action && branch === "cleanupTombstones" && method === "POST") {
		const value = await read("build", dataset, id, action);
		const cleaned = { ...value, tombstones: [] };
		await save("build", [dataset, id, action], cleaned);
		return json(cleaned);
	}
	return undefined;
};
