import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { setWorkloadProvider } from "../lib/compute";
import { createObjective, createSubmission, saveObjectiveEngine, setConfig } from "../lib/objectives";
import service from "../services/foundryml-deployments";

const paths = {
	profiles: "/deployment/management/v1/configuration/computeServiceProfiles",
	details: "/deployment/management/v1/deployments/{deploymentRid}/details/v5",
	expiration: "/deployment/management/v1/deployments/{deploymentRid}/expirationDate",
	deployment: "/deployment/management/v1/objective/{objectiveRid}/deployments/{deploymentRid}",
	configuration: "/deployment/management/v1/objective/{objectiveRid}/deployments/{deploymentRid}/configuration",
	description: "/deployment/management/v1/objective/{objectiveRid}/deployments/{deploymentRid}/description",
	disable: "/deployment/management/v1/objective/{objectiveRid}/deployments/{deploymentRid}/disable",
	enable: "/deployment/management/v1/objective/{objectiveRid}/deployments/{deploymentRid}/enable",
	status: "/deployment/management/v1/objective/{objectiveRid}/deployments/{deploymentRid}/external/executorStatus",
	publish: "/deployment/management/v1/objective/{objectiveRid}/deployments/{deploymentRid}/function",
	republish: "/deployment/management/v1/objective/{objectiveRid}/deployments/{deploymentRid}/function/{functionRid}",
	input: "/deployment/management/v1/objective/{objectiveRid}/deployments/{deploymentRid}/inputDataset",
	name: "/deployment/management/v1/objective/{objectiveRid}/deployments/{deploymentRid}/name",
	create: "/deployment/management/v1/objective/{objectiveRid}/deployments/create/v2",
	external: "/deployment/management/v1/objective/{objectiveRid}/deployments/external",
	list: "/deployment/management/v1/objective/{objectiveRid}/deployments/v4",
	plan: "/deployment/management/v1/objective/{objectiveRid}/execution-plan/v2",
};

const call = async (method: string, template: string, args: Record<string, string> = {}, payload: unknown = {}) => {
	const path = `/foundry-ml/api${template.replace(/\{(\w+)\}/g, (_, key) => encodeURIComponent(args[key]))}`;
	const url = new URL(path, "http://localhost");
	const response = await service.handle({ req: new Request(url, { method }), url, path, method, body: async () => payload });
	expect(response).toBeDefined();
	return response as Response;
};

const persisted = async (rid: string) => {
	const rows = await kvGet<{ entries: Array<[string, Record<string, unknown>]> }>("foundryml-deployments", "deployments");
	return rows?.entries.find(([key]) => key === rid)?.[1];
};

test("deployment management persists every mutation and scopes reads to the objective", async () => {
	const objectiveRid = createObjective({ name: "Management contract", parentRid: "ri.compass.main.folder.root" }).rid;
	const args = { objectiveRid, deploymentRid: "", functionRid: "" };
	const created = await call("POST", paths.create, args, { name: "Batch", runtimeConfiguration: { provider: "local" }, deploymentSystem: { type: "external", external: { serviceIdentifier: "partner-system" } } });
	expect(created.status).toBe(200);
	args.deploymentRid = (await created.json()).deploymentRid;
	expect(await persisted(args.deploymentRid)).toMatchObject({ name: "Batch", objectiveRid });
	const detail = async () => {
		const response = await call("GET", paths.details, args);
		expect(response.status).toBe(200);
		return response.json();
	};
	const update = async (path: string, value?: unknown) => {
		expect((await call("PUT", path, args, value)).status).toBe(204);
	};
	try {
		expect((await detail()).status).toBe("ENABLED");
		const listed = await call("GET", paths.list, args);
		expect(listed.status).toBe(200);
		expect((await listed.json()).map((row: { deploymentRid: string }) => row.deploymentRid)).toEqual([args.deploymentRid]);
		const unrelated = await call("GET", paths.list, { objectiveRid: "unrelated" });
		expect((await unrelated.json())).toEqual([]);
		await update(paths.name, "Renamed");
		await update(paths.description, { description: "Persisted description" });
		await update(paths.expiration, "2030-01-01T00:00:00Z");
		await update(paths.input, { datasetRid: "input-a", branch: "master" });
		await update(paths.configuration, { provider: "beam", cpu: 4 });
		const configuration = await call("GET", paths.configuration, args);
		expect(configuration.status).toBe(200);
		expect(await configuration.json()).toEqual({ provider: "beam", cpu: 4 });
		expect(await detail()).toMatchObject({ name: "Renamed", description: "Persisted description", expirationDate: "2030-01-01T00:00:00Z", inputDataset: { datasetRid: "input-a", branch: "master" } });
		await update(paths.disable);
		expect((await detail()).status).toBe("DISABLED");
		expect(await (await call("GET", paths.status, args)).json()).toMatchObject({ status: "DISABLED", runs: 0 });
		await update(paths.enable);
		expect((await detail()).status).toBe("ENABLED");
		expect((await call("POST", paths.deployment, args)).status).toBe(204);
		expect((await call("POST", paths.deployment, args)).status).toBe(204);
		const status = await call("GET", paths.status, args);
		expect(status.status).toBe(200);
		expect(await status.json()).toEqual({ status: "REQUESTED", provider: "beam", runs: 2 });
		const external = await call("GET", paths.external, args);
		expect(external.status).toBe(200);
		expect(await external.json()).toEqual([{ serviceIdentifier: "partner-system", canCreateTarget: true }]);
		const published = await call("POST", paths.publish, args, { name: "Predict", apiName: "predict", functionVersionParameters: { version: "1.0.0" } });
		expect(published.status).toBe(200);
		const fn = (await published.json()).functionVersionLocator;
		expect(fn.functionRid).toStartWith("ri.function-registry.main.function.");
		expect(fn.functionVersion).toBe("1.0.0");
		args.functionRid = fn.functionRid;
		const republished = await call("POST", paths.republish, args, { version: "1.1.0" });
		expect(republished.status).toBe(200);
		expect(await republished.json()).toEqual({ functionVersionLocator: { functionRid: args.functionRid, functionVersion: "1.1.0" } });
		expect(await persisted(args.deploymentRid)).toMatchObject({ name: "Renamed", description: "Persisted description", enabled: true, runs: 2, runtimeConfiguration: { provider: "beam", cpu: 4 }, functionRid: args.functionRid, functionVersion: "1.1.0" });
		const forbidden = await call("GET", paths.configuration, { ...args, objectiveRid: "unrelated" });
		expect(forbidden.status).toBe(404);
	} finally {
		expect((await call("DELETE", paths.deployment, args)).status).toBe(204);
	}
	expect(await persisted(args.deploymentRid)).toBeUndefined();
	expect((await call("GET", paths.details, args)).status).toBe(404);
});

test("compute profiles read persisted workload routing", async () => {
	await setWorkloadProvider("batch-inference", "local");
	const response = await call("GET", paths.profiles);
	expect(response.status).toBe(200);
	const local = (await response.json()).profiles.find((profile: { name: string }) => profile.name === "local");
	expect(local.workloads).toContain("batch-inference");
});

test("execution plans resolve submission and configuration rather than returning a canned plan", async () => {
	const objective = createObjective({ name: "Plan contract", parentRid: "ri.compass.main.folder.root" });
	setConfig(objective.rid, { task: "regression", metric: "rmse", evaluationDatasetRid: "evaluation-a", targetColumn: "value" });
	const submission = createSubmission(objective.rid, { modelRid: "model-a", modelVersionRid: "version-a" });
	await saveObjectiveEngine();
	const args = { objectiveRid: objective.rid };
	const resolve = async (body: unknown) => {
		const response = await call("POST", paths.plan, args, body);
		expect(response.status).toBe(200);
		return (await response.json()).steps;
	};
	expect(await resolve({ submissionRid: submission.rid })).toEqual([{ type: "load-input", datasetRid: "evaluation-a" }, { type: "predict", modelRid: "model-a", modelVersionRid: "version-a" }, { type: "publish", objectiveRid: objective.rid }]);
	expect(await resolve({ inputDatasetRid: "override-b", submissionRid: "missing" })).toEqual([{ type: "load-input", datasetRid: "override-b" }, { type: "publish", objectiveRid: objective.rid }]);
	expect(await resolve({ inputDataset: { datasetRid: "nested-c" }, submissionRid: submission.rid })).toEqual([{ type: "load-input", datasetRid: "nested-c" }, { type: "predict", modelRid: "model-a", modelVersionRid: "version-a" }, { type: "publish", objectiveRid: objective.rid }]);
});
