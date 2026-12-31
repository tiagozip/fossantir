import { expect, test } from "bun:test";
import artifacts, { artifactsSearch } from "../services/artifacts";

const call = async (service: typeof artifacts, path: string, method: string, payload?: unknown, init: RequestInit = {}) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { ...init, method, body: init.body ?? (payload === undefined ? undefined : JSON.stringify(payload)) });
	const res = await service.handle({ path, method, url, req, body: async () => payload ?? {} });
	if (!res) throw new Error(`Unhandled ${path}`);
	expect(res.status).toBe(200);
	return res.json();
};

test("ArtifactsSearchService searches persisted package names and versions", async () => {
	const created = await call(artifacts, "/artifacts/api/repositories", "PUT", { name: `search-${crypto.randomUUID()}`, parentCompassRid: "ri.compass.main.folder.proj-demo" });
	const rid = created.artifactsRepositoryRid;
	const token = (await call(artifacts, `/artifacts/api/repositories/${rid}/conda/token`, "GET")).token;
	const contents = `/artifacts/api/repositories/${rid}/contents/release/conda/linux-64`;
	for (const version of ["1.0", "2.0"]) await call(artifacts, `${contents}/searchpkg-${version}-0.tar.bz2`, "PUT", undefined, { headers: { "x-artifacts-token": token }, body: "tiny" });
	const path = "/foundry-search/api/artifacts/v0/search";
	const found = await call(artifactsSearch, path, "POST", { repositoryRid: rid, searchType: "CONDA", name: "searchpkg" });
	expect(found.results).toEqual([expect.objectContaining({ name: "searchpkg", repositoryRid: rid, layout: "conda" })]);
	expect((await call(artifactsSearch, path, "POST", { repositoryRid: rid, searchType: "CONDA", name: "missing" })).results).toEqual([]);
	const versionsPath = "/foundry-search/api/artifacts/v0/artifact/versions";
	const versions = await call(artifactsSearch, versionsPath, "POST", { repositoryRid: rid, layout: "CONDA", name: "searchpkg" });
	expect(versions.versions.map((item: { version: string }) => item.version).sort()).toEqual(["1.0", "2.0"]);
	expect((await call(artifactsSearch, versionsPath, "POST", { repositoryRid: rid, layout: "CONDA", name: "missing" })).versions).toEqual([]);
});
