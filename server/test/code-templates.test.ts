import { expect, test } from "bun:test";
import { commitOf, filesOf, headOf, templateConfigOf } from "../lib/code-repo";
import {
	type CurrentUser,
	LEGACY_USER_ID,
	userContext,
} from "../lib/current-user";
import type { Service } from "../router";
import containerService, {
	containers,
	versions,
} from "../services/code-workspaces";
import gateway, { resolveQuery } from "../services/graphql-gateway";
import bootstrapper from "../services/repository-bootstrapper";
import stemma from "../services/stemma";

const owner: CurrentUser = {
	id: LEGACY_USER_ID,
	username: "admin",
	displayName: "Admin",
	email: "admin@example.com",
	isAdmin: true,
};

const call = async (
	service: Service,
	path: string,
	method = "GET",
	data?: unknown,
) => {
	const url = new URL(`http://localhost:6110${service.prefix}${path}`);
	const req = new Request(url, {
		method,
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const response = await service.handle({
		req,
		url,
		path: url.pathname,
		method,
		body: () => req.json(),
	});
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

const newRepository = async (name: string) =>
	(
		await call(stemma, "/repos", "POST", {
			name,
			parentRid: "ri.compass.main.folder.proj-demo",
		})
	).json();

const graphql = async (requests: unknown[]) => {
	const response = await userContext.run(owner, () =>
		call(gateway, "/bulk", "POST", { requests }),
	);
	return (await response.text())
		.trim()
		.split("\n\n")
		.map((line) => JSON.parse(line.slice(5)).data);
};

test("the catalog lists code templates with their parents", async () => {
	const catalog = await (await call(bootstrapper, "/templates")).json();
	const parents = catalog.parentTemplates.map(
		(template: { id: string }) => template.id,
	);
	expect(parents).toEqual(
		expect.arrayContaining([
			"jupyter-workspaces",
			"transforms",
			"typescript-functions",
			"python-functions",
		]),
	);
	const python = catalog.childTemplates.find(
		(template: { id: string }) => template.id === "python",
	);
	expect(python.parentId).toBe("transforms");
	expect(python.repositoryCategory).toBe("PIPELINES");
	expect(python.files).toBeUndefined();
	expect(
		catalog.parentTemplates.find(
			(template: { id: string }) => template.id === "transforms",
		).displayInFrontend,
	).toBe(false);
});

test("python transforms bootstrap writes a package named after the repository", async () => {
	const repo = await newRepository("My Pipeline 2");
	const response = await call(
		bootstrapper,
		`/repos/${repo.rid}/bootstrap`,
		"POST",
		{
			parentTemplateId: "transforms",
			childTemplateIdsByPath: { "transforms-python": "python" },
			templateTokens: {},
		},
	);
	expect(response.status).toBe(204);
	const files = filesOf(repo.rid);
	expect(files.has("transforms-python/src/my_pipeline_2/pipeline.py")).toBe(
		true,
	);
	expect(
		files.get("transforms-python/src/my_pipeline_2/datasets/example.py"),
	).toContain("@transform_df");
	expect(templateConfigOf(repo.rid)).toEqual({
		parentTemplateId: "transforms",
		childTemplates: [{ id: "python" }],
	});
	expect(
		Object.keys(commitOf(repo.rid, headOf(repo.rid))?.files ?? {}).length,
	).toBe(files.size);
	expect(
		(
			await call(bootstrapper, `/repos/${repo.rid}/bootstrap`, "POST", {
				parentTemplateId: "transforms",
				childTemplateIdsByPath: { "transforms-python": "python" },
			})
		).status,
	).toBe(409);
});

test("function templates bootstrap and unknown templates are rejected", async () => {
	const typescript = await newRepository(`ts-${crypto.randomUUID()}`);
	expect(
		(
			await call(bootstrapper, `/repos/${typescript.rid}/bootstrap`, "POST", {
				parentTemplateId: "typescript-functions",
			})
		).status,
	).toBe(204);
	expect(
		filesOf(typescript.rid).get("functions-typescript/src/index.ts"),
	).toContain("@Function()");
	const python = await newRepository(`py-${crypto.randomUUID()}`);
	expect(
		(
			await call(bootstrapper, `/repos/${python.rid}/bootstrap`, "POST", {
				parentTemplateId: "python-functions",
			})
		).status,
	).toBe(204);
	expect(
		[...filesOf(python.rid).keys()].some((path) =>
			path.endsWith("/functions.py"),
		),
	).toBe(true);
	const other = await newRepository(`other-${crypto.randomUUID()}`);
	expect(
		(
			await call(bootstrapper, `/repos/${other.rid}/bootstrap`, "POST", {
				parentTemplateId: "transforms",
			})
		).status,
	).toBe(400);
	expect(filesOf(other.rid).size).toBe(0);
});

test("file templates render an example snippet", async () => {
	const listed = await (
		await call(bootstrapper, "/templates/python/file-templates")
	).json();
	expect(listed.templateFiles).toHaveLength(1);
	expect(listed.templateFiles[0].language).toBe("PYTHON");
	const rendered = await (
		await call(bootstrapper, "/templates/render-template-v2", "PUT", {
			childTemplateId: "python",
			templateFileId: listed.templateFiles[0].id,
			resolvedVariables: [],
		})
	).json();
	expect(rendered.sourceCode).toContain("transform_df");
	expect(
		(await call(bootstrapper, "/templates/jupyter-workspaces/file-templates"))
			.status,
	).toBe(200);
	expect(
		(await call(bootstrapper, "/templates/missing/file-templates")).status,
	).toBe(404);
	expect(
		(
			await call(bootstrapper, "/templates/render-template-v2", "PUT", {
				childTemplateId: "python",
				templateFileId: "nope",
			})
		).status,
	).toBe(404);
});

test("child templates and render operations use repository content", async () => {
	const repo = await newRepository(`demo-${crypto.randomUUID()}`);
	const addition = await call(bootstrapper, `/repos/${repo.rid}/child-templates`, "POST", { childTemplateIdsByPath: { "transforms-python": "python" }, branch: "master" });
	expect(addition.status).toBe(204);
	expect(templateConfigOf(repo.rid)?.childTemplates).toEqual([{ id: "python" }]);
	expect([...filesOf(repo.rid).keys()].some((path) => path.endsWith("/datasets/example.py"))).toBe(true);
	const request = { childTemplateId: "python", templateFileId: "python-example", ownerResourceRid: repo.rid, resolvedVariables: [] };
	const preview = await (await call(bootstrapper, "/templates/render-template", "POST", request)).json();
	expect(preview.sourceCode).toContain("@transform_df");
	expect(preview.sourceCode).toContain("/Home/");
	const persisted = await (await call(bootstrapper, "/templates/render-template", "PUT", request)).json();
	expect(persisted).toEqual(preview);
	expect([...filesOf(repo.rid).values()]).toContain(preview.sourceCode);
	const v2 = await (await call(bootstrapper, "/templates/render-template-v2", "PUT", request)).json();
	expect(v2).toEqual(preview);
	const other = await newRepository("different project");
	const otherResult = await (await call(bootstrapper, "/templates/render-template-v2", "PUT", { ...request, ownerResourceRid: other.rid })).json();
	expect(otherResult.sourceCode).not.toEqual(v2.sourceCode);
	const otherPreview = await (await call(bootstrapper, "/templates/render-template", "POST", { ...request, ownerResourceRid: other.rid })).json();
	expect(otherPreview).toEqual(otherResult);
	expect(filesOf(other.rid).size).toBe(0);
	const previousHead = headOf(repo.rid);
	expect((await call(bootstrapper, `/repos/${repo.rid}/child-templates`, "POST", { childTemplateIdsByPath: { unknown: "missing" } })).status).toBe(400);
	expect(headOf(repo.rid)).toBe(previousHead);
});

test("the configure step resolves ancestors for the location path", async () => {
	const results = await graphql([
		{
			hash: "042bc61a4e07c8b804fb8d7fdb3ab61e0d228bb3dc1cdf8d39d3fe003d8f1ecf",
			name: "ConfigureAndSaveStepPanelFolderResourceQuery",
			variables: { rid: "ri.compass.main.folder.proj-demo" },
		},
	]);
	const resource = results[0].resourceMetadata;
	expect(Array.isArray(resource.ancestors)).toBe(true);
	expect(resource.ancestors.length).toBeGreaterThan(0);
	expect(resource.ancestors[0].rid).toBeString();
});

test("compute selector data lists a usable profile", async () => {
	const [data] = await graphql([
		{
			hash: "042bc61a4e07c8b804fb8d7fdb3ab61e0d228bb3dc1cdf8d39d3fe003d8f1ecf",
			name: "WorkspaceComputeResourcesSelectorQuery",
			variables: { projectRid: "ri.compass.main.folder.proj-demo" },
		},
	]);
	expect(data.containerResourcesConfiguration.maxCpu).toBe(1);
	const [profile] = data.containerProfileFamilies.codeWorkspaces;
	expect(profile.resourceThresholds.maxCpu).toBe(1);
	expect(profile.permissionsInProject.canUse).toBe(true);
});

test("a created workspace exposes its version image, runtime and git head", async () => {
	const repo = await newRepository(`ws-${crypto.randomUUID()}`);
	const container = await (
		await call(containerService, "/containers", "POST", {
			name: "Template workspace",
			imageType: "CODE",
			repositoryRid: repo.rid,
			parentRid: repo.rid,
		})
	).json();
	await call(
		containerService,
		`/containers/${container.rid}/versions`,
		"POST",
		{
			branch: "master",
			runtime: {
				idleTimeout: "THIRTY_MINUTES",
				environmentVariables: { A: "1" },
				resourcesV2: { cpu: 1, memoryInMb: 8192, gpu: 0 },
			},
		},
	);
	const deployment = await (
		await call(
			containerService,
			`/containers/${container.rid}/deployments?branch=master`,
			"POST",
			{},
		)
	).json();
	expect(versions.some((entry) => entry.containerRid === container.rid)).toBe(
		true,
	);
	const data = resolveQuery(
		"query TemplateWorkspaceStateTestQuery($containerRid: RID!, $deploymentRid: RID!, $containerBranch: String!) { container(rid: $containerRid) { versions(branch: $containerBranch, pageSize: 1) { values { container { rid } image { rid } branch runtime { idleTimeout environmentVariables { name value } resourcesV2 { cpu gpu } } } } } containerDeployment(rid: $deploymentRid) { gitStatus { head { commitish } } version { image { rid } } } }",
		{
			containerRid: container.rid,
			deploymentRid: deployment.deploymentRid,
			containerBranch: "master",
		},
	) as {
		container: {
			versions: {
				values: {
					container: { rid: string };
					image: { rid: string };
					runtime: {
						environmentVariables: unknown[];
						resourcesV2: { cpu: number };
					};
				}[];
			};
		};
		containerDeployment: {
			gitStatus: { head: { commitish: string } };
			version: { image: { rid: string } };
		};
	};
	const latest = data.container.versions.values[0];
	expect(latest.container.rid).toBe(container.rid);
	expect(latest.image.rid).toBeString();
	expect(latest.runtime.environmentVariables).toEqual([
		expect.objectContaining({ name: "A", value: "1" }),
	]);
	expect(latest.runtime.resourcesV2.cpu).toBe(1);
	expect(data.containerDeployment.gitStatus.head.commitish).toBe(
		"refs/heads/master",
	);
	expect(data.containerDeployment.version.image.rid).toBe(latest.image.rid);
	expect(containers.some((entry) => entry.rid === container.rid)).toBe(true);
});
