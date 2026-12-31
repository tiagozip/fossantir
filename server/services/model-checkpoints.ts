import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import { assertAccess, authorize, claim } from "../lib/access";
import { type Ctx, json, type Service } from "../router";

type Checkpoint = Record<string, unknown> & {
	checkpointRid: string;
	rid: string;
	createdAt: string;
};
const namespace = "models-checkpoints";
const load = async () => (await kvGet<Checkpoint[]>(namespace, "records")) ?? [];
const scopesOf = (item: Checkpoint) =>
	[item.checkpointRid, item.jobRid, item.experimentRid].filter((rid): rid is string => typeof rid === "string");
const readable = async (item: Checkpoint) =>
	(await Promise.all(scopesOf(item).map((rid) => authorize(rid)))).every((decision) => decision.allowed);

export default {
	name: "model-checkpoints",
	prefix: "/models/api/checkpoints",
	async handle({ path, method, url, body }: Ctx) {
		const tail = path.slice(this.prefix.length);
		if (tail && !/^\/[^/]+$/.test(tail)) return undefined;
		if (tail && method === "GET") {
			const records = await load();
			const rid = decodeURIComponent(tail.slice(1));
			const record = records.find(
				(item) => item.checkpointRid === rid || item.rid === rid,
			);
			if (!record) return json({ errorCode: "NOT_FOUND", errorName: "Checkpoint:NotFound", parameters: { checkpointRid: rid } }, 404);
			for (const scope of scopesOf(record)) await assertAccess(scope);
			return json(record);
		}
		if (tail) return undefined;
		if (method === "POST") {
			const input = await body();
			if (!input || typeof input !== "object" || Array.isArray(input) || (!input.jobRid && !input.experimentRid))
				return json({ errorCode: "INVALID_ARGUMENT", errorName: "Checkpoint:MissingTrainingScope" }, 400);
			const checkpointRid = `ri.models.main.checkpoint.${crypto.randomUUID()}`;
			const record: Checkpoint = {
				...input,
				checkpointRid,
				rid: checkpointRid,
				createdAt: new Date().toISOString(),
			};
			await migrate();
			await transaction(async () => {
				await pg`select pg_advisory_xact_lock(hashtext(${namespace}))`;
				await kvSet(namespace, "records", [...(await load()), record]);
			});
			claim(checkpointRid, "checkpoint", undefined, [input.experimentRid, input.jobRid].find((rid) => typeof rid === "string"));
			return json(record);
		}
		if (method !== "GET") return undefined;
		const matching = (await load()).filter((item) =>
			(!url.searchParams.has("jobRid") || item.jobRid === url.searchParams.get("jobRid")) &&
			(!url.searchParams.has("experimentRid") || item.experimentRid === url.searchParams.get("experimentRid"))
		).reverse();
		const allowed = await Promise.all(matching.map(readable));
		const scope = matching.filter((_item, index) => allowed[index]);
		const start = Number(url.searchParams.get("pageToken") ?? 0);
		const size = Number(url.searchParams.get("pageSize") ?? 100);
		if (!Number.isInteger(start) || start < 0 || !Number.isInteger(size) || size < 1 || size > 1000)
			return json({ errorCode: "INVALID_ARGUMENT", errorName: "Checkpoint:InvalidPagination" }, 400);
		return json({ checkpoints: scope.slice(start, start + size), nextPageToken: start + size < scope.length ? String(start + size) : null });
	},
} satisfies Service;
