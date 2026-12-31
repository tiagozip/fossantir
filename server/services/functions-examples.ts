import { isDeepStrictEqual } from "node:util";
import { kvGet, kvSet } from "../db";
import { duckdb } from "../query/connections";
import { json, type Service } from "../router";
import { call, compileExpression, functionCatalog, lit } from "../lib/pbx-expressions";

const version = {major:1};
const identifier = (name: string) => ({type:"expression",expression:{expressionId:name,version}});
const sampleArgs: Record<string, unknown[]> = {upper:["fossantir"],lower:["FOSSANTIR"],abs:[-7],length:["foundry"]};
const templates = () => functionCatalog().filter((entry) => Object.hasOwn(sampleArgs,entry.name)).map((entry) => ({identifier:identifier(entry.name),examples:[{id:`${entry.name}-basic`,description:`Evaluate ${entry.name} with representative input`,category:"BASE",ansiMode:"NON_ANSI",arguments:{arguments:Object.fromEntries(entry.args.map((arg,index)=>[arg.name,lit(sampleArgs[entry.name][index] ?? sampleArgs[entry.name].at(-1))]))},data:{type:"noData",noData:{output:undefined as unknown}}}]}));
const examples = async () => {
	const stored = await kvGet<ReturnType<typeof templates>>("functions-examples","catalog");
	if (stored) return stored;
	const generated = templates();
	for (const entry of generated) {
		const example = entry.examples[0];
		const compiled = compileExpression(call(entry.identifier.expression.expressionId,example.arguments.arguments));
		const result = await duckdb(`select ${compiled.sql} as value`);
		example.data.noData.output = {type:compiled.type,[compiled.type]:{value:result.rows[0]?.[0]}};
	}
	await kvSet("functions-examples","catalog",generated);
	return generated;
};

export const functionsExamplesRoute: Service["handle"] = async ({path,method,body}) => {
	const rest = path.slice("/ai-fde/api/examples".length);
	if (method === "GET" && rest === "/all") return json({examples:await examples()});
	if (method === "POST" && rest === "/get") {
		const request = await body();
		const wanted = request.identifiers ?? [];
		return json((await examples()).filter((example) => wanted.some((value: unknown) => isDeepStrictEqual(value,example.identifier))).map((example) => ({type:"success",success:example})));
	}
	if (method === "POST" && rest === "/run") {
		const request = await body();
		const name = request.identifier?.expression?.expressionId ?? request.expressionId;
		const args = request.arguments ?? {};
		const expression = call(name,Object.fromEntries(Object.entries(args).map(([arg,value])=>[arg,typeof value === "object" && value && "type" in (value as object) ? value : lit(value)])));
		try {
			const compiled = compileExpression(expression,{});
			const result = await duckdb(`select ${compiled.sql} as value`);
			return json({type:"success",success:{value:result.rows[0]?.[0] ?? null,outputType:compiled.type}});
		} catch (error) {
			return json({type:"error",error:{type:"unknown",unknown:{message:error instanceof Error ? error.message : String(error)}}});
		}
	}
	return undefined;
};
const svc: Service = {name:"functions-examples",prefix:"/ai-fde/api/examples",handle:functionsExamplesRoute};
export default svc;
export const eddieExamples: Service = {...svc,name:"eddie-functions-examples",prefix:"/eddie/api/examples",handle:async (ctx) => svc.handle({...ctx,path:ctx.path.replace(/^\/eddie\/api\/examples/,"/ai-fde/api/examples")})};
