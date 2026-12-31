import { assertAccess, WRITE } from "../lib/access";
import { invalidArgument } from "../lib/conjure";
import { json, type Service } from "../router";
import { applyLogicUpgrade, logicUpgradeSnapshot } from "./eddie";
import { getFunctionSpec } from "./function-registry";
import { languageModelV4 } from "./language-model-service";

const prefix = "/flow/api/upgrade/logic";
type Model = { type: string; lmsModel?: { languageModelRid: string } };
type ModelSwap = { sourceModel: Model; targetModel: Model };
type FunctionSwap = { sourceFunctionRid: string; targetFunctionRid: string; targetFunctionVersion: string };
type Replacement = { type: "model"; model: ModelSwap } | { type: "registryFunction"; registryFunction: FunctionSwap };
const modelRid = (model?: Model) => model?.type === "lmsModel" ? model.lmsModel?.languageModelRid : undefined;
const failure = (type: "error" | "failure", reason: string) => ({ type, [type]: { reasons: [reason] } });
const success = (value: object) => ({ type: "success", success: value });

const visit = (value: unknown, fn: (node: Record<string, unknown>) => void) => {
	if (Array.isArray(value)) {
		for (const child of value) visit(child, fn);
		return;
	}
	if (!value || typeof value !== "object") return;
	const node = value as Record<string, unknown>;
	fn(node);
	for (const child of Object.values(node)) visit(child, fn);
};

const modelPair = (swap: ModelSwap | undefined) => {
	const source = modelRid(swap?.sourceModel);
	const target = modelRid(swap?.targetModel);
	if (!source || !target) return null;
	const from = languageModelV4(source);
	const to = languageModelV4(target);
	if (!from || !to) return null;
	const supported = new Set(to.resolvedDetails.modelSpecs.map(({ inputType }) => inputType));
	const unsupported = from.resolvedDetails.modelSpecs.map(({ inputType }) => inputType).filter((type) => !supported.has(type));
	return { source, target, unsupported };
};

const validate = (content: unknown, request: ModelSwap) => {
	const pair = modelPair(request);
	if (!pair) return failure("error", "UnknownLanguageModel");
	const logic = (content as { logic?: { functions?: { definition?: { id?: string } }[] } }).logic;
	const functionDiagnostics = Object.fromEntries((logic?.functions ?? []).flatMap((fn, index) => {
		const usageSiteDiagnostics: unknown[] = [];
		visit(fn, (node) => {
			if (node.languageModelRid !== pair.source) return;
			usageSiteDiagnostics.push({ sourceModel: request.sourceModel, targetModel: request.targetModel, diagnostic: { type: "remappingDiagnostics", remappingDiagnostics: { diagnostics: pair.unsupported.map((inputType) => ({ type: "runtimeError", runtimeError: { change: { type: "unsupportedInputType", unsupportedInputType: { inputType } } } })) } } });
		});
		return usageSiteDiagnostics.length ? [[fn.definition?.id ?? String(index), { usageSiteDiagnostics }]] : [];
	}));
	return success({ result: { functionDiagnostics } });
};

const replace = async (rid: string, snapshot: NonNullable<ReturnType<typeof logicUpgradeSnapshot>>, replacements: Replacement[]) => {
	if (!Array.isArray(replacements)) return failure("failure", "InvalidReplacements");
	let count = 0;
	for (const replacement of replacements) {
		if (replacement?.type === "model") {
			const pair = modelPair(replacement.model);
			if (!pair || pair.unsupported.length) return failure("failure", "IncompatibleLanguageModel");
			visit(snapshot.content, (node) => {
				if (node.languageModelRid !== pair.source) return;
				node.languageModelRid = pair.target;
				count++;
			});
			continue;
		}
		if (replacement?.type === "registryFunction") {
			const item = replacement.registryFunction;
			if (!item?.sourceFunctionRid || !getFunctionSpec(item.targetFunctionRid, item.targetFunctionVersion)) return failure("failure", "UnknownRegistryFunction");
			visit(snapshot.content, (node) => {
				if (node.functionRid !== item.sourceFunctionRid) return;
				node.functionRid = item.targetFunctionRid;
				if ("version" in node) node.version = item.targetFunctionVersion;
				if ("functionVersion" in node) node.functionVersion = item.targetFunctionVersion;
				count++;
			});
			continue;
		}
		return failure("failure", "UnknownReplacementType");
	}
	if (!count) return failure("failure", "NoMatchingResources");
	const versionId = await applyLogicUpgrade(rid, snapshot.sandboxId, snapshot.versionId, snapshot.content);
	return versionId ? success({ versionId, replacedReferences: count }) : failure("failure", "ConcurrentEdit");
};

const svc: Service = {
	name: "upgrade-entities",
	prefix,
	handle: async ({ path, method, body }) => {
		const operation = path.slice(prefix.length);
		if (method !== "POST" || !["/batchValidateModelSwap", "/replaceResources"].includes(operation)) return undefined;
		const request = await body();
		if (!request?.requests || typeof request.requests !== "object" || Array.isArray(request.requests)) return invalidArgument();
		const isValidation = operation === "/batchValidateModelSwap";
		const responses = new Map<string, unknown>();
		for (const [rid, item] of Object.entries(request.requests)) {
			await assertAccess(rid, isValidation ? undefined : WRITE);
			const snapshot = logicUpgradeSnapshot(rid, request.branchRid);
			const result = !snapshot ? failure(isValidation ? "error" : "failure", "LogicSandboxNotFound") : isValidation ? validate(snapshot.content, item as ModelSwap) : await replace(rid, snapshot, (item as { replacements?: Replacement[] } | null)?.replacements ?? []);
			responses.set(rid, result);
		}
		return json({ responses: Object.fromEntries(responses) });
	},
};
export default svc;
