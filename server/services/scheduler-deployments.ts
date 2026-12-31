import { pg } from "../db";
import { conjureErrorResponse, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";
import { deploymentCanManage, deploymentSchedule, latestDeploymentRun, runDeploymentSchedule } from "./scheduler";

type ParameterValue =
	| { type: "stringValue"; stringValue: string }
	| { type: "booleanValue"; booleanValue: boolean }
	| { type: "integerValue"; integerValue: number }
	| { type: "doubleValue"; doubleValue: number };
type Parameter = { parameterId: string; parameterValue: ParameterValue };
type DeploymentRow = { rid: string; schedule_rid: string; key_value: ParameterValue; parameter_values: Parameter[] };
const prefix = "/scheduler/api/deployments";
const invalid = () => conjureErrorResponse("INVALID_ARGUMENT");
const denied = () => conjureErrorResponse("PERMISSION_DENIED");
const missing = (rid: string) => resourceNotFound("Default:NotFound", { deploymentRid: rid });
const scheduleMissing = (rid: string) => resourceNotFound("Scheduler:ScheduleNotFound", { scheduleRid: rid });
const parameterValueOf = (input: unknown): ParameterValue | undefined => {
	if (!input || typeof input !== "object" || !("type" in input)) return;
	if (input.type === "stringValue" && "stringValue" in input && typeof input.stringValue === "string") return { type: input.type, stringValue: input.stringValue };
	if (input.type === "booleanValue" && "booleanValue" in input && typeof input.booleanValue === "boolean") return { type: input.type, booleanValue: input.booleanValue };
	if (input.type === "integerValue" && "integerValue" in input && typeof input.integerValue === "number" && Number.isSafeInteger(input.integerValue)) return { type: input.type, integerValue: input.integerValue };
	if (input.type === "doubleValue" && "doubleValue" in input && typeof input.doubleValue === "number" && Number.isFinite(input.doubleValue)) return { type: input.type, doubleValue: input.doubleValue };
};
const parametersOf = (input: unknown): Parameter[] | undefined => {
	if (!Array.isArray(input)) return;
	const values = new Map<string, Parameter>();
	for (const entry of input) {
		const parameterId = entry?.parameterId;
		const parameterValue = parameterValueOf(entry?.parameterValue);
		if (typeof parameterId !== "string" || !parameterId || !parameterValue || values.has(parameterId)) return;
		values.set(parameterId, { parameterId, parameterValue });
	}
	return [...values.values()];
};
const view = (row: DeploymentRow) => ({ deploymentRid: row.rid, scheduleRid: row.schedule_rid, deploymentKeyValue: row.key_value, parameterValues: row.parameter_values, deploymentChannel: { type: "catalog", catalog: deploymentSchedule(row.schedule_rid)?.action.runBuild.branch ?? "master" } });
const read = async (rid: string) => (await pg<DeploymentRow[]>`select * from scheduler_deployments where rid = ${rid}`)[0];

const operations = new Set(["create-deployment", "get-deployment", "update-deployment", "delete-deployment", "get-latest-deployments-and-runs", "run-deployment", "upsert-and-run-deployment", "upsert-and-run-deployment-on-behalf"]);

export default {
	name: "scheduler-deployments",
	prefix,
	async handle({ method, path, body, req }) {
		const route = path.slice(prefix.length + 1);
		const count = /^schedule\/([^/]+)\/count$/.exec(route);
		if (method === "GET" && count) {
			const scheduleRid = decodeURIComponent(count[1]);
			const schedule = deploymentSchedule(scheduleRid);
			if (!schedule) return scheduleMissing(scheduleRid);
			if (!deploymentCanManage(schedule)) return denied();
			const [result] = await pg`select count(*)::integer as count from scheduler_deployments where schedule_rid = ${scheduleRid}`;
			return json(result.count);
		}
		if (method !== "POST" || !operations.has(route)) return;
		const input = await body();
		const user = currentUser();
		const upsert = route === "upsert-and-run-deployment" || route === "upsert-and-run-deployment-on-behalf";
		const onBehalfOf = route === "upsert-and-run-deployment-on-behalf" ? req.headers.get("On-Behalf-Of") : null;
		if (route === "upsert-and-run-deployment-on-behalf" && !onBehalfOf) return invalid();
		if (onBehalfOf && onBehalfOf !== user.id && !user.isAdmin) return denied();
		if (route === "create-deployment" || route === "get-latest-deployments-and-runs" || upsert) {
			const { scheduleRid } = input ?? {};
			if (typeof scheduleRid !== "string") return invalid();
			const schedule = deploymentSchedule(scheduleRid);
			if (!schedule) return scheduleMissing(scheduleRid);
			if (!deploymentCanManage(schedule)) return denied();
			if (route === "get-latest-deployments-and-runs") {
				const { pageSize = 50, pageToken = "" } = input;
				if (!Number.isInteger(pageSize) || pageSize < 1 || typeof pageToken !== "string") return invalid();
				const limit = Math.min(200, pageSize);
				const rows = await pg<DeploymentRow[]>`select * from scheduler_deployments where schedule_rid = ${scheduleRid} and rid > ${pageToken} order by rid limit ${limit + 1}`;
				const page = rows.slice(0, limit);
				return json({ deploymentAndRuns: page.map((row) => ({ deployment: view(row), latestRun: latestDeploymentRun(row.rid) })), nextPageToken: rows.length > limit ? page.at(-1)?.rid : null });
			}
			const keyValue = parameterValueOf(input.deploymentKeyValue);
			const parameters = parametersOf(input.parameterValues ?? []);
			if (!keyValue || !parameters) return invalid();
			const rid = `ri.scheduler.main.deployment.${crypto.randomUUID()}`;
			const [row] = upsert
				? await pg<DeploymentRow[]>`insert into scheduler_deployments (rid, schedule_rid, key_value, parameter_values) values (${rid}, ${scheduleRid}, ${keyValue}, ${parameters as object}) on conflict (schedule_rid, key_value) do update set parameter_values = excluded.parameter_values returning *`
				: await pg<DeploymentRow[]>`insert into scheduler_deployments (rid, schedule_rid, key_value, parameter_values) values (${rid}, ${scheduleRid}, ${keyValue}, ${parameters as object}) on conflict (schedule_rid, key_value) do nothing returning *`;
			if (!row) return json({ errorCode: "CONFLICT", errorName: "Scheduler:DeploymentAlreadyExists" }, { status: 409 });
			if (!upsert) return json(view(row));
			const run = await runDeploymentSchedule(schedule, row.rid, row.parameter_values, onBehalfOf ?? user.id);
			return run ? json({ deployment: view(row), run }) : invalid();
		}
		const locator = input?.deployment;
		if (locator?.type !== "byDeploymentRid" || typeof locator.byDeploymentRid !== "string") return invalid();
		const rid = locator.byDeploymentRid;
		const row = await read(rid);
		if (!row) return missing(rid);
		const schedule = deploymentSchedule(row.schedule_rid);
		if (!schedule) return scheduleMissing(row.schedule_rid);
		if (!deploymentCanManage(schedule)) return denied();
		if (route === "get-deployment") return json(view(row));
		if (route === "delete-deployment") {
			await pg`delete from scheduler_deployments where rid = ${rid}`;
			return new Response(null, { status: 204 });
		}
		if (route === "update-deployment") {
			const parameters = parametersOf(input.parameterValues);
			if (!parameters) return invalid();
			const [updated] = await pg<DeploymentRow[]>`update scheduler_deployments set parameter_values = ${parameters as object} where rid = ${rid} returning *`;
			return updated ? json(view(updated)) : missing(rid);
		}
		const run = await runDeploymentSchedule(schedule, row.rid, row.parameter_values, user.id);
		return run ? json(run) : invalid();
	},
} satisfies Service;
