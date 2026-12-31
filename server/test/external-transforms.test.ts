import { expect, test } from "bun:test";
import service from "../services/external-transforms";
import { registerSourceFunction } from "../services/function-registry";

const call = async (method: string, suffix: string, input?: unknown) => {
	const path = `/ai-fde/api${suffix}`;
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method, body: input === undefined ? undefined : JSON.stringify(input) });
	const response = await service.handle({ req, url, path, method, body: async () => input });
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	const text = await response.text();
	return { status: response.status, data: text ? JSON.parse(text) : undefined };
};

test("install, grant, discover and remove a registered function transform", async () => {
	const result = registerSourceFunction({ source: "export function run() { return 42; }", displayName: "Transform test" });
	if (!("functionRid" in result)) throw new Error("registration failed");
	const transform = { transformId: result.functionRid, version: { major: 1 } };
	const pipelineRid = `ri.eddie.main.pipeline.${crypto.randomUUID()}`;
	const scope = { type: "pipeline", pipeline: { pipelineRid } };
	const grant = { transform, pipelineRid };
	expect((await call("GET", `/external-transforms/${pipelineRid}/is-udf-enabled`)).data).toBe(false);
	expect((await call("POST", "/external-transforms/install", { transform })).status).toBe(204);
	expect((await call("GET", "/external-transforms/is-udf-enabled")).data).toBe(true);
	expect((await call("PUT", "/external-transforms/is-granted", grant)).data).toBe(false);
	expect((await call("POST", "/external-transforms/grant-to-pipeline", grant)).status).toBe(204);
	expect((await call("PUT", "/external-transforms/is-granted", grant)).data).toBe(true);
	expect((await call("GET", `/external-transforms/${pipelineRid}/is-udf-enabled`)).data).toBe(true);
	expect((await call("GET", `/external-transforms/${pipelineRid}/is-udf-enabled-v2`)).data.enablementStatus).toBe("JAVA_AND_FUNCTION_REGISTRY_ENABLED_WITH_CONTAINERS");
	expect((await call("PUT", "/external-transforms/all", { scope })).data.transforms[0].definition.id).toBe(result.functionRid);
	expect((await call("PUT", "/external-transforms/information", { scope, transforms: [transform] })).data.transforms[0].definition.name).toBe("Transform test");
	expect((await call("PUT", "/external-transforms/versions", { scope, transforms: [result.functionRid] })).data.versions[result.functionRid]).toEqual([{ major: 1, minor: 0, patch: 0 }]);
	expect((await call("PUT", "/external-transforms/external-function-search", { scope, query: "Transform" })).data.transforms).toHaveLength(1);
	expect((await call("PUT", "/external-transforms/external-function-search", { scope, query: "absent phrase" })).data.transforms).toEqual([]);
	expect((await call("PUT", "/external-transforms/installed-functions-for-snapshot", { scope, snapshot: { transforms: [{ transformId: result.functionRid, transformVersion: { major: 1 } }] } })).data.models[0].definition.id).toBe(result.functionRid);
	expect((await call("PUT", "/external-transforms/installed-functions-for-snapshot", { scope, snapshot: { transforms: [] } })).data.models).toEqual([]);
	expect((await call("DELETE", "/external-transforms/delete", { transform })).status).toBe(204);
	expect((await call("PUT", "/external-transforms/is-granted", grant)).data).toBe(false);
	expect((await call("PUT", "/external-transforms/all", { scope })).data.transforms).toEqual([]);
});
