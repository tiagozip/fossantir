import { migrate, pg, transaction } from "../db";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { assertAccess, READ, WRITE } from "../lib/access";
import { json, type Service } from "../router";
import { deployments } from "./code-workspaces";

const prefix = "/foundry-container-service/api/deployments";

type DashboardRow = {
	deployment_rid: string;
	dashboard_rid: string;
	definition: unknown;
};

const missingDeployment = (deploymentRid: string) =>
	resourceNotFound("Default:NotFound", {
		deploymentRid,
	});
const missingDashboard = (deploymentRid: string, dashboardRid: string) =>
	resourceNotFound("Default:NotFound", {
		deploymentRid,
		dashboardRid,
	});

const svc: Service = {
	name: "deployment-dashboards",
	prefix,
	handle: async ({ path, method, body }) => {
		const match = path
		.slice(prefix.length)
		.match(/^\/([^/]+)\/dashboards(?:\/([^/]+))?$/);
		if (!match) return;
		const deploymentRid = decodeURIComponent(match[1]);
		const dashboardRid = match[2] ? decodeURIComponent(match[2]) : undefined;
		const deployment = deployments.find((entry) => entry.deploymentRid === deploymentRid);
		if (!deployment) return missingDeployment(deploymentRid);
		await assertAccess(deployment.containerRid, method === "GET" ? READ : WRITE);
		await migrate();
		if (!dashboardRid && method === "GET") {
			const rows =
				(await pg`select dashboard_rid, definition from deployment_dashboards where deployment_rid = ${deploymentRid} order by dashboard_rid`) as DashboardRow[];
			return json({
				dashboards: Object.fromEntries(
					rows.map((row) => [row.dashboard_rid, row.definition]),
				),
			});
		}
		if (!dashboardRid) return;
		if (method === "GET") {
			const [row] =
				(await pg`select * from deployment_dashboards where deployment_rid = ${deploymentRid} and dashboard_rid = ${dashboardRid}`) as DashboardRow[];
			return row ? json(row.definition) : missingDashboard(deploymentRid, dashboardRid);
		}
		if (method === "POST") {
			const input = (await body()) as { definition?: unknown };
			if (
				!input ||
				typeof input !== "object" ||
				typeof input.definition !== "object" ||
				input.definition === null ||
				Array.isArray(input.definition)
			)
				return invalidArgument("Default:InvalidArgument", { field: "definition" });
			return transaction(async () => {
				await pg`insert into deployment_dashboards (deployment_rid, dashboard_rid, definition) values (${deploymentRid}, ${dashboardRid}, ${input.definition as object}) on conflict (deployment_rid, dashboard_rid) do update set definition = excluded.definition, updated_at = now()`;
				return json(input.definition);
			});
		}
		if (method !== "DELETE") return;
		const deleted =
			await pg`delete from deployment_dashboards where deployment_rid = ${deploymentRid} and dashboard_rid = ${dashboardRid} returning dashboard_rid`;
		return deleted.length
			? new Response(null, { status: 204 })
			: missingDashboard(deploymentRid, dashboardRid);
	},
};

export default svc;
