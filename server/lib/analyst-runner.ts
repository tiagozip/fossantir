import { visibilityFor } from "./access";
import { answerText } from "./llm-completion";
import type { CatalogModel } from "./llm-providers";
import { resources, schemaOf } from "./store";
import { executeSqlQuery } from "../services/foundry-sql-server";

export type AnalystAttempt = { sql: string; error: string };

export type AnalystStep = {
	stepId: string;
	parentStepId: string | null;
	branchId: string;
	question: string;
	sql: string | null;
	attempts: AnalystAttempt[];
	columns: { name: string; type: string }[];
	rows: unknown[][];
	rowCount: number;
	summary: string | null;
	error: string | null;
	createdAt: string;
};

export const MAX_REPAIRS = 3;
export const PREVIEW_ROWS = 20;

const forbidden = new Set([
	"insert",
	"update",
	"delete",
	"drop",
	"alter",
	"create",
	"truncate",
	"attach",
	"detach",
	"copy",
	"pragma",
	"call",
	"grant",
	"revoke",
	"merge",
	"replace",
	"install",
	"load",
	"export",
	"set",
	"vacuum",
	"checkpoint",
	"use",
]);

const literalPattern =
	/'(?:[^']|'')*'|"(?:[^"]|"")*"|`[^`]*`|--[^\n]*|\/\*[\s\S]*?\*\//g;

export const validateReadOnly = (raw: string) => {
	const sql = raw.trim().replace(/;\s*$/, "");
	if (!sql) return { ok: false as const, error: "the query is empty" };
	const bare = sql.replace(literalPattern, " ");
	if (bare.includes(";"))
		return { ok: false as const, error: "only a single statement is allowed" };
	if (!/^(select|with|\()/i.test(bare.trim()))
		return {
			ok: false as const,
			error: "only read-only SELECT queries are allowed",
		};
	const bad = bare
		.toLowerCase()
		.split(/[^a-z_]+/)
		.find((word) => forbidden.has(word));
	if (bad)
		return {
			ok: false as const,
			error: `the keyword ${bad.toUpperCase()} is not allowed in a read-only query`,
		};
	return { ok: true as const, sql };
};

export const extractSql = (text: string) => {
	const fenced = text.match(/```(?:sql)?\s*([\s\S]*?)```/i);
	return (fenced?.[1] ?? text).trim();
};

export const datasetContext = async (datasetRids?: string[]) => {
	const visible = await visibilityFor();
	return resources
		.filter(
			(resource) =>
				resource.type === "dataset" &&
				visible(resource.rid) &&
				(!datasetRids?.length || datasetRids.includes(resource.rid)),
		)
		.slice(0, 40)
		.map((resource) => {
			const fields = schemaOf(resource.rid)?.fields ?? [];
			return `table ${resource.name}(${fields.map((field) => `${field.name} ${field.type}`).join(", ")})`;
		})
		.join("\n");
};

const historyText = (history: AnalystStep[]) =>
	history
		.map(
			(step) =>
				`question: ${step.question}\nsql: ${step.sql ?? "none"}\nsummary: ${step.summary ?? step.error ?? "none"}`,
		)
		.join("\n\n");

const planPrompt = (
	question: string,
	context: string,
	history: AnalystStep[],
	failed: AnalystAttempt[],
) =>
	[
		"you write one read-only SQL query that answers the question over the tables below.",
		"reply with the SQL only, no prose. a single SELECT or WITH statement.",
		`tables:\n${context}`,
		history.length ? `earlier steps:\n${historyText(history)}` : "",
		`question: ${question}`,
		...failed.map(
			(attempt) =>
				`previous attempt:\n${attempt.sql}\nfailed with: ${attempt.error}\nfix the query.`,
		),
	]
		.filter(Boolean)
		.join("\n\n");

const summaryPrompt = (
	question: string,
	sql: string,
	columns: string[],
	rows: unknown[][],
	total: number,
) =>
	[
		"answer the question in two or three plain sentences using only the query result.",
		`question: ${question}`,
		`sql: ${sql}`,
		`columns: ${columns.join(", ")}`,
		`rows (${rows.length} of ${total}):\n${rows.map((row) => JSON.stringify(row)).join("\n")}`,
	].join("\n\n");

const messageOf = (error: unknown) =>
	error instanceof Error ? error.message : String(error);

export const runAnalysisStep = async ({
	model,
	question,
	datasetRids,
	history = [],
	parentStepId = null,
	branchId,
}: {
	model: CatalogModel;
	question: string;
	datasetRids?: string[];
	history?: AnalystStep[];
	parentStepId?: string | null;
	branchId: string;
}): Promise<AnalystStep> => {
	const step: AnalystStep = {
		stepId: crypto.randomUUID(),
		parentStepId,
		branchId,
		question,
		sql: null,
		attempts: [],
		columns: [],
		rows: [],
		rowCount: 0,
		summary: null,
		error: null,
		createdAt: new Date().toISOString(),
	};
	const context = await datasetContext(datasetRids);
	for (let attempt = 0; attempt <= MAX_REPAIRS; attempt++) {
		let sql = "";
		try {
			sql = extractSql(
				await answerText(
					model,
					planPrompt(question, context, history, step.attempts),
				),
			);
			const checked = validateReadOnly(sql);
			if (!checked.ok) throw new Error(checked.error);
			sql = checked.sql;
			const result = await executeSqlQuery(sql);
			step.sql = sql;
			step.columns = result.columns;
			step.rows = result.rows.slice(0, PREVIEW_ROWS);
			step.rowCount = result.rowCount;
			step.error = null;
			break;
		} catch (error) {
			step.attempts.push({ sql, error: messageOf(error) });
			step.error = messageOf(error);
		}
	}
	if (step.error) {
		step.sql = step.attempts.at(-1)?.sql || null;
		return step;
	}
	try {
		step.summary = (
			await answerText(
				model,
				summaryPrompt(
					question,
					step.sql as string,
					step.columns.map((column) => column.name),
					step.rows,
					step.rowCount,
				),
			)
		).trim();
	} catch (error) {
		step.error = `summary failed: ${messageOf(error)}`;
	}
	return step;
};
