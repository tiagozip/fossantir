import { isDeepStrictEqual } from "node:util";
import { assertAccess, READ } from "../lib/access";
import { json, type Handler, type Service } from "../router";
import { getFunctionRecord, listPublishedFunctions } from "./function-registry";

const recordFor = (entry: Record<string, unknown>) => {
	const id = entry.externalId ?? entry.identifier;
	if (typeof entry.functionRid === "string") return getFunctionRecord(entry.functionRid);
	if (id === undefined) return undefined;
	return [...allFunctions()].find((record) => isDeepStrictEqual(record.externalId,id));
};

const allFunctions = () => listPublishedFunctions().map((item) => getFunctionRecord(item.rid)).filter((item) => item !== undefined);

const differences = (previous: {inputs?: Record<string, unknown>[]; output?: unknown}, candidate: {inputs?: Record<string, unknown>[]; output?: unknown}) => {
	const reasons: Record<string, unknown>[] = [];
	const before = previous.inputs ?? [];
	const after = candidate.inputs ?? [];
	for (const input of before) if (!after.some((item) => item.name === input.name)) reasons.push({type:"droppedInput",droppedInput:{inputName:input.name}});
	for (const input of after) if (input.required && !before.some((item) => item.name === input.name)) reasons.push({type:"addedRequiredInput",addedRequiredInput:{inputName:input.name}});
	for (const input of before) {
		const current = after.find((item) => item.name === input.name);
		if (current && !isDeepStrictEqual(input.dataType,current.dataType)) reasons.push({type:"incompatibleInputTypeChange",incompatibleInputTypeChange:{inputName:input.name,currentInput:input,candidateInput:current}});
	}
	if (!isDeepStrictEqual(previous.output,candidate.output)) reasons.push({type:"incompatibleOutputTypeChange",incompatibleOutputTypeChange:{currentType:previous.output,candidateType:candidate.output}});
	return reasons;
};

const check = (entry: Record<string, unknown>, version?: string) => {
	if (entry.previousSpec && entry.candidateSpec && typeof entry.previousSpec === "object" && typeof entry.candidateSpec === "object") {
		const reasons = differences(entry.previousSpec as {inputs?: Record<string, unknown>[]; output?: unknown}, entry.candidateSpec as {inputs?: Record<string, unknown>[]; output?: unknown});
		return reasons.length ? {type:"incompatibleFunctionChange",incompatibleFunctionChange:{externalId:entry.externalId,reasons}} : undefined;
	}
	const record = recordFor(entry);
	if (!record) return {type:"droppedFunction",droppedFunction:{externalId:entry.externalId ?? entry.identifier ?? entry.functionRid}};
	const current = record.specs.find((spec) => spec.version === (entry.version ?? version)) ?? record.specs[0];
	const candidate = entry.candidateSpec ?? entry.spec;
	if (!current || !candidate || typeof candidate !== "object") return undefined;
	const reasons = differences(current, candidate as typeof current);
	return reasons.length ? {type:"incompatibleFunctionChange",incompatibleFunctionChange:{externalId:record.externalId ?? record.functionRid,reasons}} : undefined;
};

export const functionsBackCompatRoute: Handler = async ({path,method,body}) => {
	const rest = path.replace(/^\/(?:ai-fde|function-registry)\/api/, "");
	if (method !== "POST") return undefined;
	if (rest === "/back-compat/package/check-by-parent") {
		const request = await body();
		if (typeof request.parentCompassRid !== "string" || !request.parentCompassRid) return json({errorCode:"INVALID_ARGUMENT",errorName:"Default:InvalidArgument"},400);
		await assertAccess(request.parentCompassRid,READ);
		const stored = allFunctions().filter((record) => record.parentCompassRid === request.parentCompassRid);
		const candidates = Array.isArray(request.candidateFunctions) ? request.candidateFunctions : [];
		const failedReasons = stored.flatMap((record) => {
			const candidate = candidates.find((item: Record<string,unknown>) => item.functionRid === record.functionRid || (record.externalId !== undefined && isDeepStrictEqual(item.externalId,record.externalId)));
			return candidate ? [check({...candidate,functionRid:record.functionRid},request.functionsVersion)].filter((item) => item !== undefined) : [{type:"droppedFunction",droppedFunction:{externalId:record.externalId ?? record.functionRid}}];
		});
		return json({failedReasons});
	}
	if (rest === "/back-compat/batch/check") {
		const request = await body();
		const entries = request.entries ?? request.requests ?? [];
		return json({results:entries.map((entry: Record<string,unknown>) => {
			const failedReasons = [check(entry)].filter((item) => item !== undefined);
			return {functionRid:entry.functionRid,compatible:failedReasons.length === 0,failedReasons};
		})});
	}
	return undefined;
};

export default {name:"functions-back-compat",prefix:"/function-registry/api/back-compat",handle:functionsBackCompatRoute} satisfies Service;
export const aiFdeBackCompat = {name:"ai-fde-functions-back-compat",prefix:"/ai-fde/api/back-compat",handle:functionsBackCompatRoute} satisfies Service;
