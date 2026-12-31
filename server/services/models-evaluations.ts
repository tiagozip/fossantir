import { resourceNotFound } from "../lib/conjure";
import { persistentMap } from "../lib/persistent-state";
import { me } from "../lib/store";
import { type Ctx, json, type Service } from "../router";

type Json = Record<string, any>;
type EvaluationSet = {
	rid: string;
	modelRid: string;
	name: string;
	description: string;
	createdAt: string;
	createdBy: string;
};
type Evaluation = {
	rid: string;
	evaluationSetRid: string;
	modelVersionRids: string[];
	status: string;
	createdAt: string;
	createdBy: string;
	parameters: Record<string, unknown>;
	metrics: Record<string, unknown>;
	images: Record<string, { caption: string; data: string }>;
	plots: Record<string, { library: string; formatVersion: string; description: string; data: string }>;
	tables: Record<string, { description: string; data: string }>;
};

const prefix = "/models/api/evaluations";
const { map: sets, save: saveSets } = await persistentMap<string, EvaluationSet>(
	"models-evaluations",
	"sets",
);
const { map: evaluations, save: saveEvaluations } = await persistentMap<string, Evaluation>(
	"models-evaluations",
	"evaluations",
);

const missingSet = (rid: string) =>
	resourceNotFound("Evaluations:EvaluationSetNotFound", { evaluationSetRid: rid });
const missingEvaluation = (rid: string) =>
	resourceNotFound("Evaluations:EvaluationNotFound", { evaluationRid: rid });
const noContent = () => new Response(null, { status: 204 });

const view = (evaluation: Evaluation) => ({
	rid: evaluation.rid,
	evaluationSetRid: evaluation.evaluationSetRid,
	modelVersionRids: evaluation.modelVersionRids,
	status: { type: evaluation.status.toLowerCase() },
	created: { time: evaluation.createdAt, userId: evaluation.createdBy },
	parameters: evaluation.parameters,
	metrics: evaluation.metrics,
	artifacts: [
		...Object.keys(evaluation.images).map((name) => ({ name, type: "image" })),
		...Object.keys(evaluation.plots).map((name) => ({ name, type: "plot" })),
		...Object.keys(evaluation.tables).map((name) => ({ name, type: "table" })),
	],
});

const newEvaluation = (setRid: string, input: Json, status: string): Evaluation => ({
	rid: `ri.models.main.evaluation.${crypto.randomUUID()}`,
	evaluationSetRid: setRid,
	modelVersionRids: Array.isArray(input.modelVersionRids) ? input.modelVersionRids.map(String) : [],
	status,
	createdAt: new Date().toISOString(),
	createdBy: me.id,
	parameters: {},
	metrics: {},
	images: {},
	plots: {},
	tables: {},
});

const keyed = (value: unknown): Array<[string, unknown]> => {
	if (Array.isArray(value))
		return value
			.filter((item) => typeof item?.name === "string")
			.map((item) => [item.name, item.value]);
	if (value && typeof value === "object") return Object.entries(value);
	return [];
};

const paged = <T>(items: T[], token: string | null, size: string | number | null) => {
	const start = Number(token) || 0;
	const end = start + Math.min(Math.max(Number(size) || 50, 1), 500);
	return { values: items.slice(start, end), next: end < items.length ? String(end) : null };
};

const bytesOf = async (req: Request) => Buffer.from(await req.arrayBuffer()).toString("base64");

const handle = async ({ path, method, url, body, req }: Ctx) => {
	const parts = path.slice(prefix.length).split("/").filter(Boolean).map(decodeURIComponent);
	const [head, second, third, fourth] = parts;

	if (head === "evaluation-sets") {
		if (!second && method === "POST") {
			const input = (await body()) ?? {};
			const set: EvaluationSet = {
				rid: `ri.models.main.evaluation-set.${crypto.randomUUID()}`,
				modelRid: String(input.modelRid ?? ""),
				name: String(input.name ?? "Untitled evaluation set"),
				description: String(input.description ?? ""),
				createdAt: new Date().toISOString(),
				createdBy: me.id,
			};
			sets.set(set.rid, set);
			await saveSets();
			return json(set);
		}
		if (!second && method === "GET") {
			const modelRid = url.searchParams.get("modelRid");
			const all = [...sets.values()]
				.filter((item) => !modelRid || item.modelRid === modelRid)
				.sort((a, b) =>
					url.searchParams.get("sortOrder") === "ASC"
						? a.createdAt.localeCompare(b.createdAt)
						: b.createdAt.localeCompare(a.createdAt),
				);
			const result = paged(all, url.searchParams.get("pageToken"), url.searchParams.get("pageSize"));
			return json({ evaluationSets: result.values, nextPageToken: result.next });
		}
		if (method === "POST" && second === "batch-by-rid") {
			const rids: unknown[] = (await body())?.evaluationSetRids ?? [];
			return json({
				evaluationSets: Object.fromEntries(
					rids.flatMap((rid) => (sets.has(String(rid)) ? [[String(rid), sets.get(String(rid))]] : [])),
				),
			});
		}
		if (method === "POST" && second === "batch-by-name") {
			const names: unknown[] = (await body())?.names ?? [];
			const modelRid = url.searchParams.get("modelPathOrRid");
			return json({
				evaluationSets: Object.fromEntries(
					[...sets.values()]
						.filter((item) => names.includes(item.name) && (!modelRid || item.modelRid === modelRid))
						.map((item) => [item.name, item]),
				),
			});
		}
		if (method === "POST" && second === "for-versions") {
			const rids: string[] = (await body())?.modelVersionRids ?? [];
			const found = new Set(
				[...evaluations.values()]
					.filter((item) => item.modelVersionRids.some((rid) => rids.includes(rid)))
					.map((item) => item.evaluationSetRid),
			);
			return json({ evaluationSets: [...found].flatMap((rid) => sets.get(rid) ?? []) });
		}
		if (method === "POST" && third === "start") {
			if (!sets.has(second)) return missingSet(second);
			const evaluation = newEvaluation(second, (await body()) ?? {}, "RUNNING");
			evaluations.set(evaluation.rid, evaluation);
			await saveEvaluations();
			return json(view(evaluation));
		}
		return undefined;
	}

	if (method === "POST" && head === "list") {
		const input = (await body()) ?? {};
		const all = [...evaluations.values()]
			.filter((item) => !input.evaluationSetRid || item.evaluationSetRid === input.evaluationSetRid)
			.filter((item) => !input.modelVersionRid || item.modelVersionRids.includes(input.modelVersionRid))
			.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
		const result = paged(all, input.pageToken ?? null, input.pageSize ?? null);
		return json({ evaluations: result.values.map(view), nextPageToken: result.next });
	}
	if (method === "POST" && head === "batch") {
		const rids: unknown[] = (await body())?.evaluationRids ?? [];
		return json({
			evaluations: Object.fromEntries(
				rids.flatMap((rid) => {
					const found = evaluations.get(String(rid));
					return found ? [[found.rid, view(found)]] : [];
				}),
			),
		});
	}
	if (method === "POST" && head === "artifacts" && (second === "table" || second === "plot") && third === "read") {
		const input = (await body()) ?? {};
		const evaluation = evaluations.get(String(input.evaluationRid));
		if (!evaluation) return missingEvaluation(String(input.evaluationRid));
		const name = String(input.artifactName ?? input.name ?? "");
		const artifact = (second === "table" ? evaluation.tables : evaluation.plots)[name];
		if (!artifact) return resourceNotFound("Evaluations:ArtifactNotFound", { name });
		return new Response(Buffer.from(artifact.data, "base64"), {
			headers: { "content-type": "application/octet-stream" },
		});
	}

	if (method === "POST" && second === "latest-for-versions") {
		if (!sets.has(head)) return missingSet(head);
		const rids: string[] = (await body())?.modelVersionRids ?? [];
		const latest: Json = {};
		for (const rid of rids) {
			const found = [...evaluations.values()]
				.filter((item) => item.evaluationSetRid === head && item.modelVersionRids.includes(rid))
				.sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
			if (found) latest[rid] = view(found);
		}
		return json({ evaluations: latest });
	}
	if (method === "POST" && second === "run") {
		if (!sets.has(head)) return missingSet(head);
		const input = (await body()) ?? {};
		const evaluation = newEvaluation(
			head,
			typeof input.targetModelVersion === "string" ? { ...input, modelVersionRids: [input.targetModelVersion] } : input,
			"COMMITTED",
		);
		evaluations.set(evaluation.rid, evaluation);
		await saveEvaluations();
		return json(view(evaluation));
	}

	if (!head) return undefined;
	const evaluation = evaluations.get(head);
	if (!evaluation) return second || method === "GET" || method === "DELETE" ? missingEvaluation(head) : undefined;

	if (!second) {
		if (method === "GET") return json(view(evaluation));
		if (method === "DELETE") {
			evaluations.delete(head);
			await saveEvaluations();
			return noContent();
		}
		return undefined;
	}
	if (method !== "PUT") return undefined;

	if (second === "init") {
		Object.assign(evaluation, { status: "RUNNING" });
		const input = (await body()) ?? {};
		if (Array.isArray(input.modelVersionRids)) evaluation.modelVersionRids = input.modelVersionRids.map(String);
	} else if (second === "commit") evaluation.status = "COMMITTED";
	else if (second === "abort") evaluation.status = "ABORTED";
	else if (second === "log" && third === "parameters") {
		const input = (await body()) ?? {};
		for (const [name, value] of keyed(input.parameters ?? input)) evaluation.parameters[name] = value;
	} else if (second === "log" && third === "metrics") {
		const input = (await body()) ?? {};
		for (const [name, value] of keyed(input.metrics ?? input)) evaluation.metrics[name] = value;
	} else if (second === "log" && third === "image")
		evaluation.images[url.searchParams.get("name") ?? "image"] = {
			caption: url.searchParams.get("caption") ?? "",
			data: await bytesOf(req),
		};
	else if (second === "log" && third === "plot")
		evaluation.plots[url.searchParams.get("name") ?? "plot"] = {
			library: url.searchParams.get("plotLibrary") ?? "",
			formatVersion: url.searchParams.get("formatVersion") ?? "",
			description: url.searchParams.get("description") ?? "",
			data: await bytesOf(req),
		};
	else if (second === "log" && third === "artifacts" && fourth === "table")
		evaluation.tables[url.searchParams.get("name") ?? "table"] = {
			description: url.searchParams.get("description") ?? "",
			data: await bytesOf(req),
		};
	else return undefined;

	await saveEvaluations();
	return noContent();
};

export default { name: "models-evaluations", prefix, handle } satisfies Service;
