import {expect,test} from "bun:test";
import service, {eddieExamples} from "../services/functions-examples";

const call = async (svc: typeof service, method: string, path: string, payload: unknown = {}) => {
	const url = new URL(`http://localhost${path}`);
	const response = await svc.handle({url,path,method,req:new Request(url,{method}),body:async()=>payload});
	expect(response?.status).toBe(200);
	if (!response) throw new Error(`Unhandled ${path}`);
	return response.json();
};

test("list, retrieve and run actual expression examples",async () => {
	const all = await call(service,"GET","/ai-fde/api/examples/all");
	const upper = all.examples.find((entry: {identifier:{expression:{expressionId:string}}}) => entry.identifier.expression.expressionId === "upper");
	expect(upper.examples[0].data.noData.output.string.value).toBe("FOSSANTIR");
	const selected = await call(eddieExamples,"POST","/eddie/api/examples/get",{identifiers:[upper.identifier]});
	expect(selected).toHaveLength(1);
	expect(selected[0].success.identifier).toEqual(upper.identifier);
	expect(await call(service,"POST","/ai-fde/api/examples/get",{identifiers:[]})).toEqual([]);
	const first = await call(service,"POST","/ai-fde/api/examples/run",{identifier:upper.identifier,arguments:{value:"hello"}});
	const second = await call(service,"POST","/ai-fde/api/examples/run",{identifier:upper.identifier,arguments:{value:"different"}});
	expect(first.success.value).toBe("HELLO");
	expect(second.success.value).toBe("DIFFERENT");
});
