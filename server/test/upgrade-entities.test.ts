import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";
import { languageModelsV4 } from "../services/language-model-service";
import { registerSourceFunction } from "../services/function-registry";

beforeAll(loadServices);

const call = async (path: string, payload?: unknown) => {
	const url = new URL(path, "http://localhost");
	const method = payload ? "POST" : "GET";
	const req = new Request(url, { method, body: payload === undefined ? undefined : JSON.stringify(payload) });
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`No handler for ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

const model = (languageModelRid: string) => ({ type: "lmsModel", lmsModel: { languageModelRid } });

test("replace registry function references only when the target version exists", async () => {
	const source = registerSourceFunction({ displayName: "Upgrade source", source: "export function run() { return 1; }" });
	const target = registerSourceFunction({ displayName: "Upgrade target", source: "export function run() { return 2; }" });
	if (!("functionRid" in source) || !("functionRid" in target)) throw new Error("Function registration failed");
	const created = await call("/eddie/api/logic/create", { name: "Function upgrade fixture" });
	const rid = created.logic.rid;
	const sandbox = `/eddie/api/logic/${rid}/sandboxes/${created.initialSandbox.id}`;
	await call(`${sandbox}/push`, { snapshot: { functions: [{ definition: { id: "example" }, functionRid: source.functionRid, functionVersion: "1.0.0" }] } });
	const replacement = { type: "registryFunction", registryFunction: { sourceFunctionRid: source.functionRid, targetFunctionRid: target.functionRid, targetFunctionVersion: "9.0.0" } };
	const rejected = await call("/flow/api/upgrade/logic/replaceResources", { requests: { [rid]: { replacements: [replacement] } } });
	expect(rejected.responses[rid]).toEqual({ type: "failure", failure: { reasons: ["UnknownRegistryFunction"] } });
	expect((await call(`${sandbox}/latest`)).logic.functions[0].functionRid).toBe(source.functionRid);
	replacement.registryFunction.targetFunctionVersion = "1.0.0";
	const changed = await call("/flow/api/upgrade/logic/replaceResources", { requests: { [rid]: { replacements: [replacement] } } });
	expect(changed.responses[rid]).toMatchObject({ type: "success", success: { replacedReferences: 1 } });
	const latest = await call(`${sandbox}/latest`);
	expect(latest.logic.functions[0]).toMatchObject({ functionRid: target.functionRid, functionVersion: "1.0.0" });
	expect(latest.version.id).toBe(changed.responses[rid].success.versionId);
});

test("validate usages of a model then persist an upgrade in an Eddie sandbox", async () => {
	const models = languageModelsV4();
	const source = models[0];
	const target = models.find((candidate) => candidate.rid !== source.rid && source.resolvedDetails.modelSpecs.every((spec) => candidate.resolvedDetails.modelSpecs.some((other) => other.inputType === spec.inputType)));
	if (!target) throw new Error("Expected compatible models in the local catalog");
	const created = await call("/eddie/api/logic/create", { name: "Model upgrade fixture" });
	const rid = created.logic.rid;
	const sandbox = `/eddie/api/logic/${rid}/sandboxes/${created.initialSandbox.id}`;
	const snapshot = { functions: [{ definition: { id: "summarize" }, model: { modelIdentifier: { languageModelRid: source.rid } } }] };
	await call(`${sandbox}/push`, { snapshot });
	const swap = { sourceModel: model(source.rid), targetModel: model(target.rid) };
	const validation = await call( "/flow/api/upgrade/logic/batchValidateModelSwap", { requests: { [rid]: swap } });
	expect(validation.responses[rid].success.result.functionDiagnostics.summarize.usageSiteDiagnostics).toMatchObject([{ targetModel: swap.targetModel, diagnostic: { remappingDiagnostics: { diagnostics: [] } } }]);
	const changed = await call( "/flow/api/upgrade/logic/replaceResources", { requests: { [rid]: { replacements: [{ type: "model", model: swap }] } } });
	expect(changed.responses[rid]).toMatchObject({ type: "success", success: { replacedReferences: 1 } });
	const latest = await call( `${sandbox}/latest`);
	expect(latest.logic.functions[0].model.modelIdentifier.languageModelRid).toBe(target.rid);
	expect(latest.version.id).toBe(changed.responses[rid].success.versionId);
	const after = await call( "/flow/api/upgrade/logic/batchValidateModelSwap", { requests: { [rid]: swap } });
	expect(after.responses[rid].success.result.functionDiagnostics).toEqual({});
	const unknownTarget = { sourceModel: model(target.rid), targetModel: model("ri.language-model-service..language-model.missing") };
	const rejected = await call( "/flow/api/upgrade/logic/replaceResources", { requests: { [rid]: { replacements: [{ type: "model", model: unknownTarget }] } } });
	expect(rejected.responses[rid]).toEqual({ type: "failure", failure: { reasons: ["IncompatibleLanguageModel"] } });
	const stale = await call("/flow/api/upgrade/logic/replaceResources", { requests: { [rid]: { replacements: [{ type: "model", model: swap }] } } });
	expect(stale.responses[rid]).toEqual({ type: "failure", failure: { reasons: ["NoMatchingResources"] } });
	const unchanged = await call(`${sandbox}/latest`);
	expect(unchanged.version.id).toBe(latest.version.id);
	const reverse = { sourceModel: model(target.rid), targetModel: model(source.rid) };
	const partial = await call("/flow/api/upgrade/logic/replaceResources", {
		requests: { [rid]: { replacements: [{ type: "model", model: reverse }, { type: "model", model: unknownTarget }] } },
	});
	expect(partial.responses[rid].type).toBe("failure");
	const afterFailure = await call(`${sandbox}/latest`);
	expect(afterFailure.version.id).toBe(latest.version.id);
	expect(afterFailure.logic.functions[0].model.modelIdentifier.languageModelRid).toBe(target.rid);
	const missingBranch = await call("/flow/api/upgrade/logic/batchValidateModelSwap", {
		branchRid: "ri.branch..branch.missing", requests: { [rid]: reverse },
	});
	expect(missingBranch.responses[rid]).toEqual({ type: "error", error: { reasons: ["LogicSandboxNotFound"] } });
});
