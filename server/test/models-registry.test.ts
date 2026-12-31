import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

await loadServices();

const call = async (method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await dispatch(new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: method === "GET" ? undefined : JSON.stringify(payload ?? {}),
	}), url, url.pathname);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

const create = async (name: string) => {
	const response = await call("POST", "/models/api/model/v2", {
		type: "byParentRidName",
		byParentRidName: {
			name: `${name}-${crypto.randomUUID()}`,
			parentRid: "ri.compass.main.folder.root",
			markings: [],
			modelCreationSource: { type: "manual" },
		},
	});
	expect(response.status).toBe(200);
	const { modelRid } = await response.json();
	expect(modelRid).toStartWith("ri.models.main.model.");
	return modelRid as string;
};

const json = async (method: string, path: string, payload?: unknown) => {
	const response = await call(method, path, payload);
	expect(response.status).toBe(200);
	return response.json();
};

test("client v2 creation persists registry and Compass state without hijacking variants", async () => {
	const modelRid = await create("churn");
	const model = await json("GET", `/models/api/model/${modelRid}`);
	expect(model.name).toStartWith("churn-");
	expect(model.source).toEqual({ type: "manual" });
	expect(resources.find((item) => item.rid === modelRid)).toMatchObject({
		name: model.name, type: "model", parent: "ri.compass.main.folder.root",
	});
	const stored = await kvGet<{ entries: [string, { name: string }][] }>("models-registry", "models");
	expect(stored?.entries.find(([rid]) => rid === modelRid)?.[1].name).toBe(model.name);
	expect((await call("POST", "/models/api/model/v2", {
		type: "byParentRidName",
		byParentRidName: { name: model.name, parentRid: "ri.compass.main.folder.root" },
	})).status).toBe(409);
	const variant = await json("POST", "/models/api/model/v2", { displayName: "legacy variant", modelType: { type: "concrete", concrete: {} } });
	expect(variant.modelVariantRid).toStartWith("ri.models.main.model-variant.");
	expect((await json("GET", `/models/api/model/v2/variant/${variant.modelVariantRid}`)).displayName).toBe("legacy variant");
	expect((await call("DELETE", `/models/api/model/${modelRid}`)).status).toBe(204);
	expect((await call("GET", `/models/api/model/${modelRid}`)).status).toBe(404);
	expect(resources.some((item) => item.rid === modelRid)).toBe(false);
});

test("versions filter and paginate by branch, stage, resolve, promote, search and delete", async () => {
	const modelRid = await create("branches");
	const targetRid = await create("production");
	const first = await json("POST", `/models/api/model/${modelRid}/versions`, { branch: "dev" });
	const second = await json("POST", `/models/api/model/${modelRid}/versions`, { branch: "dev" });
	await json("POST", `/models/api/model/${modelRid}/versions`, { branch: "master" });
	expect(first.semver).toBe("0.0.1");
	expect(second.semver).toBe("0.0.2");
	const dev = await json("GET", `/models/api/model/${modelRid}/branch/dev/versions?pageSize=1`);
	expect(dev.modelVersions).toHaveLength(1);
	expect(dev.modelVersions[0].rid).toBe(second.rid);
	expect(dev.nextPageToken).toBe("1");
	const next = await json("GET", `/models/api/model/${modelRid}/branch/dev/versions?pageSize=1&pageToken=${dev.nextPageToken}`);
	expect(next.modelVersions).toHaveLength(1);
	expect(next.modelVersions[0].rid).toBe(first.rid);
	expect(next.nextPageToken).toBeNull();
	expect((await json("GET", `/models/api/model/${modelRid}/versions`)).values).toHaveLength(3);
	const detail = await json("GET", `/models/api/model/${modelRid}/versions/${first.rid}`);
	expect(detail.rid).toBe(first.rid);
	await json("POST", `/models/api/model/${modelRid}/versions/${first.rid}`, { type: "released" });
	expect((await json("GET", `/models/api/model/${modelRid}/versions/${first.rid}`)).stage).toEqual({ type: "released" });
	const promoted = await json("POST", `/models/api/model/promote/${second.rid}/model/${targetRid}/branch/master`);
	expect(promoted.modelRid).toBe(targetRid);
	expect(promoted.branch).toBe("master");
	expect(promoted.semver).toBe("0.0.1");
	expect((await json("GET", `/models/api/model/${targetRid}/versions/${promoted.rid}`)).rid).toBe(promoted.rid);
	const batch = await json("POST", "/models/api/model/versions/batch", { modelVersionRids: [first.rid, promoted.rid, "nope"] });
	expect(Object.keys(batch.modelVersions).sort()).toEqual([first.rid, promoted.rid].sort());
	const found = await json("PUT", "/models/api/model/model-version-search", { modelRid, branch: "dev", semver: "0.0.2" });
	expect(found.rid).toBe(second.rid);
	expect(await json("PUT", "/models/api/model/model-version-search", { modelRid, branch: "master", semver: "0.0.2" })).toBeNull();
	const resolved = await json("PUT", `/models/api/model/${modelRid}/resolved-branch`, { branches: ["missing", "dev", "master"] });
	expect(resolved.modelVersionRidAndBranch).toEqual({ branch: "dev", modelVersionRid: second.rid });
	expect((await call("DELETE", `/models/api/model/${modelRid}`)).status).toBe(204);
	const stored = await kvGet<{ entries: [string, unknown][] }>("models-registry", "versions");
	expect(stored?.entries.some(([rid]) => rid === first.rid)).toBe(false);
	expect(stored?.entries.some(([rid]) => rid === promoted.rid)).toBe(true);
	expect((await json("POST", "/models/api/model/versions/batch", { modelVersionRids: [first.rid, promoted.rid] })).modelVersions).toEqual({ [promoted.rid]: promoted });
});

test("stored files, environment and build metadata drive compatibility and eligibility", async () => {
	const modelRid = await create("artifacts");
	const version = await json("POST", `/models/api/model/${modelRid}/versions`, {
		branch: "dev", environment: { pythonVersion: "3.12", packages: ["numpy"] },
		condaSolve: { status: "SUCCEEDED", packages: ["numpy=2"] }, miceBuildStatus: "SUCCEEDED",
		containerConfig: "config bytes", artifactFile: { base64: Buffer.from("weights").toString("base64") },
		layers: { image: { "sha256:123": "layer bytes" } },
	});
	const empty = await json("POST", `/models/api/model/${modelRid}/versions`, { branch: "empty" });
	expect(await json("GET", `/models/api/model/versions/${version.rid}/environment`)).toEqual({ pythonVersion: "3.12", packages: ["numpy"] });
	expect((await json("GET", `/models/api/model/${modelRid}/versions/${version.rid}/condaSolve`)).packages).toEqual(["numpy=2"]);
	expect((await call("GET", `/models/api/model/${modelRid}/versions/${empty.rid}/condaSolve`)).status).toBe(404);
	const emptyConfig = await call("GET", `/models/api/model/${modelRid}/versions/${empty.rid}/containerConfig`);
	expect(emptyConfig.status).toBe(200);
	expect(Buffer.from(await emptyConfig.arrayBuffer()).toString("base64")).toBe("UEsFBgAAAAAAAAAAAAAAAAAAAAAAAA==");
	const config = await call("GET", `/models/api/model/${modelRid}/versions/${version.rid}/containerConfig`);
	expect(config.status).toBe(200);
	expect(config.headers.get("content-type")).toBe("application/octet-stream");
	expect(await config.text()).toBe("config bytes");
	const artifact = await call("GET", `/models/api/model/${modelRid}/versions/${version.rid}/artifactFile`);
	expect(artifact.status).toBe(200);
	expect(await artifact.text()).toBe("weights");
	const layer = await call("GET", `/models/api/model/${modelRid}/versions/${version.rid}/layerBlob?dockerName=image&digest=sha256%3A123`);
	expect(layer.status).toBe(200);
	expect(await layer.text()).toBe("layer bytes");
	expect((await call("GET", `/models/api/model/${modelRid}/versions/${version.rid}/layerBlob?dockerName=image&digest=missing`)).status).toBe(404);
	expect(await json("GET", `/models/api/model/${version.rid}/mice-compatible`)).toBe(true);
	expect(await json("GET", `/models/api/model/${empty.rid}/mice-compatible`)).toBe(false);
	expect((await json("GET", `/models/api/model/${empty.rid}/mice-compatibility`)).reasons).toHaveLength(2);
	expect((await json("GET", `/models/api/model/${version.rid}/mice-compatibility`)).reasons).toEqual([]);
	expect((await json("GET", `/models/api/model/${version.rid}/mice-build-status`)).status).toBe("SUCCEEDED");
	expect((await json("GET", `/models/api/model/${empty.rid}/mice-build-status`)).status).toBe("NOT_STARTED");
	expect((await json("GET", `/models/api/model/${modelRid}/branch/dev/lms-registration-eligibility?modelVersionRid=${version.rid}`)).eligible).toBe(true);
	expect((await json("GET", `/models/api/model/${modelRid}/branch/empty/lms-registration-eligibility`)).eligible).toBe(false);
	expect((await json("GET", `/models/api/model/${modelRid}/branch/dev/lms-registration-eligibility?modelVersionRid=${empty.rid}`)).eligible).toBe(false);
	const copy = await json("POST", `/models/api/model/${modelRid}/versionFromReference`, { referenceVersionRid: version.rid, branch: "copy" });
	expect(copy.modelVersion.artifactFile).toEqual(version.artifactFile);
	const sameBranchCopy = await json("POST", `/models/api/model/${modelRid}/versionFromReference`, { referenceVersionRid: version.rid });
	expect(sameBranchCopy.branch).toBe("dev");
	expect(sameBranchCopy.semver).toBe("0.0.2");
	expect(sameBranchCopy.modelVersion.artifactFile).toEqual(version.artifactFile);
	const fromAdapter = await json("POST", `/models/api/model/${modelRid}/versionFromReference`, {
		versionNotes: "adapter release",
		modelAdapterConfig: { threshold: "0.5" },
		modelAdapterReference: {
			type: "registeredAdapter",
			registeredAdapter: { repositoryRid: "ri.stemma.main.repository.adapter", displayName: "churn", version: "1.0.0", branch: "adapter-dev" },
		},
		modelStateFilesMetadata: {},
	});
	expect(fromAdapter.branch).toBe("adapter-dev");
	expect(fromAdapter.semver).toBe("0.0.1");
	expect((await json("GET", `/models/api/model/${modelRid}/branch/adapter-dev/versions`)).modelVersions[0].rid).toBe(fromAdapter.rid);
	expect((await call("POST", `/models/api/model/${modelRid}/versionFromReference`, { referenceVersionRid: "ri.models.main.model-version.missing" })).status).toBe(404);
	expect((await json("PUT", `/models/api/model/${version.rid}/usage`, { modelRid })).usages).toEqual(expect.arrayContaining([
		{ modelRid, modelVersionRid: copy.rid, branch: "copy" },
		{ modelRid, modelVersionRid: sameBranchCopy.rid, branch: "dev" },
	]));
	expect((await json("PUT", `/models/api/model/${version.rid}/usage`, { modelRid: "other" })).usages).toEqual([]);
	expect((await call("POST", `/models/api/model/${modelRid}/source`, { modelCreationSource: { type: "imported" } })).status).toBe(204);
	expect((await json("GET", `/models/api/model/${modelRid}`)).source).toEqual({ type: "imported" });
	const otherRid = await create("other");
	expect((await call("GET", `/models/api/model/${otherRid}/versions/${version.rid}/artifactFile`)).status).toBe(404);
});

test("missing resource ids return resource errors rather than a catch-all", async () => {
	expect((await call("GET", "/models/api/model/ri.fossantir.main.sample.1")).status).toBe(404);
	expect((await call("GET", "/models/api/model/ri.fossantir.main.sample.1/versions")).status).toBe(404);
	expect((await call("POST", "/models/api/model/v2", { type: "byParentRidName", byParentRidName: { name: "" } })).status).toBe(400);
});

test("the seeded demo model version serves an empty container config zip", async () => {
	const response = await call("GET", "/models/api/model/ri.models.main.model.demo/versions/1/containerConfig");
	expect(response.status).toBe(200);
	expect(Buffer.from(await response.arrayBuffer()).toString("base64")).toBe("UEsFBgAAAAAAAAAAAAAAAAAAAAAAAA==");
	expect((await call("GET", "/models/api/model/ri.models.main.model.demo/versions/missing/containerConfig")).status).toBe(404);
});
