import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

beforeAll(async () => { await loadServices(); });

const call = async (method: string, path: string, input?: unknown, status = 200) => {
	const url = new URL(`http://localhost/models/api${path}`);
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: input === undefined ? undefined : JSON.stringify(input) });
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	expect(response.status).toBe(status);
	return status === 204 ? undefined : response.json();
};

test("external search and configuration health use registered model versions", async () => {
	const name = `External ${crypto.randomUUID()}`;
	const model = await call("POST", "/model", { name });
	try {
		const config = { type: "external", external: { modelType: "CUSTOM", externalModelId: "tiny", baseUrl: "https://provider.invalid/v1", credentialEgressConfig: { egressPolicy: "policy-a", credentials: "private-credential" } } };
		const version = await call("POST", `/model/${model.rid}/versionFromReference`, { source: config });
		const local = await call("POST", `/model/${model.rid}/versions`, {});
		const byExternalId = await call("POST", "/external/search", { query: "tiny", modelType: "CUSTOM" });
		expect(byExternalId.models).toContainEqual({ modelRid: model.rid, modelVersionRid: version.rid, name, modelType: "CUSTOM", externalModelId: "tiny" });
		expect(byExternalId.models.some((entry: { modelVersionRid: string }) => entry.modelVersionRid === local.rid)).toBe(false);
		const matches = await call("POST", "/external/search", { query: name, modelType: "CUSTOM", egressPolicyId: "policy-a" });
		expect(matches.models).toEqual([{ modelRid: model.rid, modelVersionRid: version.rid, name, modelType: "CUSTOM", externalModelId: "tiny" }]);
		expect((await call("POST", "/external/search", { query: name, egressPolicyId: "policy-b" })).models).toEqual([]);
		expect((await call("POST", "/external/search", { query: `  ${name.toUpperCase()}  `, modelType: "CUSTOM" })).models).toEqual(matches.models);
		expect((await call("POST", "/external/search", { query: name, modelType: "OTHER" })).models).toEqual([]);
		expect((await call("POST", "/external/search", { query: name, baseUrl: "https://provider.invalid/v1" })).models).toEqual(matches.models);
		expect((await call("POST", "/external/search", { query: name, baseUrl: "https://other.invalid" })).models).toEqual([]);
		expect(await call("GET", `/external/health/${model.rid}/${version.rid}`)).toEqual({ status: "UNKNOWN" });
		expect(await call("GET", `/external/health/${model.rid}/${local.rid}`)).toEqual({ status: "UNCONFIGURED" });
		await call("GET", `/external/health/${model.rid}/missing`, undefined, 404);
		const other = await call("POST", "/model", { name: `Other ${name}` });
		try {
			expect(await call("GET", `/external/health/${other.rid}/${version.rid}`, undefined, 404)).toMatchObject({ errorCode: "NOT_FOUND" });
		} finally {
			await call("DELETE", `/model/${other.rid}`, undefined, 204);
		}
	} finally {
		await call("DELETE", `/model/${model.rid}`, undefined, 204);
	}
	expect((await call("POST", "/external/search", { query: name })).models).toEqual([]);
});
