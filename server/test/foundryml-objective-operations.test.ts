import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { txnsOf } from "../lib/store";
import type { Ctx } from "../router";
import service from "../services/foundryml";

const call = async (method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost/foundry-ml/api${path}`);
	const response = await service.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	} as Ctx);
	expect(response).toBeDefined();
	expect(response?.status).toBeLessThan(400);
	return response as Response;
};

const objective = async () =>
	(await (await call("POST", "/objectives/v1/create", {
		objectiveName: `operation-${crypto.randomUUID()}`,
		parentResource: "ri.compass.main.folder.root",
	})).json()) as string;

const submit = async (rid: string, name: string) =>
	(await (await call("POST", `/objectives/v1/objective/${rid}/submissions/modelVersion`, {
		name,
		modelRid: "ri.models.main.model.test",
		modelVersionRid: `version-${name}`,
	})).json()).rid as string;

test("objective configuration, validation, typespec, runner and metadata export persist", async () => {
	const rid = await objective();
	const submissionRid = await submit(rid, "first");
	const prefix = `/objectives/v1/objective/${rid}`;
	const schema = { fields: [{ name: "market", type: "string" }] };
	expect((await call("GET", `/objectives/v1/objective/${rid}/submissionsMetadataSchema`)).status).toBe(200);
	await call("POST", `/objectives/v1/objective/${rid}/submissionsMetadataSchema`, schema);
	expect(await (await call("GET", `/objectives/v1/objective/${rid}/submissionsMetadataSchema`)).json()).toEqual(schema);
	const sets = [{ name: "holdout", datasetRid: "holdout-1" }];
	await call("POST", `/objectives/v1/objective/${rid}/validationSets`, sets);
	expect(await (await call("GET", `/objectives/v1/objective/${rid}/validationSets`)).json()).toEqual(sets);
	await call("PUT", `/objectives/v1/objective/${rid}/typespec/v3`, { tag: "draft", target: "market" });
	expect(await (await call("GET", `/objectives/v1/objective/${rid}/typespec/v3/tag/draft`)).json()).toEqual({ tag: "draft", target: "market" });
	await call("POST", `/objectives/v1/objective/${rid}/summary`, { summary: "computed scores" });
	const metadata = await (await call("POST", "/objectives/v1/objective/metadata", { objectiveRids: [rid] })).json();
	expect(metadata.objectives[0].summary).toBe("computed scores");
	expect(await (await call("GET", `/objectives/v1/objective/${rid}/modelRunners/enabled`)).json()).toBe(false);
	const imported = await (await call("POST", `/objectives/v1/objective/${rid}/modelRunners/import`, { runners: [{ name: "cpu", imageDigest: "sha256:abc" }] })).json();
	expect(imported[0].name).toBe("cpu");
	expect(await (await call("GET", `/objectives/v1/objective/${rid}/modelRunners/enabled`)).json()).toBe(true);
	await call("PUT", `/objectives/v1/objective/${rid}/submissions/${submissionRid}/metadata`, { market: "east" });
	const exportResult = await (await call("POST", `/objectives/v1/objective/${rid}/submissionMetadataExportDataset`, {
		datasetInfo: { datasetInfoAndParentRid: { parentFolderRid: "ri.compass.main.folder.root", datasetName: "Objective export" } },
		includeExistingSubmissions: true,
	})).json();
	expect(txnsOf(exportResult.datasetRid).some((txn) => txn.status === "COMMITTED")).toBe(true);
	expect(await (await call("GET", `/objectives/v1/objective/${rid}/submissionMetadataExportDataset`)).json()).toEqual({ metadataExportDataset: { datasetRid: exportResult.datasetRid, branchName: "master" } });
	await call("DELETE", `/objectives/v1/objective/${rid}/submissionMetadataExportDataset`);
	expect(await (await call("GET", `/objectives/v1/objective/${rid}/submissionMetadataExportDataset`)).json()).toEqual({});
	expect((await kvGet<{ validationSets: unknown[] }>("foundryml-objective-details", rid))?.validationSets).toEqual(sets);
	expect(prefix).toContain(rid);
});

test("submission lists, checks, reviews, dependencies and deletion use saved objective state", async () => {
	const rid = await objective();
	const submissionRid = await submit(rid, "kept-model");
	await submit(rid, "other-model");
	const check = await (await call("POST", `/objectives/v1/objective/${rid}/submissions/checks/v2`, [submissionRid])).json();
	expect(check[submissionRid]).toEqual([]);
	const createdCheck = await (await call("POST", `/objectives/v1/objective/${rid}/checks`, { metric: "accuracy", threshold: 0.8 })).json();
	const checkAction = await (await call("POST", `/objectives/v1/objective/${rid}/submissions/${submissionRid}/checks/${createdCheck.rid}`, { actionRequest: { type: "approve" } })).json();
	expect(checkAction.checkRid).toBe(createdCheck.rid);
	expect((await (await call("GET", `/objectives/v1/objective/${rid}/submissions/${submissionRid}/checks`)).json())[0].checkRid).toBe(createdCheck.rid);
	expect((await (await call("GET", `/objectives/v1/objective/${rid}/submissions/${submissionRid}/checks/v2`)).json())[0].checkRid).toBe(createdCheck.rid);
	expect((await (await call("POST", `/objectives/v1/objective/${rid}/submissions/checks`, [submissionRid])).json())[submissionRid]).toHaveLength(1);
	expect((await (await call("POST", `/objectives/v1/objective/${rid}/submissions/checks/v2`, [submissionRid])).json())[submissionRid]).toHaveLength(1);
	await call("PUT", `/objectives/v1/objective/${rid}/submissions/${submissionRid}/processors`, [{ type: "normalize" }]);
	await call("PUT", `/objectives/v1/objective/${rid}/submissions/${submissionRid}/runtimeConfiguration`, { memory: "1g" });
	expect(await (await call("GET", `/objectives/v1/objective/${rid}/submissions/${submissionRid}/runtimeConfiguration`)).json()).toEqual({ memory: "1g" });
	expect((await (await call("GET", `/objectives/v1/objective/${rid}/submissions/${submissionRid}/v3`)).json()).processors).toEqual([{ type: "normalize" }]);
	expect((await (await call("GET", `/objectives/v1/objective/${rid}/submissions/${submissionRid}/v4`)).json()).name).toBe("kept-model");
	const review = await (await call("POST", `/objectives/v1/objective/${rid}/submissions/${submissionRid}/reviews`, { status: "ACCEPT" })).json();
	expect((await (await call("GET", `/objectives/v1/objective/${rid}/submissions/${submissionRid}/reviews`)).json())[0].reviewRid).toBe(review.reviewRid);
	const dependencies = { environmentConfiguration: { type: "python", python: { condaProfiles: { batch: { condaDependencies: [{ packageName: "python", version: { exact: { version: "2.7" } } }], condaSolveStatus: { type: "success", success: { packages: [{ name: "python", version: "2.7" }] } } } } } } };
	await call("POST", `/objectives/v1/objective/${rid}/submissions/${submissionRid}/dependencyConfigurations/v1`, dependencies);
	expect(await (await call("GET", `/objectives/v1/objective/${rid}/submissions/${submissionRid}/dependencyConfigurations/v1`)).json()).toEqual(dependencies);
	expect((await (await call("GET", `/objectives/v1/objective/${rid}/submissions/${submissionRid}/dependencyConfigurations/v1/batch`)).json()).type).toBe("success");
	expect((await (await call("POST", `/objectives/v1/objective/${rid}/submissions/${submissionRid}/dependencyConfigurations/v1/batch/rerun`)).json()).success.packages).toEqual([{ name: "python", version: "2.7" }]);
	expect((await (await call("POST", `/objectives/v1/objective/${rid}/submissions/checkDatedPython`, [submissionRid])).json())[submissionRid]).toBe(true);
	expect((await (await call("GET", `/objectives/v1/objective/${rid}/submissions/v3?submissionName=kept`)).json()).values.map((item: { rid: string }) => item.rid)).toEqual([submissionRid]);
	expect((await (await call("GET", `/objectives/v1/objective/${rid}/submissions/v4?submissionName=kept`)).json()).values).toHaveLength(1);
	expect((await (await call("POST", `/objectives/v1/objective/${rid}/submissions/search/v3`, { text: "missing" })).json()).values).toEqual([]);
	expect((await (await call("POST", `/objectives/v1/objective/${rid}/submissions/search/v3`, { text: "kept" })).json()).values[0].rid).toBe(submissionRid);
	const rerun = await (await call("PUT", `/objectives/v1/objective/${rid}/submissions/${submissionRid}/rerun`)).json();
	expect(rerun.status).toBe("ERRORED");
	expect(rerun.error).toContain("evaluation configuration");
	await call("DELETE", `/objectives/v1/objective/${rid}/submissions/${submissionRid}/hardDelete`);
	expect((await (await call("GET", `/objectives/v1/objective/${rid}/submissions/v4?submissionName=kept`)).json()).values).toEqual([]);
});
