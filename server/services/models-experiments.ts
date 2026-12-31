import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DuckDBInstance } from "@duckdb/node-api";
import { assertAccess, claim, governedRid, READ, readabilityFor, WRITE } from "../lib/access";
import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { answerText } from "../lib/llm-completion";
import { catalog } from "../lib/llm-providers";
import { type ExperimentRun, listExperiments, peekExperiment, peekExperiments } from "../lib/model-studio-runner";
import { persistentMap } from "../lib/persistent-state";
import { me } from "../lib/store";
import { type Ctx, json, type Service } from "../router";

type Json = Record<string, any>;
type Point = { step: number; timestamp: number; value: number | string; caption?: string };
type Row = Record<string, unknown>;
type Experiment = {
	rid: string;
	modelRid: string | null;
	branch?: string;
	name: string;
	status: string;
	hidden: boolean;
	createdAt: string;
	createdBy: string;
	tags: string[];
	parameters: Record<string, unknown>;
	series: Record<string, Point[]>;
	summaryMetrics: string[];
	tables: Record<string, { description: string; rows: unknown; data?: string }>;
	plots: Record<string, unknown>;
	context: unknown;
	training?: boolean;
};

const prefix = "/models/api/experiments";
const { map: experiments, save } = await persistentMap<string, Experiment>(
	"models-experiments",
	"experiments",
);
await listExperiments();

const notFound = (rid: string) =>
	resourceNotFound("Experiment:ExperimentNotFound", { experimentRid: rid });

const STATUS: Record<string, string> = {
	QUEUED: "RUNNING",
	RUNNING: "RUNNING",
	SUCCEEDED: "SUCCEEDED",
	FAILED: "FAILED",
	CANCELLED: "ABORTED",
};

const finite = (value: unknown) =>
	typeof value === "number" && Number.isFinite(value) ? value : null;

const fromRun = (run: ExperimentRun): Experiment => {
	const time = Date.parse(run.finishedAt ?? run.startedAt ?? run.queuedAt);
	const metricNames = [...new Set(run.settings.flatMap((item) => Object.keys(item.validation)))].sort();
	const series: Record<string, Point[]> = {};
	for (const name of metricNames)
		series[name] = run.settings.flatMap((item) => {
			const value = finite(item.validation[name]);
			return value === null ? [] : [{ step: item.index, timestamp: time, value }];
		});
	series.score = run.settings.map((item) => ({ step: item.index, timestamp: time, value: item.score }));
	const best = run.settings.find((item) => item.rank === 1);
	for (const [name] of Object.entries(best?.crossValidation?.mean ?? {}))
		series[`fold ${name}`] = (best?.crossValidation?.folds ?? []).flatMap((fold, index) => {
			const value = finite(fold[name]);
			return value === null ? [] : [{ step: index, timestamp: time, value }];
		});
	const tables: Experiment["tables"] = {
		settings: {
			description: "every hyperparameter setting the run tried, with its validation metrics",
			rows: run.settings.map((item) => ({
				setting: item.index,
				rank: item.rank,
				score: item.score,
				...item.params,
				...item.validation,
			})),
		},
	};
	if (best?.crossValidation)
		tables.folds = {
			description: "cross validation metrics of the best setting per fold",
			rows: best.crossValidation.folds.map((fold, index) => ({ fold: index, ...fold })),
		};
	return {
		rid: run.rid,
		modelRid: run.modelRid ?? null,
		branch: run.branch ?? "master",
		name: run.name ?? `${run.trainerType} run`,
		status: STATUS[run.status] ?? "RUNNING",
		hidden: false,
		createdAt: run.queuedAt,
		createdBy: me.id,
		tags: [run.trainerType, run.runner],
		parameters: {
			...(run.best?.params ?? best?.params ?? {}),
			trainer: run.trainerType,
			runner: run.runner,
			rows: run.rows,
			folds: run.params.folds,
			seed: run.params.seed,
			validationFraction: run.params.validationFraction,
			settings: run.settings.length,
		},
		series,
		summaryMetrics: metricNames,
		tables,
		plots: {},
		context: null,
		training: true,
	};
};

const recorded = (rid: string) => {
	const stored = experiments.get(rid);
	return stored?.training ? undefined : stored;
};

const lookup = (rid: string) => {
	const stored = recorded(rid);
	if (stored) return stored;
	const run = peekExperiment(rid);
	return run ? { ...fromRun(run), context: experiments.get(rid)?.context ?? null } : undefined;
};

const all = () => [
	...peekExperiments().filter((run) => !recorded(run.rid)).map(fromRun),
	...[...experiments.values()].filter((item) => !item.training).reverse(),
];

const refusal = async (experiment: Experiment, operation: string) => {
	if (experiment.modelRid && governedRid(experiment.modelRid)) {
		await assertAccess(experiment.modelRid, operation);
		return undefined;
	}
	const user = currentUser();
	if (operation === READ || user.isAdmin || experiment.createdBy === user.id) return undefined;
	return permissionDenied();
};

export const experimentsOfModel = (modelRid: string, branch?: string) =>
	all().filter(
		(item) =>
			!item.hidden &&
			item.modelRid === modelRid &&
			(!branch || (item.branch ?? "master") === branch),
	);

const paramValue = (value: unknown) => {
	if (typeof value === "boolean") return { type: "boolean", boolean: value };
	if (typeof value === "number")
		return Number.isInteger(value) ? { type: "long", long: value } : { type: "double", double: value };
	return { type: "string", string: String(value) };
};

const seriesType = (points: Point[]) => (typeof points[0]?.value === "string" ? "IMAGE_V1" : "DOUBLE_V1");

const view = (experiment: Experiment) => ({
	rid: experiment.rid,
	modelRid: experiment.modelRid,
	name: experiment.name,
	metadata: { name: experiment.name },
	status: { type: experiment.status.toLowerCase() },
	hidden: experiment.hidden,
	created: { time: experiment.createdAt, userId: experiment.createdBy },
	tags: experiment.tags,
	parameters: Object.entries(experiment.parameters).map(([name, value]) => ({
		name,
		value: paramValue(value),
	})),
	seriesMetadata: Object.entries(experiment.series).map(([name, points]) => ({
		name,
		type: seriesType(points),
		size: points.length,
	})),
	summaryMetrics: experiment.summaryMetrics,
	artifacts: [
		...Object.entries(experiment.tables).map(([name, table]) => ({
			name,
			description: table.description,
			type: "table",
		})),
		...Object.keys(experiment.plots).map((name) => ({ name, type: "plot" })),
	],
});

const node = (experiment: Experiment) => {
	const id = (kind: string) => Buffer.from(`fossantir:${kind}:${experiment.rid}`).toString("base64");
	const status = experiment.status === "RUNNING" ? "ModelExperimentStatus_InProgress" : "ModelExperimentStatus_Committed";
	return {
		__typename: "ModelExperiment",
		_id: id("ModelExperiment"),
		rid: experiment.rid,
		metadata: {
			__typename: "ModelExperimentMetadata",
			_id: id("ModelExperimentMetadata"),
			rid: experiment.rid,
			name: experiment.name,
			created: {
				__typename: "Attribution",
				time: experiment.createdAt,
				user: { __typename: "User", id: experiment.createdBy, _id: Buffer.from(`fossantir:User:${experiment.createdBy}`).toString("base64") },
			},
		},
		status: { __typename: status },
		source: {
			__typename: experiment.training ? "ModelExperimentSource_Container" : "ModelExperimentSource_Authoring",
			branch: experiment.branch ?? "master",
		},
		tags: experiment.tags,
		parameters: Object.entries(experiment.parameters).map(([name, value]) => ({
			__typename: "ModelExperimentParameter",
			name,
			value:
				typeof value === "boolean"
					? { __typename: "ModelExperimentParameterValue_Boolean", booleanValue: value }
					: typeof value === "number"
						? Number.isInteger(value)
							? { __typename: "ModelExperimentParameterValue_Long", longValue: String(value) }
							: { __typename: "ModelExperimentParameterValue_Double", doubleValue: value }
						: { __typename: "ModelExperimentParameterValue_String", stringValue: String(value) },
		})),
		seriesMetadata: Object.entries(experiment.series).map(([name, points]) => ({
			__typename: "ModelExperimentSeriesMetadata",
			name,
			type: seriesType(points),
		})),
		artifacts: Object.entries(experiment.tables).map(([name, table]) => ({
			__typename: "ModelExperimentArtifact",
			name,
			description: table.description,
		})),
		mediaSet: null,
		canExplainExperiment: canExplainExperiment(experiment.rid),
	};
};

export const modelExperimentNode = (rid: string) => {
	const found = lookup(rid);
	return found ? node(found) : null;
};

export const modelExperimentNodes = (modelRid: string, branch?: string) =>
	experimentsOfModel(modelRid, branch).map(node);

type Facts = {
	name: string;
	parameters: Record<string, unknown>;
	series: Record<string, number[]>;
	context: unknown;
};

const factsOf = (rid: string): Facts | undefined => {
	const experiment = recorded(rid);
	if (experiment)
		return {
			name: experiment.name || experiment.rid,
			parameters: experiment.parameters,
			series: Object.fromEntries(
				Object.entries(experiment.series).map(([name, points]) => [
					name,
					points.map((point) => Number(point.value)).filter(Number.isFinite),
				]),
			),
			context: experiment.context,
		};
	const run = peekExperiment(rid);
	if (!run) return undefined;
	const metrics = [...new Set(run.settings.flatMap((item) => Object.keys(item.validation)))];
	return {
		name: `${run.trainerType} training run`,
		parameters: { ...run.best?.params, target: run.target, rows: run.rows, status: run.status },
		series: Object.fromEntries(
			metrics.map((name) => [
				`validation ${name}`,
				run.settings.map((item) => Number(item.validation[name])).filter(Number.isFinite),
			]),
		),
		context: experiments.get(rid)?.context ?? null,
	};
};

export const canExplainExperiment = (rid: string) =>
	Object.values(factsOf(rid)?.series ?? {}).some((values) => values.length > 0);

const round = (value: number) => Number(value.toPrecision(4));

const seriesLine = (name: string, values: number[]) => {
	if (values.length === 0) return `- ${name}: no numeric values`;
	const min = Math.min(...values);
	const max = Math.max(...values);
	return `- ${name}: ${values.length} points, first ${round(values[0])}, last ${round(values.at(-1) ?? 0)}, min ${round(min)} at step ${values.indexOf(min)}, max ${round(max)} at step ${values.indexOf(max)}`;
};

const factSheet = (facts: Facts) =>
	[
		`Experiment: ${facts.name}`,
		"Parameters:",
		...Object.entries(facts.parameters).map(([name, value]) => `- ${name}: ${JSON.stringify(value)}`),
		"Series:",
		...Object.entries(facts.series).map(([name, values]) => seriesLine(name, values)),
		...(facts.context ? [`Context: ${JSON.stringify(facts.context)}`] : []),
	].join("\n");

const explain = async (facts: Facts, locale: string) => {
	const sheet = factSheet(facts);
	const model = catalog()[0];
	if (!model) return `${sheet}\n\nNo language model is configured, so this is the raw summary of the logged series.`;
	const answer = await answerText(
		model,
		`You are summarizing a machine learning experiment for a data scientist. Write a short markdown summary in locale ${locale}: say how each metric moved over training, whether it converged or overfit, and which parameters matter. Use only these facts.\n\n${sheet}`,
	).catch(() => "");
	return answer.trim() || `${sheet}\n\nThe language model returned no answer, so this is the raw summary of the logged series.`;
};

const claimed = (rid: string) => {
	claim(rid, "experiment");
	return rid;
};

const create = (input: Json, hidden = false): Experiment => ({
	rid: claimed(`ri.models.main.experiment.${crypto.randomUUID()}`),
	modelRid: typeof input.modelRid === "string" ? input.modelRid : null,
	branch: typeof input.branch === "string" ? input.branch : "master",
	name: typeof input.name === "string" ? input.name : "",
	status: "RUNNING",
	hidden,
	createdAt: new Date().toISOString(),
	createdBy: me.id,
	tags: Array.isArray(input.tags) ? input.tags.map(String) : [],
	parameters: {},
	series: {},
	summaryMetrics: [],
	tables: {},
	plots: {},
	context: null,
});

const entriesOf = (value: unknown): Array<[string, unknown]> => {
	if (Array.isArray(value))
		return value
			.filter((item) => item && typeof item.name === "string")
			.map((item) => [item.name, item.value ?? item.values ?? item]);
	if (value && typeof value === "object") return Object.entries(value);
	return [];
};

const plain = (value: unknown): unknown => {
	if (value && typeof value === "object") {
		const typed = value as Json;
		for (const key of ["string", "double", "long", "boolean", "value"]) if (key in typed) return typed[key];
	}
	return value;
};

const pointsOf = (value: unknown): Point[] =>
	(Array.isArray(value) ? value : []).map((item: Json, index) => ({
		step: Number(item?.step ?? index),
		timestamp: Number(item?.timestamp ?? Date.now()),
		value: plain(item?.value ?? item?.doubleV1?.value ?? item) as number | string,
	}));

const page = <T>(items: T[], token: unknown, size: unknown) => {
	const start = Number(token) || 0;
	const count = Math.min(Math.max(Number(size) || 50, 1), 500);
	const end = start + count;
	return { items: items.slice(start, end), next: end < items.length ? String(end) : null };
};

const typedSeries = (points: Point[]) =>
	seriesType(points) === "IMAGE_V1"
		? { type: "imageV1", imageV1: { series: points } }
		: { type: "doubleV1", doubleV1: { series: points } };

const typedValue = (point: Point | undefined) => {
	if (!point) return { type: "none", none: {} };
	if (typeof point.value === "string") return { type: "imageV1", imageV1: point };
	return { type: "doubleV1", doubleV1: point };
};

const numeric = (points: Point[]) => points.filter((point) => typeof point.value === "number");

const selectorResult = (points: Point[], selector: Json | undefined) => {
	const type = typeof selector?.type === "string" ? selector.type : "paginatedSeries";
	if (type === "series") return { series: typedSeries(points) };
	if (type === "last") return { last: typedValue(points.at(-1)) };
	if (type === "min" || type === "max") {
		const sorted = [...numeric(points)].sort((a, b) => Number(a.value) - Number(b.value));
		return { [type]: typedValue(type === "min" ? sorted[0] : sorted.at(-1)) };
	}
	const options = selector?.paginatedSeries ?? selector ?? {};
	const offset = Math.max(Number(options.offset ?? 0) || 0, 0);
	const size = Math.min(Math.max(Number(options.pageSize ?? 200) || 200, 1), 10_000);
	return {
		paginatedSeries: {
			series: typedSeries(points.slice(offset, offset + size)),
			totalSeriesValues: points.length,
			fullSeriesLength: points.length,
		},
	};
};

const ridsOf = (input: Json) => {
	const value = input.experiments ?? input.experimentRids ?? input.experimentRid;
	if (Array.isArray(value)) return value.map(String);
	return typeof value === "string" ? [value] : [];
};

const parquet = async (rows: Row[]) => {
	const dir = await mkdtemp(join(tmpdir(), "fossantir-exp-"));
	try {
		const input = join(dir, "rows.json");
		const output = join(dir, "out.parquet");
		await writeFile(input, JSON.stringify(rows));
		const instance = await DuckDBInstance.create(":memory:");
		const connection = await instance.connect();
		await connection.run(
			rows.length
				? `copy (select * from read_json_auto('${input}')) to '${output}' (format parquet)`
				: `copy (select null::varchar as empty where false) to '${output}' (format parquet)`,
		);
		connection.closeSync();
		instance.closeSync();
		return new Uint8Array(await readFile(output));
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
};

const csv = (rows: Row[]) => {
	const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
	const cell = (value: unknown) => {
		const text = value === null || value === undefined ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
		return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
	};
	return [columns.join(","), ...rows.map((row) => columns.map((name) => cell(row[name])).join(","))].join("\n");
};

const binary = (bytes: Uint8Array | string) =>
	new Response(bytes, { headers: { "content-type": "application/octet-stream" } });

const rowsOf = (value: unknown): Row[] => {
	if (Array.isArray(value)) return value.filter((item) => item && typeof item === "object") as Row[];
	if (value && typeof value === "object") {
		const typed = value as Json;
		if (Array.isArray(typed.rows)) return rowsOf(typed.rows);
		if (Array.isArray(typed.columns) && Array.isArray(typed.values))
			return typed.values.map((row: unknown[]) => Object.fromEntries(typed.columns.map((name: string, index: number) => [name, row[index]])));
	}
	return [];
};

export type LoggedRun = {
	rid?: string;
	modelRid: string | null;
	name: string;
	status: "SUCCEEDED" | "FAILED";
	tags: string[];
	parameters: Record<string, unknown>;
	series: Record<string, { step: number; value: number }[]>;
	summaryMetrics: string[];
	tables?: Record<string, { description: string; rows: unknown }>;
};

export const recordExperiment = async (run: LoggedRun) => {
	const experiment = { ...create(run), ...(run.rid ? { rid: claimed(run.rid) } : {}) };
	const timestamp = Date.now();
	experiment.status = run.status;
	experiment.parameters = run.parameters;
	experiment.series = Object.fromEntries(
		Object.entries(run.series).map(([name, points]) => [
			name,
			points.map((point) => ({ ...point, timestamp })),
		]),
	);
	experiment.summaryMetrics = run.summaryMetrics;
	experiment.tables = run.tables ?? {};
	experiments.set(experiment.rid, experiment);
	await save();
	return experiment.rid;
};

export const loggedExperiment = (rid: string) => experiments.get(rid);

const handle = async ({ path, method, url, body, req }: Ctx) => {
	const rest = path.slice(prefix.length);
	await listExperiments();
	const readable = await readabilityFor();
	const visible = (item: Experiment) => !item.modelRid || readable(item.modelRid);
	const lookupVisible = (rid: string) => {
		const found = lookup(rid);
		return found && visible(found) ? found : undefined;
	};
	if (method === "POST" && (rest === "" || rest === "/")) {
		const experiment = create((await body()) ?? {});
		experiments.set(experiment.rid, experiment);
		await save();
		return json(view(experiment));
	}
	if (method === "POST" && rest === "/session") {
		const experiment = create((await body()) ?? {}, true);
		experiments.set(experiment.rid, experiment);
		await save();
		return json({ sessionRid: experiment.rid, experiment: view(experiment) });
	}
	if (method === "POST" && rest === "/experiment-set") {
		const input = (await body()) ?? {};
		const rids: string[] = [];
		for (const entry of Array.isArray(input.experiments) ? input.experiments : [input]) {
			const experiment = create(entry);
			experiments.set(experiment.rid, experiment);
			rids.push(experiment.rid);
		}
		await save();
		return json({ experimentRids: rids });
	}
	if (method === "GET" && (rest === "" || rest === "/")) {
		const found = url.searchParams.getAll("experimentRids").flatMap((rid) => lookupVisible(rid) ?? []);
		return json({ experiments: Object.fromEntries(found.map((item) => [item.rid, view(item)])) });
	}
	if (method === "POST" && rest === "/list") {
		const input = (await body()) ?? {};
		const listed = all()
			.filter((item) => !item.hidden && visible(item))
			.filter((item) => !input.modelRid || item.modelRid === input.modelRid);
		const { items, next } = page(listed, url.searchParams.get("pageToken"), url.searchParams.get("pageSize"));
		return json({ experiments: items.map(view), nextPageToken: next });
	}
	const modelTags = rest.match(/^\/model-tags\/([^/]+)$/);
	if (method === "GET" && modelTags) {
		const tags = new Set<string>();
		for (const item of experimentsOfModel(decodeURIComponent(modelTags[1])))
			for (const tag of item.tags) tags.add(tag);
		return json({ tags: [...tags].sort() });
	}
	if (method === "POST" && rest === "/series/read/v2") {
		const input = (await body()) ?? {};
		const out: Json = {};
		for (const rid of ridsOf(input)) {
			const experiment = lookupVisible(rid);
			if (!experiment) continue;
			const series: Json = {};
			for (const [name, selectors] of Object.entries<Json[] | Json>(input.series ?? {})) {
				const points = experiment.series[name];
				if (!points) continue;
				series[name] = Object.assign(
					{},
					...(Array.isArray(selectors) ? selectors : [selectors]).map((selector) => selectorResult(points, selector)),
				);
			}
			out[rid] = { series };
		}
		return json({ experiments: out });
	}
	if (method === "POST" && rest === "/series/read/parquet") {
		const input = (await body()) ?? {};
		const wanted = input.series ?? input.seriesNames;
		const names = Array.isArray(wanted) ? wanted.map(String) : wanted && typeof wanted === "object" ? Object.keys(wanted) : null;
		const rows: Row[] = [];
		for (const rid of ridsOf(input)) {
			const experiment = lookupVisible(rid);
			if (!experiment) return notFound(rid);
			for (const [name, points] of Object.entries(experiment.series)) {
				if (names && !names.includes(name)) continue;
				for (const point of points)
					rows.push({
						experimentRid: rid,
						series: name,
						step: point.step,
						timestamp: point.timestamp,
						value: typeof point.value === "number" ? point.value : null,
						text: typeof point.value === "string" ? point.value : null,
					});
			}
		}
		return binary(await parquet(rows));
	}
	if (method === "POST" && rest === "/artifacts/table/read") {
		const input = (await body()) ?? {};
		const rid = String(input.experimentRid ?? "");
		const experiment = lookup(rid);
		if (!experiment) return notFound(rid);
		await refusal(experiment, READ);
		const name = String(input.artifactName ?? input.tableName ?? "");
		const table = experiment.tables[name];
		if (!table) return resourceNotFound("Experiment:ArtifactNotFound", { experimentRid: rid, artifactName: name });
		const format = String(input.format ?? "JSON").toUpperCase();
		if (table.data !== undefined) return binary(new Uint8Array(Buffer.from(table.data, "base64")));
		const rows = rowsOf(table.rows);
		if (format === "CSV") return binary(csv(rows));
		if (format === "PARQUET") return binary(await parquet(rows));
		if (format !== "JSON") return invalidArgument("Experiment:UnsupportedTableFormat", { format });
		return binary(JSON.stringify(rows));
	}
	const search = rest.match(/^\/search\/v[12]\/(get-parameters|get-series)?$/) ?? rest.match(/^\/search\/v1$/);
	if (method === "POST" && search) {
		const input = (await body()) ?? {};
		const candidates: Experiment[] = Array.isArray(input.experimentRids)
			? input.experimentRids.flatMap((rid: string) => lookup(rid) ?? [])
			: all();
		const found = candidates.filter((item) =>
			!item.hidden &&
			visible(item) &&
			(!input.modelRid || item.modelRid === input.modelRid) &&
			(!input.branch || item.branch === input.branch) &&
			(!input.query || item.name.toLowerCase().includes(String(input.query).toLowerCase())) &&
			(!Array.isArray(input.tags) || input.tags.every((tag: string) => item.tags.includes(tag))),
		);
		if (search[1] === "get-parameters")
			return json({ parameters: [...new Set(found.flatMap((item: Experiment) => Object.keys(item.parameters)))].sort() });
		if (search[1] === "get-series")
			return json({ series: [...new Set(found.flatMap((item: Experiment) => Object.keys(item.series)))].sort() });
		const { items, next } = page(found, input.pageToken, input.pageSize);
		return json({ experiments: items.map(view), nextPageToken: next });
	}
	const init = rest.match(/^\/initialize-staged\/([^/]+)$/);
	if (method === "POST" && init) {
		const experiment = experiments.get(init[1]);
		if (!experiment || experiment.training) return notFound(init[1]);
		const refused = await refusal(experiment, WRITE);
		if (refused) return refused;
		const input = (await body()) ?? {};
		experiment.status = "RUNNING";
		experiment.hidden = false;
		if (typeof input.name === "string") experiment.name = input.name;
		await save();
		return json(view(experiment));
	}
	const llm = rest.match(/^\/llm\/([^/]+)\/(context|can-explain|explain)$/);
	if (llm) {
		const experiment = lookup(llm[1]);
		const facts = factsOf(llm[1]);
		if (!facts || !experiment) return notFound(llm[1]);
		const refused = await refusal(experiment, method === "PUT" && llm[2] === "context" ? WRITE : READ);
		if (refused) return refused;
		if (llm[2] === "can-explain") return json({ canExplain: canExplainExperiment(llm[1]) });
		if (llm[2] === "explain") {
			const locale = String((await body())?.locale ?? "en");
			return json({ explanation: await explain(facts, locale) });
		}
		if (method === "GET") return json({ context: experiment.context });
		if (method === "PUT") {
			experiment.context = (await body())?.context ?? null;
			experiments.set(experiment.rid, experiment);
			await save();
			return new Response(null, { status: 204 });
		}
		return undefined;
	}
	const one = rest.match(/^\/([^/]+)(?:\/(.*))?$/);
	if (!one) return undefined;
	const tail = one[2] ?? "";
	const derived = lookup(one[1]);
	if (derived) {
		const refused = await refusal(derived, method === "GET" ? READ : WRITE);
		if (refused) return refused;
	}
	if (method === "GET" && tail === "" && derived) return json(view(derived));
	const experiment = recorded(one[1]);
	if (!experiment) {
		if (derived && tail !== "") return invalidArgument("Experiment:ReadOnlyTrainingExperiment", { experimentRid: one[1] });
		if (["tag", "log/parameters", "log/series/batch", "log/register-summary-metrics", "log/plot", "log/image", "log/artifacts/table", ""].includes(tail))
			return notFound(one[1]);
		return undefined;
	}
	if (tail === "tag" && (method === "POST" || method === "DELETE")) {
		const tags = (await body())?.tags;
		if (!Array.isArray(tags)) return invalidArgument("Experiment:InvalidTags", {});
		experiment.tags =
			method === "POST"
				? [...new Set([...experiment.tags, ...tags.map(String)])]
				: experiment.tags.filter((tag) => !tags.includes(tag));
		await save();
		return new Response(null, { status: 204 });
	}
	if (method !== "POST") return undefined;
	if (tail === "log/artifacts/table") {
		const bytes = Buffer.from(await req.arrayBuffer());
		const parsed = (() => {
			try {
				return rowsOf(JSON.parse(bytes.toString()));
			} catch {
				return [];
			}
		})();
		experiment.tables[url.searchParams.get("name") ?? "table"] = {
			description: url.searchParams.get("description") ?? "",
			rows: parsed.length ? parsed : null,
			...(parsed.length ? {} : { data: bytes.toString("base64") }),
		};
		await save();
		return new Response(null, { status: 204 });
	}
	if (tail === "log/image") {
		const name = url.searchParams.get("seriesName") ?? "image";
		const bytes = Buffer.from(await req.arrayBuffer()).toString("base64");
		experiment.series[name] = [
			...(experiment.series[name] ?? []),
			{ step: Number(url.searchParams.get("step") ?? 0), timestamp: Number(url.searchParams.get("timestamp") ?? Date.now()), caption: url.searchParams.get("caption") ?? "", value: bytes },
		];
		await save();
		return new Response(null, { status: 204 });
	}
	const input = (await body()) ?? {};
	if (tail === "log/parameters") {
		for (const [name, value] of entriesOf(input.parameters ?? input)) experiment.parameters[name] = plain(value);
	} else if (tail === "log/series/batch") {
		for (const [name, value] of entriesOf(input.series ?? input.batch ?? input))
			experiment.series[name] = [...(experiment.series[name] ?? []), ...pointsOf(value)];
	} else if (tail === "log/register-summary-metrics") {
		experiment.summaryMetrics = [...new Set([...experiment.summaryMetrics, ...(input.metrics ?? input.seriesNames ?? []).map(String)])];
	} else if (tail === "log/plot") {
		experiment.plots[String(input.name ?? `plot-${Object.keys(experiment.plots).length + 1}`)] = input.plot ?? input;
	} else return undefined;
	await save();
	return new Response(null, { status: 204 });
};

export default { name: "models-experiments", prefix, handle } satisfies Service;
