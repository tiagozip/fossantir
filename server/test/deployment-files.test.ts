import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { commitToBranch } from "../lib/code-repo";
import { dispatch, loadServices } from "../router";
import { containers, deployments } from "../services/code-workspaces";

const root = "/foundry-container-service/api";
const call = async (path: string, method = "GET", data?: string | Uint8Array, status = 200) => {
	const url = new URL(`http://localhost${root}${path}`);
	const response = await dispatch(new Request(url, { method, body: data }), url, url.pathname);
	expect(response?.status).toBe(status);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

test("deployment file operations persist binary data, search, paginate and move atomically", async () => {
	await loadServices();
	const container = `ri.foundry-container-service.main.container.${crypto.randomUUID()}`;
	const rid = `ri.foundry-container-service.main.deployment.${crypto.randomUUID()}`;
	containers.push({ rid: container, name: "Test", kind: "JUPYTER", repositoryRid: null, projectRid: null, license: null, createdBy: "admin", createdAt: "", updatedAt: "" });
	deployments.push({ deploymentRid: rid, containerRid: container, branch: "master", versionId: null, externalId: null, status: "RUNNING", sessionToken: "", url: "", createdBy: "admin", createdAt: "" });
	const base = `/deployments/${rid}/files`;
	const file = `/deployments/${rid}/files/contents/data%2Ftest.py`;
	await call(file, "POST", "Hello\nworld", 204);
	await call(`/deployments/${rid}/files/contents/data%2Ftable.csv`, "POST", "x,1", 204);
	expect(await (await call(file)).text()).toBe("Hello\nworld");
	expect(Buffer.from((await kvGet<Record<string, string>>("deployment-files", rid))?.["data/test.py"] ?? "", "base64").toString()).toBe("Hello\nworld");
	expect((await (await call(`${base}?paths=data%2Ftest.py&paths=missing`)).json()).files).toEqual({
		"data/test.py": { path: "data/test.py", sizeBytes: 11 },
	});
	expect((await (await call(`/deployments/${rid}/files/list?regex=\\.csv$`)).json()).paths).toEqual(["data/table.csv"]);
	expect((await (await call(`/deployments/${rid}/files/code-files-in-data-directories?limit=1`)).json()).codeFiles).toEqual(["data/test.py"]);
	expect((await (await call(`/deployments/${rid}/files/data-files-in-synchronous-checkpoint`)).json()).dataFiles).toEqual(["data/table.csv"]);
	expect((await (await call(`/deployments/${rid}/files/search/data%2Ftest.py`, "POST", JSON.stringify({query: "WORLD"}))).json()).matches).toEqual([{lineNumber: 2, column: 1, line: "world"}]);
	const move = JSON.stringify({ moves: [{ sourcePath: "data/test.py", destinationPath: "data/new.py" }] });
	await call(`/deployments/${rid}/files/move-dry-run`, "POST", move);
	expect(await (await call(file)).text()).toBe("Hello\nworld");
	await call(`/deployments/${rid}/files/move`, "POST", move);
	await call(file, "GET", undefined, 404);
	const moved = `${base}/contents/data%2Fnew.py`;
	expect(await (await call(moved)).text()).toBe("Hello\nworld");
	await call(`${moved}?doNotOverride=true`, "POST", "other", 409);
	await call(moved, "DELETE", undefined, 204);
	await call(moved, "GET", undefined, 404);
	expect(await kvGet<Record<string, string>>("deployment-files", rid)).toEqual({ "data/table.csv": Buffer.from("x,1").toString("base64") });

	for (const name of ["data-tmp/work.py", "data-checkpoint/job.sql", "data-checkpoint/input.csv", "data-tmp/cache.bin"])
		await call(`${base}/contents/${encodeURIComponent(name)}`, "POST", "x", 204);
	const page = await (await call(`${base}/code-files-in-data-directories?limit=1`)).json();
	expect(page.codeFiles).toEqual(["data-checkpoint/job.sql"]);
	expect(page.nextPageToken).toBe("1");
	expect(await (await call(`${base}/code-files-in-data-directories?limit=1&pageToken=${page.nextPageToken}`)).json()).toEqual({codeFiles:["data-tmp/work.py"],nextPageToken:null});
	expect((await (await call(`${base}/data-files-in-synchronous-checkpoint`)).json()).dataFiles).toEqual(["data/table.csv"]);

	const special = `/deployments/${rid}/files/contents/__proto__`;
	const bytes = Uint8Array.of(0, 128, 255);
	await call(special, "POST", bytes, 204);
	expect(new Uint8Array(await (await call(special)).arrayBuffer())).toEqual(bytes);
	await call(special, "DELETE", undefined, 204);
	await call(special, "GET", undefined, 404);

	const repoRid = `ri.stemma.main.repository.${crypto.randomUUID()}`;
	await commitToBranch(
		repoRid,
		"master",
		"initial",
		new Map([["src/init.py", "print(1)\n"]]),
	);
	const repoContainer = `ri.foundry-container-service.main.container.${crypto.randomUUID()}`;
	const repoDeployment = `ri.foundry-container-service.main.deployment.${crypto.randomUUID()}`;
	containers.push({
		rid: repoContainer,
		name: "RepoContainer",
		kind: "JUPYTER",
		repositoryRid: repoRid,
		projectRid: null,
		license: null,
		createdBy: "admin",
		createdAt: "",
		updatedAt: "",
	});
	deployments.push({
		deploymentRid: repoDeployment,
		containerRid: repoContainer,
		branch: "master",
		versionId: null,
		externalId: null,
		status: "RUNNING",
		sessionToken: "",
		url: "",
		createdBy: "admin",
		createdAt: "",
	});
	const repoBase = `/deployments/${repoDeployment}/files`;
	const expectedIndex = { "src/init.py": { path: "src/init.py", sizeBytes: 9 } };
	expect((await (await call(repoBase)).json()).files).toEqual(expectedIndex);
	await commitToBranch(
		repoRid,
		"master",
		"later",
		new Map([
			["src/init.py", "print(2)\n"],
			["src/extra.py", "print(3)\n"],
		]),
	);
	expect((await (await call(repoBase)).json()).files).toEqual(expectedIndex);
});
