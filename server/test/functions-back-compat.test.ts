import { expect, test } from "bun:test";
import registry from "../services/function-registry";
import backCompat, { aiFdeBackCompat } from "../services/functions-back-compat";

const call = async (service: typeof registry, path: string, payload: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await service.handle({url,path,method:"POST",req:new Request(url,{method:"POST"}),body:async()=>payload});
	expect(response?.status).toBe(200);
	if (!response) throw new Error(`Unhandled ${path}`);
	return response.json();
};

test("compare function signatures and check a package against its published registry", async () => {
	const parentCompassRid = `parent-${crypto.randomUUID()}`;
	const externalId = {type:"logic",logic:{logicRid:crypto.randomUUID(),logicFunctionId:"f"}};
	const created = await call(registry,"/function-registry/api/functions",{parentCompassRid,externalId,displayName:"compat"});
	const previousSpec = {version:"1.0.0",locator:{type:"test"},inputs:[{name:"a",required:true,dataType:{type:"string"}}],output:{type:"string"}};
	await call(registry,`/function-registry/api/functions/${created.functionRid}/specs`,previousSpec);
	const dropped = await call(backCompat,"/function-registry/api/back-compat/package/check-by-parent",{parentCompassRid,candidateFunctions:[]});
	expect(dropped.failedReasons[0].type).toBe("droppedFunction");
	const candidateSpec = {...previousSpec,inputs:[...previousSpec.inputs,{name:"b",required:true,dataType:{type:"string"}}]};
	const changed = await call(aiFdeBackCompat,"/ai-fde/api/back-compat/package/check-by-parent",{parentCompassRid,candidateFunctions:[{functionRid:created.functionRid,candidateSpec}]});
	expect(changed.failedReasons[0].incompatibleFunctionChange.reasons[0].type).toBe("addedRequiredInput");
	const unchanged = await call(backCompat,"/function-registry/api/back-compat/package/check-by-parent",{parentCompassRid,candidateFunctions:[{functionRid:created.functionRid,candidateSpec:previousSpec}]});
	expect(unchanged.failedReasons).toEqual([]);
	const batch = await call(aiFdeBackCompat,"/ai-fde/api/back-compat/batch/check",{entries:[{functionRid:created.functionRid,candidateSpec},{functionRid:created.functionRid,candidateSpec:previousSpec}]});
	expect(batch.results[0].compatible).toBe(false);
	expect(batch.results[0].failedReasons[0].type).toBe("incompatibleFunctionChange");
	expect(batch.results[1].compatible).toBe(true);
	expect(batch.results[1].failedReasons).toEqual([]);
	const cleanBatch = await call(aiFdeBackCompat,"/ai-fde/api/back-compat/batch/check",{entries:[{previousSpec,candidateSpec:previousSpec}]});
	expect(cleanBatch.results[0].compatible).toBe(true);
	expect(cleanBatch.results[0].failedReasons).toEqual([]);
});
