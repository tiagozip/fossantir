import { DuckDBInstance, type DuckDBConnection, StatementType } from "@duckdb/node-api";
import { assertAccess } from "../lib/access";
import { failedPrecondition, invalidArgument, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";
import { workbooks } from "./vector";

type Result = { successful: boolean; stdout: string; stderr: string; visualizations: unknown[] };
type Job = { scope: string; expires: number; result?: Result; connection?: DuckDBConnection };
const jobs = new Map<string, Job>();
const running = new Set<Job>();
const output = (stdout: string, stderr = ""): Result => ({ successful: !stderr, stdout, stderr, visualizations: [] });
const cancel = (job: Job) => {
	if (job.result) return;
	job.result = output("", "Command cancelled");
	job.connection?.interrupt();
};

const evaluate = async (job: Job, command: string) => {
	let deadline: ReturnType<typeof setTimeout> | undefined;
	try {
		const instance = await DuckDBInstance.create(":memory:", {
			enable_external_access: "false", autoinstall_known_extensions: "false",
			autoload_known_extensions: "false", lock_configuration: "true", threads: "1", memory_limit: "64MB",
		});
		try {
			if (job.result) return;
			const connection = await instance.connect();
			job.connection = connection;
			try {
				if (job.result) return;
				const statements = await connection.extractStatements(command);
				if (statements.count !== 1) throw new Error("Expected one SQL statement");
				const statement = await statements.prepare(0);
				try {
					if (statement.statementType !== StatementType.SELECT) throw new Error("Only SELECT statements are supported");
					if (job.result) return;
					deadline = setTimeout(() => cancel(job), 5_000);
					const reader = await statement.runAndRead();
					await reader.readUntil(100);
					job.result ??= output(JSON.stringify({ columns: reader.columnNames(), rows: reader.getRowsJson().slice(0, 100) }).slice(0, 64_000));
				} finally {
					statement.destroySync();
				}
			} finally {
				job.connection = undefined;
				connection.closeSync();
			}
		} finally {
			instance.closeSync();
		}
	} catch (error) {
		job.result ??= output("", String(error).slice(0, 1024));
	} finally {
		clearTimeout(deadline);
		running.delete(job);
	}
};

const service = (prefix: string, name: string): Service => ({
	name, prefix,
	async handle({ path, method, body }) {
		if (method !== "POST") return undefined;
		const match = /^\/([^/]+)\/branches\/([^/]+)\/consoles\/([^/]+)\/(executeCommand|poll|cancelCommand|reset)$/.exec(path.slice(prefix.length));
		if (!match) return undefined;
		const [, rid, branch, consoleId, action] = match.map(decodeURIComponent);
		if (!workbooks.get(rid)?.branches.has(branch)) return resourceNotFound();
		await assertAccess(rid);
		const request = await body();
		if (typeof request?.language !== "string") return invalidArgument();
		const scope = JSON.stringify([currentUser().id, rid, branch, consoleId, request.language]);
		for (const [id, job] of jobs) if (job.expires <= Date.now() && job.result) jobs.delete(id);
		if (action === "reset") {
			for (const [id, job] of jobs) {
				if (job.scope !== scope) continue;
				cancel(job);
				jobs.delete(id);
			}
			return json({ successful: true, scope: [] });
		}
		if (action === "executeCommand") {
			if (typeof request.command !== "string" || !request.command.trim() || request.command.length > 16_384) return invalidArgument();
			if (request.language !== "SQL") return json({ stderr: "Only SQL console commands are supported" });
			if (jobs.size >= 128 || running.size >= 4) return failedPrecondition();
			const resultId = crypto.randomUUID();
			const job: Job = { scope, expires: Date.now() + 300_000 };
			jobs.set(resultId, job);
			running.add(job);
			void evaluate(job, request.command);
			return json({ resultId });
		}
		if (typeof request.resultId !== "string") return invalidArgument();
		const job = jobs.get(request.resultId);
		if (!job || job.scope !== scope) return resourceNotFound();
		if (action === "cancelCommand") {
			cancel(job);
			return new Response(null, { status: 204 });
		}
		if (!job.result) return json({ type: "partialResult", partialResult: { resultHash: "pending", ...output("") } });
		return json({ type: "result", result: job.result });
	},
});

export default service("/vector/api/workbooks", "workbook-console");
export const consoleBridge = service("/ai-fde/api/workbooks", "workbook-console-bridge");
