import { kvGet, kvSet, pg } from "../db";
import { AccessDeniedError, assertAccess, claim, claimOf, unclaim, WRITE } from "../lib/access";
import { invalidArgument } from "../lib/conjure";
import { branches, isDataset, me, resources } from "../lib/store";
import { execute } from "../query/executor";
import { and, col, type Expr, lit, or, scan } from "../query/plan";
import { json, type Service } from "../router";
import {
	buildFallbacks,
	commit,
	fieldsOf,
	inputBranchOf,
	toCsv,
} from "./pipeline-executor";

type JobKind = "batch" | "streaming";
type JobSpec = { jobSpecRid: string; workflowVersion: number };

type Workflow = {
	rid: string;
	version: number;
	inputs: unknown[];
	outputs: Record<string, unknown>[];
	transformV2: Record<string, unknown>;
	displayName?: string;
	name?: string;
	parentFolderRid?: string;
	jobSpecs?: Partial<Record<JobKind, JobSpec>>;
	[key: string]: unknown;
};

const prefix = "/taurus/api";

const notFound = (name: string, parameters: Record<string, unknown>) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: name,
			errorInstanceId: crypto.randomUUID(),
			parameters,
		},
		{ status: 404 },
	);

const normalize = (
	rid: string,
	input: unknown,
	version: number,
	previous?: Workflow,
): Workflow => {
	const request = input as Partial<Workflow> & { workflow?: Partial<Workflow> };
	const source = request?.workflow ?? request ?? {};
	return {
		...source,
		displayName:
			source.displayName ?? source.name ?? previous?.displayName ?? previous?.name,
		parentFolderRid: source.parentFolderRid ?? previous?.parentFolderRid,
		rid,
		version,
		inputs: Array.isArray(source.inputs) ? source.inputs : [],
		outputs: Array.isArray(source.outputs) ? source.outputs : [],
		transformV2: source.transformV2 ?? {},
	};
};

type Condition = { column: string; operator: string; value?: unknown };
type Rule = {
	id?: string;
	name?: string;
	input?: string;
	enabled?: boolean;
	logic?: string;
	conditions?: Condition[];
};

const comparisons = new Set(["eq", "ne", "lt", "lte", "gt", "gte"]);

const ridOf = (ref: any): string | undefined =>
	typeof ref === "string"
		? ref
		: (ref?.datasetRid ?? ref?.dataset?.rid ?? ref?.dataset?.datasetRid ?? ref?.rid);

const outputRidOf = (output: Record<string, any>) =>
	ridOf(output) ?? ridOf(output.definition?.dataset) ?? ridOf(output.definition?.definition?.dataset);

const conditionExpr = ({ column, operator, value }: Condition): Expr => {
	if (typeof column !== "string" || !column)
		throw new Error("every rule condition needs a column");
	const arg = col(column);
	if (operator === "isNull") return { op: "isNull", arg };
	if (operator === "notNull") return { op: "not", arg: { op: "isNull", arg } };
	if (operator === "contains")
		return { op: "contains", arg, value: String(value ?? ""), caseSensitive: false };
	if (operator === "in" && Array.isArray(value))
		return { op: "in", arg, values: value as (string | number | boolean)[] };
	if (!comparisons.has(operator))
		throw new Error(`unsupported rule operator ${operator}`);
	return {
		op: operator as "eq",
		left: arg,
		right: lit(value as string | number | boolean | null),
	};
};

const ruleExpr = (rule: Rule): Expr => {
	const parts = (rule.conditions ?? []).map(conditionExpr);
	return rule.logic === "or" ? or(...parts) : and(...parts);
};

const executeWorkflow = async (workflow: Workflow, branch: string) => {
	const inputRids = workflow.inputs.flatMap((input) => {
		const rid = ridOf(input);
		return rid ? [rid] : [];
	});
	const rules = ((workflow.rules ?? []) as Rule[]).filter(
		(rule) => rule.enabled !== false,
	);
	const outputs = workflow.outputs.flatMap((output) => {
		const rid = outputRidOf(output);
		return rid ? [{ outputId: String(output.outputId ?? output.id ?? rid), datasetRid: rid }] : [];
	});
	if (outputs.length === 0) throw new Error("the workflow has no dataset output");
	for (const { datasetRid } of outputs) await assertAccess(datasetRid, WRITE);
	const names: string[] = [];
	const matches: Record<string, unknown>[] = [];
	const counts: Record<string, number> = {};
	for (const [index, rule] of rules.entries()) {
		const ruleId = rule.id ?? `rule-${index + 1}`;
		const inputRid = rule.input ?? inputRids[0];
		if (!inputRid || !isDataset(inputRid))
			throw new Error(`rule ${ruleId} has no dataset input`);
		const result = await execute(
			{ kind: "filter", input: scan(inputRid), where: ruleExpr(rule) },
			{ branchId: inputBranchOf(inputRid, branch), maxRows: 0 },
		);
		const columns = result.columns.map((c) => c.name);
		for (const name of columns) if (!names.includes(name)) names.push(name);
		counts[ruleId] = result.rows.length;
		for (const row of result.rows as unknown[][])
			matches.push({
				...Object.fromEntries(columns.map((name, i) => [name, row[i]])),
				rule_id: ruleId,
				rule_name: rule.name ?? ruleId,
			});
	}
	const header = [...names, "rule_id", "rule_name"];
	const rows = matches.map((match) => header.map((name) => match[name] ?? null));
	const sample = header.map((name) => ({
		name,
		type: matches.some((m) => typeof m[name] === "number") ? "DOUBLE" : "VARCHAR",
	}));
	const written = outputs.map(({ outputId, datasetRid }) => {
		if (!branches.some((b) => b.datasetRid === datasetRid && b.id === branch))
			throw new Error(`dataset ${datasetRid} has no branch ${branch}`);
		const transactionRid = commit(
			datasetRid,
			branch,
			"SNAPSHOT",
			"rule-matches.csv",
			toCsv(header, rows),
			fieldsOf({ columns: sample as any, rows }),
			false,
		);
		return { outputId, datasetRid, transactionRid, rowCount: rows.length };
	});
	return { outputs: written, matchesByRule: counts };
};

const recordRun = async (rid: string, entry: Record<string, unknown>) => {
	const rows = await pg`select workflow from taurus_workflows where rid = ${rid}`;
	if (rows.length === 0) return;
	const workflow = rows[0].workflow as Workflow;
	const runs = [entry, ...((workflow.runs as unknown[]) ?? [])].slice(0, 50);
	await pg`update taurus_workflows set workflow = ${{ ...workflow, runs } as any} where rid = ${rid}`;
};

const runWorkflow = async (rid: string, workflow: Workflow, branch: string) => {
	const startedAt = new Date().toISOString();
	try {
		const result = await executeWorkflow(workflow, branch);
		const run = {
			runId: crypto.randomUUID(),
			status: "SUCCEEDED",
			branch,
			workflowVersion: workflow.version,
			startedAt,
			finishedAt: new Date().toISOString(),
			...result,
		};
		await recordRun(rid, run);
		return run;
	} catch (caught) {
		if (caught instanceof AccessDeniedError) throw caught;
		const run = {
			runId: crypto.randomUUID(),
			status: "FAILED",
			branch,
			workflowVersion: workflow.version,
			startedAt,
			finishedAt: new Date().toISOString(),
			error: caught instanceof Error ? caught.message : String(caught),
		};
		await recordRun(rid, run);
		return run;
	}
};

buildFallbacks.push(async (datasetRid, branch) => {
	const rows = await pg`select rid, workflow from taurus_workflows`;
	const owner = rows.find((row: any) =>
		(row.workflow as Workflow).outputs?.some((o) => outputRidOf(o) === datasetRid),
	);
	if (!owner) return undefined;
	const run = await runWorkflow(owner.rid, owner.workflow as Workflow, branch);
	if (run.status !== "SUCCEEDED") throw new Error(String(run.error));
	return {
		transactionRid: run.outputs?.find((o) => o.datasetRid === datasetRid)?.transactionRid,
	};
});

const register = (
	workflow: Workflow,
	row: { created_at: Date; updated_at: Date },
) => {
	const given = workflow.displayName ?? workflow.name;
	const name = given ? String(given) : "Untitled rule workflow";
	const parent =
		typeof workflow.parentFolderRid === "string" ? workflow.parentFolderRid : null;
	const createdAt = row.created_at.toISOString();
	const updatedAt = row.updated_at.toISOString();
	const existing = resources.find((resource) => resource.rid === workflow.rid);
	if (existing) {
		existing.name = name;
		existing.parent = parent;
		existing.updatedAt = updatedAt;
		return;
	}
	resources.push({
		rid: workflow.rid,
		name,
		type: "workflow",
		parent,
		createdBy: me.id,
		createdAt,
		updatedAt,
	});
};

const unregister = (rid: string) => {
	const index = resources.findIndex((resource) => resource.rid === rid);
	if (index >= 0) resources.splice(index, 1);
};

for (const row of await pg`select workflow, created_at, updated_at from taurus_workflows`)
	register(row.workflow, { created_at: row.created_at, updated_at: row.updated_at });

const svc: Service = {
	name: "taurus",
	prefix,
	handle: async ({ path, method, body }) => {
		const rest = path.slice(prefix.length);

		const migration = rest.match(/^\/migration\/([^/]+)$/);
		if (migration) {
			const archetypeWorkflowRid = decodeURIComponent(migration[1]);
			if (!archetypeWorkflowRid.startsWith("ri."))
				return invalidArgument(undefined, { archetypeWorkflowRid });
			if (method === "GET") return json((await kvGet("taurus-migrations", archetypeWorkflowRid)) ?? null);
			if (method === "DELETE") {
				await pg`delete from kv where namespace = 'taurus-migrations' and key = ${archetypeWorkflowRid}`;
				if (claimOf(archetypeWorkflowRid)?.kind === "workflow-migration") unclaim(archetypeWorkflowRid);
				return json(null);
			}
			if (method === "PUT") {
				const update = await body();
				const prior = await kvGet<Record<string, unknown>>("taurus-migrations", archetypeWorkflowRid);
				const stateTypes: Record<string, string> = { initiateMigration: "initiatedMigration", migrateWorkflowConfiguration: "migratedWorkflowConfiguration", migrateRuleEditor: "migratedRuleEditor", cleanModuleLinks: "cleanedModuleLinks", completeMigration: "completedMigration" };
				const stateType = stateTypes[update?.type];
				if (!stateType || typeof update[update.type] !== "object")
					return json({ errorName: "Default:InvalidArgument", parameters: { message: "Invalid migration update" } }, 400);
				if (!prior && update.type !== "initiateMigration")
					return json({ errorName: "Default:Conflict", parameters: { message: "Migration has not been initiated" } }, 409);
				const state = { type: stateType, [stateType]: update[update.type] };
				const saved = {
					archetypeWorkflowRid,
					migration: {
						config: update?.initiateMigration?.config ?? (prior?.migration as Record<string, unknown> | undefined)?.config ?? {},
						state,
					},
					updatedAt: new Date().toISOString(),
				};
				await kvSet("taurus-migrations", archetypeWorkflowRid, saved);
				claim(archetypeWorkflowRid, "workflow-migration");
				return json(saved);
			}
		}

		const jobSpec = rest.match(/^\/([^/]+)\/(jobSpec|jobSpecStatus|jobSpecStatusByJobType)$/);
		if (jobSpec) {
			const rid = decodeURIComponent(jobSpec[1]);
			const rows = await pg`select workflow from taurus_workflows where rid = ${rid}`;
			if (rows.length === 0) return notFound("Taurus:WorkflowNotFound", { workflowRid: rid });
			const workflow = rows[0].workflow as Workflow;
			if (jobSpec[2] === "jobSpec" && method === "POST") {
				const input = (await body()) ?? {};
				const jobType = input.jobType === "streaming" ? "streaming" : "batch";
				const stored = { ...input, jobSpecRid: input.jobSpecRid ?? `ri.taurus.main.job-spec.${crypto.randomUUID()}`, workflowRid: rid, workflowVersion: workflow.version, updatedAt: new Date().toISOString() };
				await pg`update taurus_workflows set workflow = jsonb_set(workflow, '{jobSpecs}', coalesce(workflow->'jobSpecs', '{}'::jsonb) || ${{ [jobType]: stored }}::jsonb), updated_at = now() where rid = ${rid}`;
				return json({ jobSpec: stored });
			}
			if (method === "GET" && jobSpec[2] !== "jobSpec") {
				const statusOf = (kind: JobKind) => {
					const spec = workflow.jobSpecs?.[kind];
					if (!spec) return null;
					const contextKind = kind === "batch" ? "spark" : "streaming";
					return { type: "upToDate", upToDate: { v1: { creationContext: { type: contextKind, [contextKind]: { workflowVersion: spec.workflowVersion } }, jobSpecRid: spec.jobSpecRid } } };
				};
				const statuses = { batch: statusOf("batch"), streaming: statusOf("streaming") };
				if (jobSpec[2] === "jobSpecStatus") return json(statuses.batch ?? statuses.streaming);
				return json(statuses);
			}
		}

		if (rest === "/workflow" && method === "POST") {
			const rid = `ri.taurus.main.workflow.${crypto.randomUUID()}`;
			const workflow = normalize(rid, await body(), 1);
			const [row] = await pg`insert into taurus_workflows (rid, version, workflow) values (${rid}, ${1}, ${pg.json(workflow)}) returning created_at, updated_at`;
			register(workflow, { created_at: row.created_at, updated_at: row.updated_at });
			return json({ workflowRid: rid, workflow });
		}

		const output = rest.match(
			/^\/workflow\/([^/]+)\/output\/([^/]+)\/([^/]+)$/,
		);
		if (output && method === "GET") {
			const [, rid, outputId, outputVersion] = output.map(decodeURIComponent);
			const rows =
				await pg`select workflow from taurus_workflows where rid = ${rid}`;
			if (rows.length === 0)
				return notFound("Taurus:WorkflowNotFound", { workflowRid: rid });
			const workflow = rows[0].workflow as Workflow;
			const found = workflow.outputs.find(
				(o) => (o.outputId ?? o.id) === outputId,
			);
			if (!found)
				return notFound("Default:NotFound", {
					workflowRid: rid,
					outputId,
					outputVersion,
				});
			return json({ output: found });
		}

		const action = rest.match(/^\/workflow\/([^/]+)\/(execute|runs)$/);
		if (action) {
			const [, rawRid, verb] = action;
			const rid = decodeURIComponent(rawRid);
			const rows = await pg`select workflow from taurus_workflows where rid = ${rid}`;
			if (rows.length === 0)
				return notFound("Taurus:WorkflowNotFound", { workflowRid: rid });
			const workflow = rows[0].workflow as Workflow;
			if (verb === "runs" && method === "GET")
				return json({ runs: workflow.runs ?? [] });
			if (verb !== "execute" || method !== "POST") return undefined;
			const input = (await body()) as { branch?: string } | undefined;
			const run = await runWorkflow(rid, workflow, input?.branch ?? "master");
			return json(run, { status: run.status === "SUCCEEDED" ? 200 : 400 });
		}

		const single = rest.match(/^\/workflow\/([^/]+)$/);
		if (!single) return undefined;
		const rid = decodeURIComponent(single[1]);

		if (method === "GET") {
			const rows =
				await pg`select workflow from taurus_workflows where rid = ${rid}`;
			if (rows.length === 0)
				return notFound("Taurus:WorkflowNotFound", { workflowRid: rid });
			return json({ workflow: rows[0].workflow });
		}

		if (method === "PUT") {
			const [previous] =
				await pg`select version, workflow from taurus_workflows where rid = ${rid}`;
			if (!previous)
				return notFound("Taurus:WorkflowNotFound", { workflowRid: rid });
			const version = previous.version + 1;
			const prior = previous.workflow as Workflow;
			const workflow = {
				...normalize(rid, await body(), version, prior),
				...(prior.runs ? { runs: prior.runs } : {}),
				jobSpecs: prior.jobSpecs,
			};
			const [row] = await pg`update taurus_workflows set version = ${version}, workflow = ${pg.json(workflow)}, updated_at = now() where rid = ${rid} returning created_at, updated_at`;
			if (!row)
				return notFound("Taurus:WorkflowNotFound", { workflowRid: rid });
			register(workflow, { created_at: row.created_at, updated_at: row.updated_at });
			return json({ workflow });
		}

		if (method === "DELETE") {
			const rows =
				await pg`select rid from taurus_workflows where rid = ${rid}`;
			if (rows.length === 0)
				return notFound("Taurus:WorkflowNotFound", { workflowRid: rid });
			await pg`delete from taurus_workflows where rid = ${rid}`;
			unregister(rid);
			return json({});
		}

		return undefined;
	},
};

export default svc;
