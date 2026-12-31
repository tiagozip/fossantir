import { kvGet, kvSet } from "../db";
import { assertAccess, authorize, READ, WRITE } from "../lib/access";
import { compileSpark } from "../lib/spark-sql-compat";
import { duckdb } from "../query/connections";
import { json, type Handler, type Service } from "../router";

type Target = {targetId:string;outputRid:string;branch:string;sql:string;createdAt:string;isDefault:boolean};
const namespace = "furnace-sql";
const load = async () => await kvGet<Target[]>(namespace,"targets") ?? [];
const invalid = (message: string) => json({errorCode:"INVALID_ARGUMENT",errorName:"Default:InvalidArgument",parameters:{message}},400);
const missing = () => json({errorCode:"NOT_FOUND",errorName:"Default:NotFound"},404);
const quote = (value: string) => `"${value.replaceAll('"','""')}"`;
const sqlOf = (input: Record<string,unknown>) => typeof input.sql === "string" ? input.sql : typeof input.query === "string" ? input.query : undefined;
const parse = async (sql: string) => {
	const compiled = compileSpark(sql);
	if (compiled.kind !== "query") throw new Error("Expected a SELECT query");
	const result = await duckdb("select json_serialize_sql(?) as ast",[compiled.sql]);
	const ast = JSON.parse(String(result.rows[0][0]));
	if (ast.error) throw new Error(ast.error_message ?? "Invalid SQL");
	return {sql:compiled.sql,ast};
};

export const furnaceSqlRoute: Handler = async ({path,method,body,url}) => {
	const rest = path.replace(/^\/(?:ai-fde|foundry-sql-server)\/api/,"");
	if (method === "POST" && ["/parse","/transpile","/generate"].includes(rest)) {
		const input = await body();
		try {
			const sql = rest === "/generate" && !sqlOf(input)
				? `SELECT ${(input.columns ?? []).length ? input.columns.map((column:string)=>quote(column)).join(", ") : "*"} FROM ${quote(String(input.table ?? ""))}`
				: sqlOf(input);
			if (!sql) return invalid("sql is required");
			const parsed = await parse(sql);
			return json(rest === "/parse" ? parsed : {sql:parsed.sql});
		} catch (error) {return invalid(error instanceof Error ? error.message : String(error));}
	}
	if (method === "POST" && rest === "/publish") {
		const input = await body();
		const sql = sqlOf(input);
		if (!sql || typeof input.outputRid !== "string" || !input.outputRid) return invalid("sql and outputRid are required");
		await assertAccess(input.outputRid,WRITE);
		try {await parse(sql);} catch (error) {return invalid(String(error));}
		const targets = await load();
		const branch = String(input.branch ?? "master");
		const target: Target = {targetId:crypto.randomUUID(),outputRid:input.outputRid,branch,sql,createdAt:new Date().toISOString(),isDefault:!targets.some((item)=>item.outputRid === input.outputRid && item.branch === branch)};
		targets.push(target);
		await kvSet(namespace,"targets",targets);
		const history = await kvGet<Target[]>(namespace,"history") ?? [];
		await kvSet(namespace,"history",[target,...history]);
		return json(target);
	}
	if (method === "GET" && rest === "/database-history") {
		const history = await kvGet<Target[]>(namespace,"history") ?? [];
		const output = url.searchParams.get("output");
		const offset = Number(url.searchParams.get("pageToken") ?? 0);
		const limit = Number(url.searchParams.get("limit") ?? 50);
		if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 1000) return invalid("invalid pagination");
		const readable = new Map<string,boolean>();
		const matches: Target[] = [];
		for (const item of history) {
			if (output && item.outputRid !== output) continue;
			if (!readable.has(item.outputRid)) readable.set(item.outputRid,(await authorize(item.outputRid,READ)).allowed);
			if (readable.get(item.outputRid)) matches.push(item);
		}
		return json({history:matches.slice(offset,offset+limit),nextPageToken:offset+limit < matches.length ? String(offset+limit) : null});
	}
	if (method === "GET" && rest === "/batch/is-furnace-output") {
		const targets = await load();
		const branch = url.searchParams.get("branch") ?? "master";
		const resources = url.searchParams.getAll("resources").flatMap((item)=>item.split(","));
		const entries = await Promise.all(resources.map(async (resource)=>[resource,(await authorize(resource,READ)).allowed && targets.some((item)=>item.outputRid === resource && item.branch === branch)] as const));
		return json(Object.fromEntries(entries));
	}
	const output = rest.match(/^\/([^/]+)\/([^/]+)\/is-furnace-output$/);
	if (method === "GET" && output) {
		const outputRid = decodeURIComponent(output[1]);
		if (!(await authorize(outputRid,READ)).allowed) return json(false);
		return json((await load()).some((item)=>item.outputRid === outputRid && item.branch === decodeURIComponent(output[2])));
	}
	if (method === "PUT" && rest === "/targets/default") {
		const input = await body();
		const targets = await load();
		const match = targets.find((item)=>item.targetId === input.targetId && item.outputRid === input.outputRid && item.branch === (input.branch ?? "master"));
		if (!match) return missing();
		await assertAccess(match.outputRid,WRITE);
		await kvSet(namespace,"targets",targets.map((item)=>item.outputRid === match.outputRid && item.branch === match.branch ? {...item,isDefault:item.targetId === match.targetId} : item));
		return json({});
	}
	const build = rest.match(/^\/targets\/([^/]+)\/([^/]+)\/build-payload$/);
	if (method === "GET" && build) {
		const outputRid = decodeURIComponent(build[1]);
		const target = (await load()).find((item)=>item.outputRid === outputRid && item.targetId === decodeURIComponent(build[2]));
		if (!target) return missing();
		await assertAccess(outputRid,READ);
		return json({outputRid:target.outputRid,branch:target.branch,targetId:target.targetId,query:target.sql});
	}
	const targetPath = rest.match(/^\/targets\/([^/]+)\/([^/]+)(?:\/([^/]+))?$/);
	if (targetPath && (method === "GET" || method === "DELETE")) {
		const targets = await load();
		const [outputRid,branch,targetId] = targetPath.slice(1).map((part)=>part && decodeURIComponent(part));
		await assertAccess(outputRid,method === "DELETE" ? WRITE : READ);
		const matches = targets.filter((item)=>item.outputRid === outputRid && item.branch === branch);
		if (method === "GET" && !targetId) return json({targets:matches});
		if (method !== "DELETE" || !targetId) return undefined;
		if (!matches.some((item)=>item.targetId === targetId)) return missing();
		await kvSet(namespace,"targets",targets.filter((item)=>!(item.targetId === targetId && item.outputRid === outputRid && item.branch === branch)));
		return json({});
	}
	return undefined;
};

export default {name:"furnace-sql",prefix:"/ai-fde/api",handle:furnaceSqlRoute} satisfies Service;
export const foundryFurnaceSql: Service = {name:"foundry-furnace-sql",prefix:"/foundry-sql-server/api",handle:furnaceSqlRoute};
