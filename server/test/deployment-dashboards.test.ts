import { expect, test } from "bun:test";
import { pg } from "../db";
import { dispatch, loadServices } from "../router";
import { containers, deployments } from "../services/code-workspaces";

const root = "/foundry-container-service/api";
const operationPaths = [
	"/deployments/{deploymentRid}/dashboards",
	"/deployments/{deploymentRid}/dashboards/{dashboardRid}",
];

const call = async (
	method: string,
	path: string,
	input?: unknown,
	expected = 200,
) => {
	expect(
		operationPaths.some((template) =>
			new RegExp(`^${template.replace(/\{[^}]+\}/g, "[^/]+")}$`).test(path),
		),
	).toBe(true);
	const url = new URL(`http://localhost${root}${path}`);
	const response = await dispatch(
		new Request(url, {
			method,
			headers: { "content-type": "application/json" },
			body: input === undefined ? undefined : JSON.stringify(input),
		}),
		url,
		url.pathname,
	);
	expect(response?.status).toBe(expected);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response.status === 204 ? undefined : response.json();
};

test("deployment dashboards register, update, list and unregister persisted definitions", async () => {
	await loadServices();
	const containerRid = `ri.foundry-container-service.main.container.${crypto.randomUUID()}`;
	const deploymentRid = `ri.foundry-container-service.main.deployment.${crypto.randomUUID()}`;
	const dashboardRid = `ri.compass.main.dashboard.${crypto.randomUUID()}`;
	containers.push({
		rid: containerRid,
		name: "Dashboard test",
		kind: "JUPYTER",
		repositoryRid: null,
		projectRid: null,
		license: null,
		createdBy: "admin",
		createdAt: "",
		updatedAt: "",
	});
	deployments.push({
		deploymentRid,
		containerRid,
		branch: "master",
		versionId: null,
		externalId: null,
		status: "RUNNING",
		sessionToken: "",
		url: "",
		createdBy: "admin",
		createdAt: "",
	});
	const dashboards = `/deployments/${deploymentRid}/dashboards`;
	const dashboard = `${dashboards}/${dashboardRid}`;
	const first = {
		imageRid: "ri.foundry-container-service.main.image.python",
		command: ["python", "app.py"],
		environmentVariables: { PORT: "8080" },
	};
	expect(await call("POST", dashboard, { definition: first })).toEqual(first);
	expect(await call("GET", dashboard)).toEqual(first);
	expect(await call("GET", dashboards)).toEqual({
		dashboards: { [dashboardRid]: first },
	});
	const second = { ...first, environmentVariables: { PORT: "9000" } };
	expect(await call("POST", dashboard, { definition: second })).toEqual(second);
	const [stored] = await pg`select definition from deployment_dashboards where deployment_rid = ${deploymentRid} and dashboard_rid = ${dashboardRid}`;
	expect(stored.definition).toEqual(second);
	const otherDeploymentRid = `ri.foundry-container-service.main.deployment.${crypto.randomUUID()}`;
	deployments.push({
		deploymentRid: otherDeploymentRid,
		containerRid,
		branch: "master",
		versionId: null,
		externalId: null,
		status: "RUNNING",
		sessionToken: "",
		url: "",
		createdBy: "admin",
		createdAt: "",
	});
	expect(await call("GET", `/deployments/${otherDeploymentRid}/dashboards`)).toEqual({
		dashboards: {},
	});
	const otherDashboard = `/deployments/${otherDeploymentRid}/dashboards/${dashboardRid}`;
	expect(await call("POST", otherDashboard, { definition: first })).toEqual(first);
	expect(await call("GET", dashboard)).toEqual(second);
	expect(await call("POST", dashboard, {}, 400)).toMatchObject({
		errorCode: "INVALID_ARGUMENT",
	});
	expect(
		await call("GET", `/deployments/missing/dashboards`, undefined, 404),
	).toMatchObject({ parameters: { deploymentRid: "missing" } });
	const secondDashboard = `ri.compass.main.dashboard.${crypto.randomUUID()}`;
	expect(
		await call("POST", `${dashboards}/${secondDashboard}`, {
			definition: first,
		}),
	).toEqual(first);
	expect(await call("GET", dashboards)).toEqual({
		dashboards: { [dashboardRid]: second, [secondDashboard]: first },
	});
	await call("DELETE", `${dashboards}/${secondDashboard}`, undefined, 204);
	await call("DELETE", `${dashboards}/${secondDashboard}`, undefined, 404);
	await call("DELETE", dashboard, undefined, 204);
	expect(await call("GET", dashboards)).toEqual({ dashboards: {} });
	expect(await call("GET", otherDashboard)).toEqual(first);
	await call("DELETE", otherDashboard, undefined, 204);
	expect(await call("GET", dashboard, undefined, 404)).toMatchObject({
		parameters: { deploymentRid, dashboardRid },
	});
});
