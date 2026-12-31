import { beforeAll, expect, test } from "bun:test";
import { claim } from "../lib/access";
import type { CurrentUser } from "../lib/current-user";
import { resources } from "../lib/store";
import { requestAs, twoTenants } from "./helpers/two-tenants";

const api = "/foundry-ml/api/evaluations/v1/objective";
let owner: CurrentUser;
let outsider: CurrentUser;

beforeAll(async () => {
	({ owner, outsider } = await twoTenants());
});

const objective = () => {
	const rid = `ri.foundry-ml.main.objective.${crypto.randomUUID()}`;
	claim(rid, "modeling-objective", owner);
	const at = new Date().toISOString();
	resources.push({
		rid,
		name: rid,
		type: "modeling-objective",
		parent: null,
		createdBy: owner.id,
		createdAt: at,
		updatedAt: at,
	});
	return rid;
};

const requestLocator = (name: string, version = "1.0.0") => ({
	type: "pythonLocator",
	pythonLocator: {
		module: "metrics.regression",
		name,
		condaPackageDependencyRequest: { condaPackageName: "metrics", version },
		repositoryRid: "ri.stemma.main.repository.metrics",
	},
});

const locator = (name: string, version = "1.0.0") => ({
	type: "pythonLocator",
	pythonLocator: {
		module: "metrics.regression",
		name,
		condaPackageDependency: { packageName: "metrics", version },
		repositoryRid: "ri.stemma.main.repository.metrics",
	},
});

const ok = async (method: string, path: string, data?: unknown) => {
	const { status, body } = await requestAs(owner, method, `${api}/${path}`, data);
	expect(status).toBeLessThan(300);
	return body;
};

test("evaluators list every version with the locators and metadata the client groups by", async () => {
	const rid = objective();
	const params = [{ name: "threshold", value: "0.5" }];
	const created = await ok("POST", `${rid}/evaluators`, {
		locator: requestLocator("rmse"),
		params,
	});
	expect(created).toMatchObject({
		locator: { version: 1 },
		evaluatorMetadata: { archived: false },
		evaluator: { locator: locator("rmse"), params },
	});
	const { id } = created.locator;
	const upgraded = await ok("POST", `${rid}/evaluators/${id}/versions`, {
		params: [],
		evaluatorUpgrade: { type: "python", python: { condaVersion: "2.0.0" } },
	});
	expect(upgraded).toMatchObject({
		locator: { id, version: 2 },
		evaluator: { locator: locator("rmse", "2.0.0"), params: [] },
	});
	const listed = await ok("GET", `${rid}/evaluators`);
	expect(listed.objectiveEvaluators).toEqual([created, upgraded]);
	expect(Date.parse(created.versionMetadata.createdAt)).toBeGreaterThan(0);
	const page = await ok("GET", `${rid}/evaluators?pageSize=1`);
	expect(page.objectiveEvaluators).toEqual([created]);
	expect(
		(await ok("GET", `${rid}/evaluators?pageSize=1&pageToken=${page.nextPageToken}`))
			.objectiveEvaluators,
	).toEqual([upgraded]);

	await ok("PUT", `${rid}/evaluators/${id}/archive?archive=true`);
	const archived = await ok("GET", `${rid}/evaluators`);
	expect(
		archived.objectiveEvaluators.map(
			(item: { evaluatorMetadata: { archived: boolean } }) =>
				item.evaluatorMetadata.archived,
		),
	).toEqual([true, true]);
	expect((await requestAs(outsider, "GET", `${api}/${rid}/evaluators`)).status).toBe(404);
	const forged = await requestAs(outsider, "POST", `${api}/${rid}/evaluators`, {
		locator: requestLocator("mae"),
		params: [],
	});
	expect(forged.status).toBe(404);
	const malformed = await requestAs(owner, "POST", `${api}/${rid}/evaluators`, {
		params: [],
	});
	expect(malformed.status).toBe(400);
});

test("evaluation data is a list the client can remove from by config id", async () => {
	const rid = objective();
	const data = {
		evaluationDataLocator: {
			type: "datasetAndBranch",
			datasetAndBranch: { datasetRid: "ri.data.test", branchName: "master" },
		},
		evaluationOutputLocator: {
			type: "outputFolders",
			outputFolders: { metricSetFolder: "a", inferenceFolder: "b" },
		},
		mediaSetsForInputSpecs: {},
	};
	expect(await ok("GET", `${rid}/evaluation-data`)).toEqual([]);
	await ok("POST", `${rid}/evaluation-data`, data);
	const listed = await ok("GET", `${rid}/evaluation-data`);
	expect(listed).toEqual([
		{ evaluationDataConfigId: expect.any(String), ...data },
	]);
	const path = `${rid}/evaluation-data/${listed[0].evaluationDataConfigId}`;
	expect((await requestAs(outsider, "DELETE", `${api}/${path}`)).status).toBe(404);
	expect(await ok("GET", `${rid}/evaluation-data`)).toHaveLength(1);
	await ok("DELETE", path);
	expect(await ok("GET", `${rid}/evaluation-data`)).toEqual([]);
});

test("evaluation config reads back resolved evaluators and refuses a stale save", async () => {
	const rid = objective();
	const path = `${rid}/evaluation`;
	expect(await ok("GET", path)).toBeNull();
	const save = (subsetSpecs: object[], expectedCurrentConfigVersion?: number) =>
		requestAs(owner, "POST", `${api}/${rid}/configuration`, {
			evaluationTypespec: {
				type: "exampleEvaluationTypespec",
				exampleEvaluationTypespec: { additionalSubsetFields: [], actualFields: [] },
			},
			evaluators: [{ locator: requestLocator("rmse"), params: [] }],
			expectedCurrentConfigVersion,
			subsetSpecs,
		});
	expect((await save([{ fields: ["region"] }])).status).toBe(200);
	const first = await ok("GET", path);
	expect(first).toMatchObject({
		displayMetadata: {},
		evaluators: [{ locator: locator("rmse"), params: [] }],
		subsetSpecs: [{ fields: ["region"] }],
		versionMetadata: { versionId: 1 },
	});
	expect((await save([], 1)).status).toBe(200);
	expect((await save([{ fields: ["late"] }], 1)).status).toBe(409);
	expect(await ok("GET", path)).toMatchObject({
		subsetSpecs: [],
		versionMetadata: { versionId: 2 },
	});
	expect(await ok("GET", `${path}/1`)).toEqual(first);
});

test("pipeline configuration starts from the client's defaults", async () => {
	const rid = objective();
	const path = `${rid}/evaluationPipelineConfiguration`;
	expect(await ok("GET", path)).toEqual({
		pipelineGenerationConfiguration: "INFERENCE_AND_METRICS",
		runOnSubmissionConfiguration: "DO_NOT_RUN_ON_SUBMISSION",
	});
	const next = {
		pipelineGenerationConfiguration: "INFERENCE_ONLY",
		runOnSubmissionConfiguration: "RUN_ON_SUBMISSION",
	};
	await ok("PUT", path, next);
	expect(await ok("GET", path)).toEqual(next);
	expect((await requestAs(outsider, "PUT", `${api}/${path}`, {})).status).toBe(404);
});
