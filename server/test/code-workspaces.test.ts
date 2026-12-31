import { beforeAll, expect, test } from "bun:test";
import { migrate } from "../db";
import {
	commitToBranch,
	filesOf,
	headOf,
	commitOf,
	templateConfigOf,
} from "../lib/code-repo";
import { files as datasetFiles } from "../lib/store";
import type { Service } from "../router";
import containers, {
	containerProxyResponse,
} from "../services/code-workspaces";
import { operationsFor } from "../services/compass";
import bootstrapper from "../services/repository-bootstrapper";
import stemma from "../services/stemma";
import gateway, { resolveQuery } from "../services/graphql-gateway";
import { byRid } from "../lib/store";
import {
	type CurrentUser,
	LEGACY_USER_ID,
	userContext,
} from "../lib/current-user";

beforeAll(async () => {
	await migrate();
});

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
	const url = new URL(`http://localhost:5583${service.prefix}${path}`);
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

test("Jupyter initialization snapshots local data and protects existing repository files", async () => {
	const repo = await (
		await call(stemma, "/repos", "POST", {
			name: `notebook-${crypto.randomUUID()}`,
			parentRid: "ri.compass.main.folder.proj-demo",
		})
	).json();
	const path = `/repos/${repo.rid}/bootstrap`;
	expect((await call(bootstrapper, path, "POST", null)).status).toBe(400);
	expect(filesOf(repo.rid).size).toBe(0);
	expect(
		(
			await call(bootstrapper, path, "POST", {
				parentTemplateId: "jupyter-workspaces",
			})
		).status,
	).toBe(204);
	expect(filesOf(repo.rid).get("flights.csv")).toBe(
		datasetFiles.find(
			(file) => file.datasetRid === "ri.foundry.main.dataset.flights",
		)?.content,
	);
	const notebook = JSON.parse(filesOf(repo.rid).get("flights.ipynb") ?? "null");
	expect(notebook.nbformat).toBe(4);
	expect(notebook.cells[0].source.join("")).toContain('open("flights.csv")');
	expect(templateConfigOf(repo.rid)?.parentTemplateId).toBe(
		"jupyter-workspaces",
	);
	expect(commitOf(repo.rid, headOf(repo.rid))?.files["flights.csv"]).toBe(
		filesOf(repo.rid).get("flights.csv"),
	);
	await commitToBranch(
		repo.rid,
		"master",
		"edit",
		new Map([["flights.csv", "user edit"]]),
	);
	expect(
		(
			await call(bootstrapper, path, "POST", {
				parentTemplateId: "jupyter-workspaces",
			})
		).status,
	).toBe(409);
	expect(filesOf(repo.rid).get("flights.csv")).toBe("user edit");
	const container = await (
		await call(containers, "/containers", "POST", {
			name: "Local notebook",
			imageType: "JUPYTER",
			repositoryRid: repo.rid,
			parentRid: repo.rid,
		})
	).json();
	const resource = byRid(container.rid);
	expect(resource?.parent).toBe(repo.rid);
	expect(resource?.type).toBe("container");
	if (!resource) throw new Error("Container missing from Compass");
	expect(operationsFor(resource)).toContain(
		"foundry-container-service:view-container",
	);
	expect(operationsFor(resource)).toContain(
		"foundry-container-service:edit-container",
	);
});

const buildWorkspace = async (parentTemplateId: string, imageType: string) => {
	const repo = await (
		await call(stemma, "/repos", "POST", {
			name: `${imageType.toLowerCase()}-${crypto.randomUUID()}`,
			parentRid: "ri.compass.main.folder.proj-demo",
		})
	).json();
	expect(
		(
			await call(bootstrapper, `/repos/${repo.rid}/bootstrap`, "POST", {
				parentTemplateId,
			})
		).status,
	).toBe(204);
	const created = await (
		await call(containers, "/containers", "POST", {
			name: `${imageType} workspace`,
			imageType,
			repositoryRid: repo.rid,
			parentRid: repo.rid,
		})
	).json();
	expect(created.type).toBe(imageType);
	const deployment = await (
		await call(
			containers,
			`/containers/${created.rid}/deployments?branch=master`,
			"POST",
		)
	).json();
	return { repo, created, deployment };
};

const proxyText = async (deployment: { url: string }) => {
	const url = new URL(deployment.url);
	const response = await containerProxyResponse(url, new Request(url));
	expect(response?.status).toBe(200);
	return (await response?.text()) ?? "";
};

const runFileInProxy = async (
	deployment: { url: string },
	path: string,
	contents?: string,
) => {
	const url = new URL(deployment.url);
	const runUrl = new URL(
		`${url.pathname}/execute${url.search}`,
		url.origin,
	);
	return (await (
		await containerProxyResponse(
			runUrl,
			new Request(runUrl, {
				method: "POST",
				body: JSON.stringify({ path, contents }),
			}),
		)
	)?.json()) as { ok: boolean; stdout: string; error?: string };
};

test("VS Code workspaces serve an editor runtime that runs python files", async () => {
	const { deployment } = await buildWorkspace("vscode-workspaces", "CODE");
	const html = await proxyText(deployment);
	expect(html).toContain("VS Code runtime ready");
	expect(html).toContain("main.py");
	expect(html).toContain("flights.csv");
	const output = await runFileInProxy(deployment, "main.py");
	expect(output.ok).toBe(true);
	expect(output.stdout).toContain("Loaded 3 flights");
	const edited = await runFileInProxy(
		deployment,
		"main.py",
		"print('edited run')\n",
	);
	expect(edited.ok).toBe(true);
	expect(edited.stdout).toContain("edited run");
});

const commitInProxy = async (
	deployment: { url: string },
	body: Record<string, unknown>,
) => {
	const url = new URL(deployment.url);
	const commitUrl = new URL(`${url.pathname}/commit${url.search}`, url.origin);
	const response = await containerProxyResponse(
		commitUrl,
		new Request(commitUrl, { method: "POST", body: JSON.stringify(body) }),
	);
	return {
		status: response?.status,
		body: (await response?.json()) as {
			ok: boolean;
			changed?: boolean;
			commit?: string;
			branch?: string;
			error?: string;
		},
	};
};

const rscript = process.env.FOSSANTIR_RSCRIPT || "Rscript";

test("RStudio workspaces serve an editor runtime that runs R scripts", async () => {
	const { deployment } = await buildWorkspace("rstudio-workspaces", "RSTUDIO");
	const html = await proxyText(deployment);
	expect(html).toContain("RStudio runtime ready");
	expect(html).toContain("analysis.R");
	expect(html).toContain("flights.csv");
	expect(html).toContain('id="save"');
	const output = await runFileInProxy(deployment, "analysis.R");
	if (Bun.which(rscript) === null) {
		expect(output.ok).toBe(false);
		expect(output.error).toContain("is not available");
		return;
	}
	expect(output.ok).toBe(true);
	expect(output.stdout).toContain("origin");
	const edited = await runFileInProxy(
		deployment,
		"analysis.R",
		'flights <- read.csv("flights.csv")\ncat("rows:", nrow(flights), "\\n")\n',
	);
	expect(edited.ok).toBe(true);
	expect(edited.stdout).toContain("rows: 3");
	const failed = await runFileInProxy(deployment, "analysis.R", "stop('boom')\n");
	expect(failed.ok).toBe(false);
	expect(failed.error).toContain("boom");
});

test("a missing R interpreter reports a clear message", async () => {
	const { deployment } = await buildWorkspace("rstudio-workspaces", "RSTUDIO");
	const previous = process.env.FOSSANTIR_RSCRIPT;
	process.env.FOSSANTIR_RSCRIPT = "fossantir-no-such-rscript";
	try {
		const output = await runFileInProxy(deployment, "analysis.R");
		expect(output.ok).toBe(false);
		expect(output.error).toContain(
			"fossantir-no-such-rscript is not available",
		);
	} finally {
		if (previous === undefined) delete process.env.FOSSANTIR_RSCRIPT;
		else process.env.FOSSANTIR_RSCRIPT = previous;
	}
});

test("editor runtimes commit edits back to the repository branch", async () => {
	const { repo, deployment } = await buildWorkspace("vscode-workspaces", "CODE");
	const before = headOf(repo.rid, "master");
	const unchanged = await commitInProxy(deployment, {
		path: "main.py",
		contents: filesOf(repo.rid).get("main.py"),
	});
	expect(unchanged.body).toMatchObject({ ok: true, changed: false });
	expect(headOf(repo.rid, "master")).toBe(before);
	const committed = await commitInProxy(deployment, {
		path: "main.py",
		contents: "print('committed edit')\n",
		message: "Edit main",
	});
	expect(committed.body).toMatchObject({ ok: true, changed: true, branch: "master" });
	const head = headOf(repo.rid, "master");
	expect(head).toBe(committed.body.commit as string);
	expect(commitOf(repo.rid, head)?.parents).toEqual([before]);
	expect(commitOf(repo.rid, head)?.message).toBe("Edit main");
	expect(filesOf(repo.rid).get("main.py")).toBe("print('committed edit')\n");
	expect(filesOf(repo.rid).has("flights.csv")).toBe(true);
	expect(await proxyText(deployment)).toContain("committed edit");
	const run = await runFileInProxy(deployment, "main.py");
	expect(run.stdout).toContain("committed edit");
	const added = await commitInProxy(deployment, {
		path: "notes/todo.md",
		contents: "- check\n",
	});
	expect(added.body.ok).toBe(true);
	expect(filesOf(repo.rid).get("notes/todo.md")).toBe("- check\n");
	const traversal = await commitInProxy(deployment, {
		path: "../etc/passwd",
		contents: "x",
	});
	expect(traversal.status).toBe(400);
	const missing = await commitInProxy(deployment, { path: "main.py" });
	expect(missing.status).toBe(400);
	const url = new URL(deployment.url);
	const denied = new URL(
		`${url.pathname}/commit?session_token=wrong`,
		url.origin,
	);
	const forbidden = await containerProxyResponse(
		denied,
		new Request(denied, { method: "POST", body: "{}" }),
	);
	expect(forbidden?.status).toBe(403);
});

test("the license selector lists a license for RStudio image types", async () => {
	const response = await userContext.run(owner, () =>
		call(gateway, "/bulk", "POST", {
			requests: [
				{
					hash: "7eb09e801c784e9b92bac0a6805a150adc4534e4566d972f6f6445616e55c378",
					name: "LicenseSelectorQuery",
					variables: {
						filter: { imageTypes: ["RSTUDIO"] },
						pageSize: 20,
					},
				},
			],
		}),
	);
	const data = JSON.parse((await response.text()).trim().slice(5)).data as {
		containerImages: Array<{
			licenses: { values: Array<{ name: string; rid: string }> };
		}>;
	};
	expect(data.containerImages).toHaveLength(1);
	expect(data.containerImages[0].licenses.values[0].name).toBe(
		"RSTUDIO developer license",
	);
});

test("workspace configuration queries sharing a hash resolve independently", async () => {
	const response = await userContext.run(owner, () =>
		call(gateway, "/bulk", "POST", {
			requests: [
				{
					hash: "042bc61a4e07c8b804fb8d7fdb3ab61e0d228bb3dc1cdf8d39d3fe003d8f1ecf",
					name: "ConfigureAndSaveQuickSaveLocationsQuery",
					variables: {
						recentsLimit: 5,
						repositoryRid: "",
						skipRepository: true,
					},
				},
				{
					hash: "042bc61a4e07c8b804fb8d7fdb3ab61e0d228bb3dc1cdf8d39d3fe003d8f1ecf",
					name: "ConfigureAndSaveStepPanelFolderResourceQuery",
					variables: { rid: "ri.compass.main.folder.proj-demo" },
				},
			],
		}),
	);
	const results = (await response.text())
		.trim()
		.split("\n\n")
		.map((line) => JSON.parse(line.slice(5)).data);
	expect(results[0].homeProject).toBeNull();
	expect(
		results[1].resourceMetadata.project.containerProfileResourceThresholds
			.codeWorkspaces.maxCpu,
	).toBe(1);
});

test("deployments expose a running status to the workspace subscription", async () => {
	const repo = await (
		await call(stemma, "/repos", "POST", {
			name: `subscribed-notebook-${crypto.randomUUID()}`,
			parentRid: "ri.compass.main.folder.proj-demo",
		})
	).json();
	expect(
		(
			await call(bootstrapper, `/repos/${repo.rid}/bootstrap`, "POST", {
				parentTemplateId: "jupyter-workspaces",
			})
		).status,
	).toBe(204);
	const created = await (
		await call(containers, "/containers", "POST", {
			name: "Subscribed notebook",
			imageType: "JUPYTER",
			repositoryRid: repo.rid,
		})
	).json();
	expect(created.type).toBe("JUPYTER");
	const deployment = await (
		await call(
			containers,
			`/containers/${created.rid}/deployments?branch=master`,
			"POST",
		)
	).json();
	expect(deployment.deploymentRid).toStartWith(
		"ri.foundry-container-service.main.deployment.",
	);
	const restStatus = await (
		await call(
			containers,
			`/deployments/${encodeURIComponent(deployment.deploymentRid)}/status`,
		)
	).json();
	expect(restStatus).toMatchObject({
		deploymentRid: deployment.deploymentRid,
		status: "RUNNING",
		flags: [],
	});
	const status = resolveQuery(
		"subscription ReadWriteAppDeploymentStatusSubscription($deploymentRid: RID!) {\n  containerDeploymentStatusUpdated(rid: $deploymentRid) {\n    status {\n      __typename\n    }\n    flags\n    _id\n  }\n}",
		{ deploymentRid: deployment.deploymentRid },
	) as { containerDeploymentStatusUpdated: { status: { __typename: string } } };
	expect(status.containerDeploymentStatusUpdated.status.__typename).toBe(
		"ContainerDeploymentStatus_Running",
	);
	const deploymentUrl = new URL(deployment.url);
	const proxy = await containerProxyResponse(
		deploymentUrl,
		new Request(deploymentUrl),
	);
	expect(proxy?.status).toBe(200);
	expect(await proxy?.text()).toContain("Notebook runtime ready");
	const runUrl = new URL(`${deploymentUrl.pathname}/execute${deploymentUrl.search}`, deploymentUrl.origin);
	const output = await (
		await containerProxyResponse(
			runUrl,
			new Request(runUrl, {
				method: "POST",
				body: JSON.stringify({ code: "print('ready')\n1 + 1" }),
			}),
		)
	)?.json();
	expect(output).toMatchObject({ ok: true, stdout: "ready\n", result: "2" });
	expect(
		(
			await containerProxyResponse(
				new URL(
					`${deploymentUrl.pathname}?session_token=wrong`,
					deploymentUrl.origin,
				),
				new Request(deploymentUrl),
			)
		)?.status,
	).toBe(403);
});
