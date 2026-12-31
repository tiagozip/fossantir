import { migrate, pg } from "../db";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { translateGraph } from "../lib/pbx-translate";
import { execute } from "../query/executor";
import { json, type Service } from "../router";
import { foundryType } from "./pipeline-executor";

const prefix = "/eddie/api/unit-test-preview";
const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const error = (message: string) => ({ type: "error", error: { type: "generic", generic: { message } } });
const result = (value: unknown) => json({ result: value });

const preview = async (input: Record<string, unknown>) => {
	const pipeline = record(input.pipeline);
	const test = record(input.test);
	const node = record(input.nodeToPreview);
	const transform = String(node.transform);
	if (Array.isArray(input.testData) && input.testData.length) return error("Inline test data sources are not supported by the local preview engine");
	try {
		const [output] = await translateGraph({ ...pipeline, targets: [{
			datasetRid: "unit-test-preview",
			source: { type: "transform", transform: { instantiatedTransformId: transform } },
		}] }, { parameters: record(test.parameters) });
		const { columns, rows } = await execute(output.plan, { maxRows: 100 });
		const header = columns.map(({ name, type }) => {
			const primitive = foundryType(type).toLowerCase();
			const kind = ["array", "struct", "map"].includes(primitive) ? "string" : primitive;
			return { name, type: { types: [{ physicalType: { type: kind, [kind]: {} } }] } };
		});
		const tabular = {
			header,
			rows: rows.map((row) => row.map((value) => typeof value === "bigint" ? value.toString() : value)),
			warnings: [],
		};
		const outputId = typeof input.outputId === "string" ? input.outputId : "dataset";
		return { type: "success", success: { pipelineUnitTest: { results: { [outputId]: { type: "tabular", tabular } } } } };
	} catch {
		return error("The selected transform could not be evaluated by the local pipeline preview engine");
	}
};

export default {
	name: "unit-test-preview",
	prefix,
	async handle(ctx) {
		const action = ctx.path.slice(prefix.length);
		if (ctx.method !== "POST" || !["/request", "/cancel", "/result"].includes(action)) return undefined;
		const raw = record(await ctx.body());
		const owner = currentUser().id;
		await migrate();
		if (action === "/request") {
			const input = record(raw.pipelineUnitTest ?? raw);
			const node = record(input.nodeToPreview);
			const transforms = record(input.pipeline).transforms;
			if (!Array.isArray(transforms) || transforms.length > 500 || node.type !== "transform" || typeof node.transform !== "string" || !transforms.some((entry) => record(entry).id === node.transform)) return invalidArgument();
			const jobId = crypto.randomUUID();
			await pg`insert into eddie_unit_test_previews (job_id, owner_id, status, input) values (${jobId}, ${owner}, 'PENDING', ${input})`;
			return result({ type: "success", success: { jobId } });
		}
		const jobId = raw.jobId;
		if (typeof jobId !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(jobId)) return invalidArgument();
		const missing = () => resourceNotFound("UnitTestPreview:JobNotFound", { jobId });
		if (action === "/cancel") {
			const [job] = await pg`update eddie_unit_test_previews set status = case when status in ('PENDING', 'RUNNING') then 'CANCELLED' else status end where job_id = ${jobId} and owner_id = ${owner} returning job_id`;
			return job ? new Response(null, { status: 204 }) : missing();
		}
		const [claimed] = await pg`update eddie_unit_test_previews set status = 'RUNNING' where job_id = ${jobId} and owner_id = ${owner} and status = 'PENDING' returning input`;
		if (claimed) {
			const output = await preview(claimed.input);
			await pg`update eddie_unit_test_previews set status = 'FINISHED', result = ${output} where job_id = ${jobId} and status = 'RUNNING'`;
		}
		const [row] = await pg`select status, result from eddie_unit_test_previews where job_id = ${jobId} and owner_id = ${owner}`;
		if (!row) return missing();
		if (row.status === "CANCELLED") return result(error("Preview cancelled"));
		return result(row.result ?? { type: "pending", pending: { jobId } });
	},
} satisfies Service;
