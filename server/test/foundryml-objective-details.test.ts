import { expect, test } from "bun:test";
import { kvGet, pg } from "../db";
import { registerModelArtifact } from "../lib/objectives";
import { trainModel } from "../lib/model-training";
import {
	branches,
	files,
	flush,
	resources,
	schemas,
	transactions,
	txnsOf,
} from "../lib/store";
import type { Ctx } from "../router";
import service from "../services/foundryml";

const call = async (method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost/foundry-ml/api${path}`);
	return (await service.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	} as Ctx)) as Response;
};

const createObjective = async () =>
	(await (
		await call("POST", "/objectives/v1/create", {
			objectiveName: `details-${crypto.randomUUID()}`,
			parentResource: "ri.compass.main.folder.root",
		})
	).json()) as string;
const base = (rid: string) => `/objectives/v1/objective/${rid}`;

const datasetRid = "ri.foundry.main.dataset.flights";
const createSubmission = async (rid: string) => {
	const transactionRid = txnsOf(datasetRid).find(
		(txn) => txn.status === "COMMITTED",
	)?.rid;
	expect(transactionRid).toBeString();
	const response = await call("POST", `${base(rid)}/submissions`, {
		name: "dataset model",
		datasetRid,
		transactionRid,
	});
	expect(response.status).toBe(200);
	const created = await response.json();
	expect(created.rid).toStartWith("ri.foundry-ml.main.submission.");
	return created.rid as string;
};

test("objective preferences, links, schemas and typespecs round trip through postgres", async () => {
	const rid = await createObjective();
	const values: Array<[string, unknown]> = [
		[`/objectives/v1/objective/${rid}/linkedDatasets`, { categories: [{ name: "training", rids: ["d1"] }] }],
		[`/objectives/v1/objective/${rid}/linkedObjects`, { categories: [{ name: "customers", rids: ["o1"] }] }],
		[`/objectives/v1/objective/${rid}/experimentalDatasets`, [{ datasetRid: "d2", branchName: "master" }]],
		[`${base(rid)}/validationSets`, [{ name: "holdout", datasetRid: "d3" }]],
		[
			`${base(rid)}/submissionsMetadataSchema`,
			{ fields: [{ name: "region", type: "string" }] },
		],
	];
	for (const [path, value] of values) {
		expect((await call("POST", path, value)).status).toBe(
			204,
		);
		expect(await (await call("GET", path)).json()).toEqual(
			value,
		);
	}
	const custom = [
		{
			customMetadataName: "owner",
			metadataPreference: { isEnabledForSubmissions: true },
		},
	];
	const defaults = [
		{
			defaultMetadataName: "DATE_SUBMITTED",
			metadataPreference: { isEnabledForModelSummary: true },
		},
	];
	const preferences = `/objectives/v1/objective/${rid}/metadataPreference`;
	const writes = await Promise.all([
		call("POST", preferences, {
			type: "customMetadataPreference",
			customMetadataPreference: custom,
		}),
		call("POST", preferences, {
			type: "defaultMetadataPreference",
			defaultMetadataPreference: defaults,
		}),
	]);
	expect(writes.map((res) => res.status)).toEqual([204, 204]);
	expect(
		await (await call("GET", preferences)).json(),
	).toEqual({
		customMetadataPreferences: custom,
		defaultMetadataPreferences: defaults,
	});
	expect(
		await (
			await call("PUT", `${base(rid)}/typespec/v3`, {
				tag: "v1",
				target: "label",
			})
		).json(),
	).toEqual({ tag: "v1" });
	expect(
		await (await call("GET", `${base(rid)}/typespec/v3/tag/v1`)).json(),
	).toEqual({ tag: "v1", target: "label" });
	await call("POST", `${base(rid)}/summary`, { summary: "stateful summary" });
	const description = `/objectives/v1/objective/${rid}/description`;
	expect((await call("POST", description, { description: "stateful details" })).status).toBe(204);
	expect(await (await call("GET", description)).json()).toBe(
		"stateful details",
	);
	expect(
		(
			await (
				await call("POST", "/objectives/v1/objective/metadata", {
					objectiveRids: [rid],
				})
			).json()
		).objectives[0].summary,
	).toBe("stateful summary");
	const stored = await kvGet<{
		objectives: Array<{ rid: string; summary: string; description: string }>;
	}>("foundryml", "objective-engine");
	expect(stored?.objectives.find((item) => item.rid === rid)).toMatchObject({
		summary: "stateful summary",
		description: "stateful details",
	});
	const other = await createObjective();
	expect(
		await (await call("GET", `${base(other)}/linkedDatasets`)).json(),
	).toEqual({ categories: [] });
});

test("checks, requirements and metric tabs update identifiable state", async () => {
	const rid = await createObjective();
	const checks = `/objectives/v1/objective/${rid}/checks`;
	const checksV2 = `/objectives/v1/objective/${rid}/checks/v2`;
	const check = await (
		await call("POST", checksV2, {
			name: "accuracy",
			metric: "accuracy",
			threshold: 0.8,
		})
	).json();
	expect(
		(
			await call("PUT", `/objectives/v1/objective/${rid}/checks/${check.rid}`, {
				name: "initial",
				threshold: 0.85,
			})
		).status,
	).toBe(204);
	expect(
		(await (await call("GET", checks)).json())[0],
	).toMatchObject({ name: "initial", threshold: 0.85 });
	expect(
		(
			await call("PUT", `/objectives/v1/objective/${rid}/checks/${check.rid}/v2`, {
				name: "strict",
				threshold: 0.95,
			})
		).status,
	).toBe(204);
	expect(
		(await (await call("GET", `${base(rid)}/checks/v2`)).json())[0],
	).toMatchObject({ name: "strict", threshold: 0.95 });
	await call("PUT", `${base(rid)}/checks/${check.rid}/v2`, {
		type: "manualApprovalObjectiveCheckRequest",
		manualApprovalObjectiveCheckRequest: {
			description: "Review scores",
			isDisabled: false,
			approvalRequirement: { type: "anyOfUsers", anyOfUsers: ["reviewer"] },
		},
	});
	expect(
		(await (await call("GET", `${base(rid)}/checks/v2`)).json())[0],
	).toMatchObject({ description: "Review scores", isDisabled: false });
	await call("POST", `/objectives/v1/objective/${rid}/checks/requirements`, {
		stagingRequiresPassingChecks: true,
		productionRequiresPassingChecks: false,
	});
	expect(
		await (await call("GET", `/objectives/v1/objective/${rid}/configuration`)).json(),
	).toMatchObject({
		objectiveCheckRequirementsConfiguration: {
			stagingRequiresPassingChecks: true,
		},
	});

	const tabs = `/objectives/v1/objective/${rid}/metricTabs`;
	const first = await (
		await call("POST", tabs, "Quality")
	).json();
	const firstTab = `/objectives/v1/objective/${rid}/metricTabs/${first.rid}`;
	expect((await call("PUT", firstTab, "Model quality")).status).toBe(204);
	const second = await (
		await call("POST", `${base(rid)}/metricTabs`, { name: "Runtime" })
	).json();
	expect(await (await call("GET", `${base(rid)}/metricTabs`)).json()).toEqual([
		{ rid: first.rid, name: "Model quality" },
		{ rid: second.rid, name: "Runtime" },
	]);
	expect((await call("DELETE", firstTab)).status).toBe(204);
	expect(await (await call("GET", `${base(rid)}/metricTabs`)).json()).toEqual([
		{ rid: second.rid, name: "Runtime" },
	]);
	await call("PUT", `${base(rid)}/metricTabs`, [
		{ rid: "custom", name: "Replaced" },
	]);
	expect(
		(await (await call("GET", `${base(rid)}/metricTabs`)).json())[0].rid,
	).toBe("custom");
	const state = await kvGet<{ metricTabs: unknown[] }>(
		"foundryml-objective-details",
		rid,
	);
	expect(state?.metricTabs).toEqual([{ rid: "custom", name: "Replaced" }]);
	expect(
		(
			await call("PUT", `${base(rid)}/metricTabs`, [
				{ rid: "duplicate", name: "a" },
				{ rid: "duplicate", name: "b" },
			])
		).status,
	).toBe(400);
});

test("input datasets validate resources and rerun by scanning their rows", async () => {
	const rid = await createObjective();
	expect(
		(
			await call("POST", `${base(rid)}/inputDatasets`, {
				inputDataset: { datasetRid: "missing" },
			})
		).status,
	).toBe(404);
	const inputs = `/objectives/v1/objective/${rid}/inputDatasets`;
	const added = await (
		await call("POST", inputs, {
			inputDataset: {
				datasetRid: "ri.foundry.main.dataset.flights",
				branchName: "master",
			},
			inferenceFolder: "ri.compass.main.folder.root",
		})
	).json();
	const rerun = await (
		await call("PUT", `/objectives/v1/objective/${rid}/inputDatasets/${added.uuid}/rerun`)
	).json();
	expect(rerun.rowsValidated).toBeGreaterThan(0);
	expect(rerun.columns.length).toBeGreaterThan(0);
	expect(
		(await (await call("GET", `${base(rid)}/inputDatasets`)).json())[0].uuid,
	).toBe(added.uuid);
	expect(
		(await call("DELETE", `/objectives/v1/objective/${rid}/inputDatasets/${added.uuid}`)).status,
	).toBe(204);
	expect(
		await (await call("GET", `${base(rid)}/inputDatasets`)).json(),
	).toEqual([]);
});

test("submission metadata, processors, reviews, checks and dependencies persist", async () => {
	const rid = await createObjective();
	const submissionRid = await createSubmission(rid);
	const check = await (
		await call("POST", `${base(rid)}/checks`, {
			metric: "accuracy",
			threshold: 0.5,
		})
	).json();
	await call("PUT", `${base(rid)}/submissions/${submissionRid}/metadata`, {
		region: "west",
	});
	await call("PUT", `${base(rid)}/submissions/${submissionRid}/processors`, [
		{ type: "normalize" },
	]);
	await call(
		"PUT",
		`${base(rid)}/submissions/${submissionRid}/runtimeConfiguration`,
		{ memory: "2g" },
	);
	expect(
		await (
			await call(
				"GET",
				`${base(rid)}/submissions/${submissionRid}/runtimeConfiguration`,
			)
		).json(),
	).toEqual({ memory: "2g" });
	expect(
		await (
			await call("GET", `${base(rid)}/submissions/${submissionRid}/v3`)
		).json(),
	).toMatchObject({
		metadata: { region: "west" },
		processors: [{ type: "normalize" }],
	});

	expect(
		(await (await call("GET", `${base(rid)}/submissions/v3`)).json()).values,
	).toMatchObject([{ rid: submissionRid, metadata: { region: "west" } }]);
	expect(
		(
			await (
				await call("GET", `${base(rid)}/submissions/v3?submissionName=absent`)
			).json()
		).values,
	).toEqual([]);
	expect(
		(
			await (
				await call(
					"GET",
					`${base(rid)}/submissions/v3?submissionName=dataset&exactMatch=true`,
				)
			).json()
		).values,
	).toEqual([]);
	expect(
		(
			await (
				await call(
					"GET",
					`${base(rid)}/submissions/v3?submissionName=dataset&exactMatch=false`,
				)
			).json()
		).values,
	).toHaveLength(1);
	const review = await (
		await call("POST", `${base(rid)}/submissions/${submissionRid}/reviews`, {
			status: "ACCEPT",
		})
	).json();
	expect(review.reviewRid).toBeString();
	expect(
		(
			await (
				await call("GET", `${base(rid)}/submissions/${submissionRid}/reviews`)
			).json()
		)[0].status,
	).toBe("ACCEPT");
	await call(
		"POST",
		`${base(rid)}/submissions/${submissionRid}/checks/${check.rid}`,
		{ actionRequest: { type: "approve" } },
	);
	expect(
		(
			await (
				await call("GET", `${base(rid)}/submissions/${submissionRid}/checks`)
			).json()
		)[0].checkRid,
	).toBe(check.rid);
	expect(
		(
			await (
				await call("POST", `${base(rid)}/submissions/checks`, [submissionRid])
			).json()
		)[submissionRid],
	).toHaveLength(1);
	expect(
		(
			await (
				await call("POST", `${base(rid)}/submissions/checks/v2`, [
					submissionRid,
				])
			).json()
		)[submissionRid],
	).toHaveLength(1);
	expect(
		await (
			await call("PUT", `${base(rid)}/submissions/${submissionRid}/rerun`)
		).json(),
	).toMatchObject({
		status: "ERRORED",
		error: "the objective has no evaluation configuration",
	});

	const solve = {
		type: "success",
		success: { packages: [{ name: "python", version: "2.7" }] },
	};
	const dependencies = [
		{
			packageName: "python",
			version: { type: "exact", exact: { version: "2.7" } },
		},
	];
	const configs = {
		environmentConfiguration: {
			type: "python",
			python: {
				packageDependencies: [],
				condaProfiles: {
					batch: { condaDependencies: dependencies, condaSolveStatus: solve },
				},
			},
		},
	};
	await call(
		"POST",
		`${base(rid)}/submissions/${submissionRid}/dependencyConfigurations/v1`,
		configs,
	);
	expect(
		await (
			await call(
				"GET",
				`${base(rid)}/submissions/${submissionRid}/dependencyConfigurations/v1`,
			)
		).json(),
	).toEqual(configs);
	expect(
		await (
			await call(
				"GET",
				`${base(rid)}/submissions/${submissionRid}/dependencyConfigurations/v1/batch`,
			)
		).json(),
	).toEqual(solve);
	expect(
		await (
			await call("GET", `/objectives/v1/objective/${rid}/defaultCondaProfileDependencies`)
		).json(),
	).toEqual({ batch: dependencies });
	expect(
		(
			await (
				await call("POST", `${base(rid)}/submissions/checkDatedPython`, [
					submissionRid,
				])
			).json()
		)[submissionRid],
	).toBe(true);
	const rerun = await call(
		"POST",
		`/objectives/v1/objective/${rid}/submissions/${submissionRid}/dependencyConfigurations/v1/batch/rerun`,
	);
	expect(rerun.status).toBe(200);
	expect(await rerun.json()).toEqual({
		type: "success",
		success: { packages: [{ name: "python", version: "2.7" }] },
	});
	expect(
		await (
			await call(
				"GET",
				`${base(rid)}/submissions/${submissionRid}/dependencyConfigurations/v1/batch`,
			)
		).json(),
	).toEqual({
		type: "success",
		success: { packages: [{ name: "python", version: "2.7" }] },
	});
	expect(
		(
			await call(
				"DELETE",
				`${base(rid)}/submissions/${submissionRid}/hardDelete`,
			)
		).status,
	).toBe(204);
	expect(
		(await (await call("GET", `${base(rid)}/submissions/v3`)).json()).values,
	).toEqual([]);
});

test("submission rerun scores a committed dataset through the objective engine", async () => {
	const rid = await createObjective();
	const suffix = `objective-test-${crypto.randomUUID()}`;
	const datasetRid = `ri.foundry.main.dataset.${suffix}`;
	const transactionRid = `ri.foundry-catalog.main.transaction.${suffix}`;
	const now = new Date().toISOString();
	resources.push({
		rid: datasetRid,
		name: suffix,
		type: "dataset",
		parent: null,
		createdBy: "test",
		createdAt: now,
		updatedAt: now,
	});
	branches.push({
		rid: `ri.foundry-catalog.main.branch.${suffix}`,
		datasetRid,
		id: "master",
		parentBranchId: null,
		createdAt: now,
	});
	transactions.push({
		rid: transactionRid,
		datasetRid,
		branchId: "master",
		type: "SNAPSHOT",
		status: "COMMITTED",
		startedAt: now,
		closedAt: now,
	});
	const content = "x,y\n1,2\n2,4\n3,6\n";
	files.push({
		datasetRid,
		transactionRid,
		path: "data.csv",
		content,
		sizeBytes: content.length,
	});
	schemas.push({
		datasetRid,
		branchId: "master",
		fields: ["x", "y"].map((name) => ({
			name,
			type: "DOUBLE",
			nullable: false,
		})),
	});
	await flush();
	const artifact = trainModel(
		"regression",
		["x", "y"],
		[
			[1, 2],
			[2, 4],
			[3, 6],
		],
		{ target: "y", features: ["x"] },
	);
	registerModelArtifact(transactionRid, artifact);
	const configuration = {
		task: "regression",
		metric: "r2",
		evaluationDatasetRid: datasetRid,
		targetColumn: "y",
	};
	const configured = await call("POST", `/objectives/v1/objective/${rid}/configuration/v2`, configuration);
	expect(await configured.json()).toMatchObject(configuration);
	expect(await (await call("GET", `/objectives/v1/objective/${rid}/configuration`)).json()).toMatchObject(configuration);
	const created = await (
		await call("POST", `${base(rid)}/submissions`, {
			datasetRid,
			transactionRid,
		})
	).json();
	const result = await (
		await call("PUT", `${base(rid)}/submissions/${created.rid}/rerun`)
	).json();
	expect(result).toMatchObject({ status: "PASSED", rowsEvaluated: 3 });
	expect(result.metrics.r2).toBeCloseTo(1);
});

test("metadata export creates a real catalog dataset and model runner state is computed", async () => {
	const rid = await createObjective();
	const submissionRid = await createSubmission(rid);
	await call("PUT", `${base(rid)}/submissions/${submissionRid}/metadata`, {
		score: 7,
	});
	const created = await (
		await call("POST", `${base(rid)}/submissionMetadataExportDataset`, {
			datasetInfo: {
				type: "datasetInfoAndParentRid",
				datasetInfoAndParentRid: {
					parentFolderRid: "ri.compass.main.folder.root",
					datasetName: "Submission metadata",
				},
			},
			includeExistingSubmissions: true,
		})
	).json();
	expect(resources.find((item) => item.rid === created.datasetRid)?.name).toBe(
		"Submission metadata",
	);
	expect(
		JSON.parse(
			files.find((item) => item.datasetRid === created.datasetRid)?.content ??
				"[]",
		)[0].metadata.score,
	).toBe(7);
	expect(
		(await pg`select name from resources where rid = ${created.datasetRid}`)[0]
			.name,
	).toBe("Submission metadata");
	expect(
		await (
			await call("GET", `${base(rid)}/submissionMetadataExportDataset`)
		).json(),
	).toEqual({ metadataExportDataset: { datasetRid: created.datasetRid, branchName: "master" } });
	expect(await (await call("GET", `${base(rid)}/modelRunners`)).json()).toEqual(
		[],
	);
	expect(
		await (await call("GET", `${base(rid)}/modelRunners/enabled`)).json(),
	).toBe(false);
	const imageDigest = `sha256:${"a".repeat(64)}`;
	const runners = `/objectives/v1/objective/${rid}/modelRunners`;
	const imported = await (
		await call("POST", `${base(rid)}/modelRunners/import`, {
			runners: [{ name: "Batch runner", imageDigest }],
		})
	).json();
	expect(imported[0]).toMatchObject({ name: "Batch runner", imageDigest });
	expect(await (await call("GET", runners)).json()).toEqual(
		imported,
	);
	expect(
		await (await call("GET", `${base(rid)}/modelRunners/enabled`)).json(),
	).toBe(true);
	const updated = await (
		await call("POST", `${base(rid)}/modelRunners/import`, [
			{ name: "Renamed runner", imageDigest },
		])
	).json();
	expect(updated).toEqual([{ ...imported[0], name: "Renamed runner" }]);
	await call("DELETE", `${base(rid)}/submissionMetadataExportDataset`);
	expect(
		await (
			await call("GET", `${base(rid)}/submissionMetadataExportDataset`)
		).json(),
	).toEqual({});
});
