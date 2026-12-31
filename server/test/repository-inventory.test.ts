import { beforeAll, expect, test } from "bun:test";
import { commitToBranch, defaultBranchOf, filesAt } from "../lib/code-repo";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const repositoryRid = "ri.stemma.main.repository.repo-airline";
const datasetRid = "ri.foundry.main.dataset.flights";
const call = async (path: string) => {
	const url = new URL(path, "http://localhost");
	const res = await dispatch(new Request(url), url, path);
	expect(res?.status).toBe(200);
	return res?.json();
};

test("inventory rejects an unknown repository through the router", async () => {
	await loadServices();
	const path = "/foundry-container-service/api/repositories/missing/aliases";
	const url = new URL(path, "http://localhost");
	const response = await dispatch(new Request(url), url, path);
	expect(response?.status).toBe(404);
});

test("inventory follows the repository's default branch commit", async () => {
	const branch = defaultBranchOf(repositoryRid);
	const original = new Map(filesAt(repositoryRid, branch));
	const tree = new Map(original);
	const manifest = { aliases: [datasetRid, datasetRid], dashboards: ["ri.quiver.main.dashboard.test"], lmsModels: ["ri.language-model-service.main.registered-model.test"], modelAssets: ["ri.models.main.model.demo"] };
	tree.set(".fossantir-resources.json", JSON.stringify(manifest));
	tree.set("transforms/example.py", "@transform_df()\ndef compute(): pass\n");
	await commitToBranch(repositoryRid, branch, "test inventory", tree);
	try {
		expect(await call(`/foundry-container-service/api/repositories/${repositoryRid}/aliases`)).toEqual({ aliases: [{ type: "dataset", dataset: { datasetRid } }] });
		expect(await call(`/foundry-container-service/api/repositories/${repositoryRid}/dashboards`)).toEqual({ dashboards: manifest.dashboards });
		expect(await call(`/foundry-container-service/api/repositories/${repositoryRid}/lms-models`)).toEqual({ lmsModels: manifest.lmsModels });
		expect(await call(`/foundry-container-service/api/repositories/${repositoryRid}/model-assets`)).toEqual({ modelAssets: manifest.modelAssets });
		expect((await call(`/foundry-container-service/api/repositories/${repositoryRid}/transforms`)).transforms).toContainEqual({ path: "transforms/example.py" });
		tree.set(".fossantir-resources.json", JSON.stringify({ aliases: [], dashboards: [], lmsModels: [], modelAssets: [] }));
		tree.delete("transforms/example.py");
		await commitToBranch(repositoryRid, branch, "remove inventory", tree);
		expect(await call(`/foundry-container-service/api/repositories/${repositoryRid}/aliases`)).toEqual({ aliases: [] });
		expect(await call(`/foundry-container-service/api/repositories/${repositoryRid}/dashboards`)).toEqual({ dashboards: [] });
		expect(await call(`/foundry-container-service/api/repositories/${repositoryRid}/lms-models`)).toEqual({ lmsModels: [] });
		expect(await call(`/foundry-container-service/api/repositories/${repositoryRid}/model-assets`)).toEqual({ modelAssets: [] });
		expect((await call(`/foundry-container-service/api/repositories/${repositoryRid}/transforms`)).transforms).not.toContainEqual({ path: "transforms/example.py" });
		for (const content of ["not json", JSON.stringify({ aliases: [42] })]) {
			tree.set(".fossantir-resources.json", content);
			await commitToBranch(repositoryRid, branch, "invalid inventory", tree);
			const path = `/foundry-container-service/api/repositories/${repositoryRid}/aliases`;
			const url = new URL(path, "http://localhost");
			const response = await dispatch(new Request(url), url, path);
			expect(response?.status).toBe(400);
			expect((await response?.json()).errorCode).toBe("INVALID_ARGUMENT");
		}
	} finally {
		await commitToBranch(repositoryRid, branch, "restore inventory", original);
	}
});
