import { expect, test } from "bun:test";
import artifacts from "../services/artifacts";
import { pg } from "../db";

const call = async (method: string, path: string, payload?: unknown, bytes?: string) => {
	const url = new URL(`http://localhost/artifacts/api${path}`);
	const req = new Request(url, { method, body: bytes });
	const response = await artifacts.handle({ path: url.pathname, method, url, req, body: async () => payload ?? {} });
	expect(response?.status).toBe(200);
	return (response as Response).json();
};

test("pypi bulk project file queries inspect published artifacts by repository and project", async () => {
	const { artifactsRepositoryRid: rid } = await call("PUT", "/repositories", { name: `pypi-${crypto.randomUUID()}`, parentCompassRid: "ri.compass.main.folder.home" });
	const name = `tiny${crypto.randomUUID().replaceAll("-", "").slice(0, 8)}`;
	const file = `${name}-1.2.3-py3-none-any.whl`;
	const token = (await call("GET", `/repositories/${rid}/pypi/token`)).token;
	const path = `/artifacts/api/repositories/${rid}/contents/release/pypi/${file}`;
	const url = new URL(path, "http://localhost");
	const response = await artifacts.handle({ path: url.pathname, url, method: "PUT", req: new Request(url, { method: "PUT", body: "wheel", headers: { "x-artifacts-token": token } }), body: async () => ({}) });
	expect(response?.status).toBe(200);
	for (const endpoint of ["/repositories/release/pypi/info/bulk-project-files", "/repositories/release/pypi/info/bulk-project-files-v2"]) {
		const result = await call("POST", endpoint, { projectName: name, repositories: [rid] });
		expect(result.response[rid]).toEqual([{ fileName: file, version: "1.2.3", size: 5 }]);
		const absent = await call("POST", endpoint, { projectName: "not-that-project", repositories: [rid] });
		expect(absent.response[rid]).toEqual([]);
	}
	expect(Number((await pg`select size_bytes from artifacts_objects where repository_rid = ${rid} and path = ${file}`)[0].size_bytes)).toBe(5);
});
