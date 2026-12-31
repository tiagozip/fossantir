import { kvGet, kvWriter } from "../db";
import { currentUser } from "../lib/current-user";
import { guardView } from "../lib/rlp-eval";
import { type Field, schemaOf } from "../lib/store";
import { execute } from "../query/executor";
import { col, type Expr, lit, type Plan, scan } from "../query/plan";
import { json, type Service } from "../router";
import { restrictedViewInfo } from "./row-level-policy-service-api";

type Filter = {
	"@class"?: string;
	column?: { identifier: string };
	value?: unknown;
	mode?: string;
	lower?: number;
	upper?: number;
	inclusive?: boolean;
	filters?: Filter[];
	filter?: Filter;
};
type Description = {
	type: string;
	identifier?: string;
	transaction?: string;
	restrictedViewRid?: string;
	parent?: Description;
	setToFilter?: Description;
	filters?: Filter[];
	columns?: { identifier: string }[];
	sortDirection?: Record<string, string>;
	filter?: Filter;
};
type Job = { datasetRid: string; userId?: string; result: unknown };
const jobs = new Map<string, Job>();

const savedJobs = await kvGet<Array<[string, Job]>>("dataset-compute", "jobs");
for (const [id, job] of savedJobs ?? []) jobs.set(id, job);

const saveJobs = kvWriter("dataset-compute", "jobs", () => [...jobs]);

const numericTypes = new Set([
	"INTEGER",
	"LONG",
	"SHORT",
	"BYTE",
	"FLOAT",
	"DOUBLE",
	"DECIMAL",
]);

const valueFor = (field: Field, value: unknown) => {
	if (value === null || value === undefined) return null;
	if (numericTypes.has(field.type)) {
		const number = Number(value);
		return Number.isFinite(number) ? number : value;
	}
	if (field.type === "BOOLEAN") return value === true || value === "true";
	return String(value);
};

const and = (args: Expr[]): Expr =>
	args.length === 0
		? { op: "true" }
		: args.length === 1
			? args[0]
			: { op: "and", args };

const fieldMap = (fields: Field[]) => new Map(fields.map((field) => [field.name, field]));

const compileFilter = (fields: Field[], filter: Filter): Expr => {
	const kind = filter["@class"]?.split(".").at(-1);
	if (kind === "NotFilter" && filter.filter)
		return { op: "not", arg: compileFilter(fields, filter.filter) };
	if (kind === "AndFilter" && filter.filters)
		return and(filter.filters.map((item) => compileFilter(fields, item)));
	if (kind === "OrFilter" && filter.filters)
		return filter.filters.length === 0
			? { op: "false" }
			: filter.filters.length === 1
				? compileFilter(fields, filter.filters[0])
				: { op: "or", args: filter.filters.map((item) => compileFilter(fields, item)) };
	const name = filter.column?.identifier;
	const field = name ? fieldMap(fields).get(name) : undefined;
	if (!name || !field) throw new Error(`Unknown column ${name ?? ""}`);
	if (kind === "ColumnEqualsConstantFilter") {
		const expr: Expr = {
			op: "eq",
			left: col(name),
			right: lit(valueFor(field, filter.value) as string | number | boolean | null),
		};
		return filter.mode === "NOT_EQUALS" ? { op: "not", arg: expr } : expr;
	}
	if (kind === "NumericColumnRangeFilter")
		return and([
			{ op: "gte", left: col(name), right: lit(Number(filter.lower)) },
			{ op: "lte", left: col(name), right: lit(Number(filter.upper)) },
		]);
	throw new Error(`Unsupported filter ${kind}`);
};

const trimJobs = () => {
	while (jobs.size > 200) jobs.delete(jobs.keys().next().value as string);
};

const sourceOf = (owningRid: string, initial?: Description) => {
	if (
		initial?.type === "initialwithtransaction" &&
		initial.identifier?.startsWith(`${owningRid}:`)
	)
		return {
			dataset: owningRid,
			branch: initial.identifier.slice(owningRid.length + 1),
			viewRid: undefined,
		};
	if (
		initial?.type !== "restrictedView" ||
		initial.restrictedViewRid !== owningRid
	)
		return undefined;
	const view = restrictedViewInfo(owningRid);
	return view
		? { dataset: view.datasetRid, branch: view.branchId, viewRid: owningRid }
		: undefined;
};

const svc: Service = {
	name: "dataset-compute",
	prefix: "/contour/api/results/v3/owning-rid",
	handle: async (ctx) => {
		const match = ctx.path.match(
			/^\/contour\/api\/results\/v3\/owning-rid\/([^/]+)\/(compute-custom|jobs\/([^/]+))$/,
		);
		if (!match) return undefined;
		const datasetRid = decodeURIComponent(match[1]);
		if (ctx.method === "GET" && match[3]) {
			const job = jobs.get(decodeURIComponent(match[3]));
			if (!job) return undefined;
			return job.datasetRid === datasetRid &&
				(job.userId ? job.userId === currentUser().id : !restrictedViewInfo(datasetRid))
				? json(job.result)
				: json(
						{ errorCode: "NOT_FOUND", errorName: "Default:NotFound" },
						{ status: 404 },
					);
		}
		if (ctx.method !== "POST" || match[2] !== "compute-custom")
			return undefined;
		const request = await ctx.body();
		const chain: Description[] = [];
		let description: Description | undefined = request.descriptionToCompute;
		while (description && chain.length < 50) {
			chain.unshift(description);
			description = description.parent ?? description.setToFilter;
		}
		if (!["initialwithtransaction", "restrictedView"].includes(chain[0]?.type)) return undefined;
		const source = description ? undefined : sourceOf(datasetRid, chain[0]);
		if (!source)
			return json(
				{
					errorCode: "INVALID_ARGUMENT",
					errorName: "Default:InvalidArgument",
				},
				{ status: 400 },
			);
		const fields = schemaOf(source.dataset, source.branch)?.fields;
		if (!fields)
			return json(
				{
					errorCode: "NOT_FOUND",
					errorName: "Contour:DatasetViewNotFound",
					parameters: { datasetRid: source.dataset, branch: source.branch },
				},
				{ status: 404 },
			);
		const input = scan(source.dataset, undefined, source.branch);
		let plan: Plan = {
			kind: "project",
			input: source.viewRid ? guardView(input, source.viewRid, source.dataset) : input,
			columns: fields.map((field) => ({ name: field.name, expr: col(field.name) })),
		};
		try {
			for (const step of chain.slice(1)) {
				if (step.type === "filter") {
					const filters = step.filters ?? (step.filter ? [step.filter] : []);
					plan = {
						kind: "filter",
						input: plan,
						where: and(filters.map((filter) => compileFilter(fields, filter))),
					};
					continue;
				}
				if (step.type !== "orderBy")
					throw new Error(`Unsupported operation ${step.type}`);
				plan = {
					kind: "sort",
					input: plan,
					keys: (step.columns ?? []).map((column) => {
						if (!fieldMap(fields).has(column.identifier))
							throw new Error(`Unknown column ${column.identifier}`);
						return {
							expr: col(column.identifier),
							desc: step.sortDirection?.[column.identifier] === "DESCENDING",
						};
					}),
				};
			}
		} catch (error) {
			return json(
				{
					errorCode: "INVALID_ARGUMENT",
					errorName: "Default:InvalidArgument",
					parameters: { message: String(error) },
				},
				{ status: 400 },
			);
		}
		const limit =
			Number.isInteger(request.limit) && request.limit > 0
				? Math.min(request.limit, 10000)
				: 1000;
		const guarded =
			chain[0]?.type === "restrictedView"
				? guardView(plan, datasetRid, source.dataset)
				: plan;
		const result = await execute({ kind: "limit", input: guarded, limit });
		const indices = fields.map((field) =>
			result.columns.findIndex((column) => column.name === field.name),
		);
		const rows = result.rows.map((row) => indices.map((index) => row[index]));
		const jobId = crypto.randomUUID();
		jobs.set(jobId, {
			datasetRid,
			userId: source.viewRid ? currentUser().id : undefined,
			result: {
				progressPercentage: 100,
				latitudeResult: {
					"@type": "tablev2",
					columns: fields.map((field) => field.name),
					columnTypes: fields.map((field) => ({ customMetadata: {}, ...field })),
					results: fields.map((_field, index) => rows.map((row) => row[index])),
					resultSize: rows.length,
				},
			},
		});
		trimJobs();
		await saveJobs();
		return json({ jobId });
	},
};

export default svc;
