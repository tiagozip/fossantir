import { expect, test } from "bun:test";
import gateway from "../services/graphql-gateway";
import registry from "../services/models-registry";

const bulk = async (request: Record<string, unknown>) => {
	const url = new URL("http://localhost/graphql-gateway/api/bulk");
	const response = await gateway.handle({
		req: new Request(url, { method: "POST" }),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => ({ requests: [request], query: request.query }),
	});
	const event = (await response?.text())?.trim().replace(/^data:/, "");
	return JSON.parse(event ?? "{}");
};

test("model asset persisted queries return branch and view data", async () => {
	const variables = { modelRid: "ri.models.main.model.demo", modelVersionRid: "1", branch: "master" };
	const branch = await bulk({
		name: "ModelBranchSelectionData",
		hash: "a31d839f059e5c46c20354894cba644d7973f9cc44b0b5ea70c7ab39fdcd8679",
		variables,
	});
	expect(branch.data.model.branches).toEqual([
		expect.objectContaining({ name: "master" }),
	]);
	expect(branch.data.model.defaultBranch.versions.values[0].rid).toBe("1");
	expect(branch.data.model.selectedVersionInfo.branch.name).toBe("master");
	expect(branch.errors).toBeUndefined();

	const view = await bulk({
		name: "ModelAssetViewAppQuery",
		hash: "6e6e2e1a95911b735929d789fbca3f457598c57332de2b9c6bb8d41550749279",
		variables,
	});
	expect(view.data.model.metadata.name).toBeTruthy();
	expect(view.data.globalPermissions.canViewModelApp).toBe(true);
	expect(view.data.model.selectedBranchInfo.versions.values[0].modelLineage.__typename).toBe(
		"FoundryProducedModel",
	);
	expect(view.errors).toBeUndefined();

	const status = await bulk({
		name: "ModelAssetBranchSelectDeploymentStatus",
		hash: "77efe7aaa3bb9b371e1f739e663be4ed05b9eacc21ec71cabb9c5c6ce3389cb9",
		variables,
	});
	expect(status.errors).toBeUndefined();
	expect(status.data.model.branches[0].name).toBe("master");

	const header = await bulk({
		name: "ResourceHeaderQuery",
		hash: "fe2eaf82319c2710f2bf8f4cbfbcdf3f928bf2a6e0c50d5225b5b6ed0db65932",
		variables: {
			resourceRid: "ri.models.main.model.demo",
			branch: "master",
			_branchIsMissing: false,
		},
	});
	expect(header.errors).toBeUndefined();
	expect(header.data.resourceMetadata.path).toContain("Demo model");
	expect(header.data.resourceMetadata.permissions.canShare).toBe(true);
	expect(header.data.resourceMetadata.autosaved).toBe(false);
});

test("model queries read created branches and versions rather than synthesizing a demo", async () => {
	const write = async (path: string, payload: Record<string, unknown>) => {
		const url = new URL(`http://localhost/models/api/model${path}`);
		const response = await registry.handle({
			req: new Request(url, { method: "POST" }),
			url,
			path: url.pathname,
			method: "POST",
			body: async () => payload,
		});
		return response?.json();
	};
	const model = await write("", { name: "Demand forecast", description: "Regional demand" });
	const version = await write(`/${model.rid}/versions`, {
		branch: "forecast",
		versionNotes: "Trained on the latest regional data",
	});
	const result = await bulk({
		query: "query ModelRegistryRead($rid: RID!, $version: RID!) { model(modelRid: $rid) { metadata { name description } branches { name versions { values { rid versionNotes created { time } } } } version(versionRid: $version) { rid branch { name } } } }",
		variables: { rid: model.rid, version: version.rid },
	});
	expect(result.errors).toBeUndefined();
	expect(result.data.model.metadata.name).toBe("Demand forecast");
	expect(result.data.model.metadata.description).toBe("Regional demand");
	expect(result.data.model.branches).toHaveLength(1);
	expect(result.data.model.branches[0].name).toBe("forecast");
	expect(result.data.model.branches[0].versions.values[0]).toMatchObject({
		rid: version.rid,
		versionNotes: "Trained on the latest regional data",
		created: { time: version.createdAt },
	});
	expect(result.data.model.version.branch.name).toBe("forecast");
	const missing = await bulk({ query: '{ model(modelRid: "ri.models.main.model.missing") { rid } }' });
	expect(missing.data.model).toBeNull();
	const wrongVersion = await bulk({
		query: 'query WrongVersion($rid: RID!) { model(modelRid: $rid) { version(versionRid: "1") { rid } branch(name: "missing") { name } } }',
		variables: { rid: model.rid },
	});
	expect(wrongVersion.data.model.version).toBeNull();
	expect(wrongVersion.data.model.branch).toBeNull();
});

test("model artifact image lookup returns a package list for the model repository", async () => {
	const images = await bulk({
		name: "GetArtifactImages",
		hash: "625ee359009a1ce8712a2a120e3376b8d9293affe3f5544700f3b35960496eef",
		variables: { rid: "ri.models.main.model.demo" },
	});
	expect(images.errors).toBeUndefined();
	expect(images.data.artifactsRepository.packagesByName).toEqual([]);
	const version = await bulk({
		name: "ModelVersionQuery",
		hash: "fdeff60abd71c55d63c6d264ffd8740666b2b3ab5e72d633dd7f3b0a9e51a440",
		variables: { modelRid: "ri.models.main.model.demo", modelVersionRid: "1", branchName: "master" },
	});
	expect(version.errors).toBeUndefined();
	expect(version.data.model.version.modelLineage.catalogDatasetInputs).toEqual([]);
});
