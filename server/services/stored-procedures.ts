import { migrate, pg, transaction } from "../db";
import { assertAccess, WRITE } from "../lib/access";
import { type Ctx, json, type Service } from "../router";
import furnace from "./furnace-stored-procedures";
import { registerSourceFunction } from "./function-registry";

type Input = Record<string, unknown>;
const prefix = "/ai-fde/api/storedProcedures";
const object = (value: unknown): value is Input =>
	value !== null && typeof value === "object" && !Array.isArray(value);
const error = (status: number, errorCode: string, errorName: string) =>
	json({ errorCode, errorName, errorInstanceId: crypto.randomUUID(), parameters: {} }, status);
const invalid = () => error(400, "INVALID_ARGUMENT", "Default:InvalidArgument");
const conflict = () => error(409, "CONFLICT", "Default:Conflict");
const missing = () => error(404, "NOT_FOUND", "ObjectSet:StoredProcedureNotFound");
const missingSpec = () => error(404, "NOT_FOUND", "ObjectSet:StoredProcedureSpecNotFound");
const queryOf = (value: Input) =>
	typeof value.query === "string" ? value.query : object(value.query) && typeof value.query.query === "string" ? value.query.query : undefined;
const cleanSpec = (input: Input) => {
	const { functionRid: _, functionVersion: __, specUuid: ___, ...spec } = input;
	return spec;
};
const delegate = (ctx: Ctx, path: string, input?: unknown) =>
	furnace.handle({ ...ctx, path: `${furnace.prefix}${path}`, ...(input === undefined ? {} : { body: async () => input }) });
const atomic = async (run: () => Promise<Response>) => {
	try {
		return await transaction(async () => {
			const response = await run();
			if (!response.ok) throw response;
			return response;
		});
	} catch (cause) {
		if (cause instanceof Response) return cause;
		throw cause;
	}
};

const publish = async (rid: string, uuid: string, params: Input, update: boolean) => {
	const [procedure] = await pg`select * from stored_procedures where rid = ${rid} for update`;
	if (!procedure) return missing();
	await assertAccess(procedure.security_rid, WRITE);
	const [row] = await pg`select spec from stored_procedure_specs where procedure_rid = ${rid} and uuid = ${uuid}`;
	if (!row) return missingSpec();
	const [previous] = await pg`select spec->>'functionRid' as rid from stored_procedure_specs where procedure_rid = ${rid} and spec ? 'functionRid' order by created_at desc, uuid limit 1`;
	if (update ? !previous : previous) return conflict();
	const query = queryOf(row.spec);
	if (!query || (params.functionVersion !== undefined && (typeof params.functionVersion !== "string" || !/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(params.functionVersion)))) return invalid();
	const result = registerSourceFunction({
		functionRid: update ? previous.rid : undefined,
		displayName: typeof params.displayName === "string" ? params.displayName : procedure.name,
		apiName: typeof params.apiName === "string" ? params.apiName : undefined,
		version: typeof params.functionVersion === "string" ? params.functionVersion : undefined,
		sqlQuery: query,
		source: "",
	});
	if ("error" in result) return conflict();
	await pg`update stored_procedure_specs set spec = spec || ${{ ...result, functionParams: params }}::jsonb where uuid = ${uuid}`;
	return json({ ...result, storedProcedureRid: rid, specUuid: uuid });
};

const combined = async (ctx: Ctx, input: Input, rid?: string) => {
	if (!object(input.storedProcedureParams) || !object(input.functionParams)) return invalid();
	const spec = cleanSpec(input.storedProcedureParams);
	const params = input.functionParams;
	if (!queryOf(spec) || typeof spec.version !== "string" || !spec.version.trim()) return invalid();
	return atomic(async () => {
		if (rid) {
			const created = await delegate(ctx, `/${rid}/specs`, spec);
			if (!created) return missing();
			if (!created.ok) return created;
			const registered = await created.json();
			return publish(rid, registered.specUuid, params, true);
		}
		const created = await delegate(ctx, "/create", { ...spec, name: params.displayName ?? params.apiName ?? spec.securityRid });
		if (!created) return missing();
		if (!created.ok) return created;
		const result = await created.json();
		const procedureRid = result.storedProcedure.rid;
		const [registered] = await pg`select uuid from stored_procedure_specs where procedure_rid = ${procedureRid} and version = ${spec.version}`;
		return publish(procedureRid, registered.uuid, params, false);
	});
};

const handle: Service["handle"] = async (ctx) => {
	const rest = ctx.path.slice(prefix.length);
	await migrate();
	const raw = ctx.method === "POST" ? await ctx.body() : {};
	if (!object(raw) && !Array.isArray(raw)) return invalid();
	const input = object(raw) ? raw : {};
	if (ctx.method === "POST") {
		if (!rest) return delegate(ctx, "/create", { ...cleanSpec(input), name: input.name ?? input.securityRid });
		if (rest === "/withFunction") return combined(ctx, input);
		if (rest === "/bulk/specs") return delegate(ctx, "/specs/bulk", raw);
	}
	const match = /^\/([^/]+)(?:\/(.*))?$/.exec(rest);
	if (!match) return;
	const rid = decodeURIComponent(match[1]);
	const tail = match[2] ?? "";
	if (!tail && ctx.method === "POST") return delegate(ctx, `/by-security-rid/${encodeURIComponent(rid)}`, input);
	if (!tail && (ctx.method === "GET" || ctx.method === "DELETE")) return delegate(ctx, `/${rid}`);
	if (tail === "specs/withFunction" && ctx.method === "POST") return combined(ctx, input, rid);
	if (tail === "specs" && ctx.method === "POST") return delegate(ctx, `/${rid}/specs`, cleanSpec(input));
	if (tail === "specs/page" && ctx.method === "POST") return delegate(ctx, `/${rid}/specs/page`, input);
	const spec = /^specs\/([^/]+)(?:\/functions\/(publish|update))?$/.exec(tail);
	if (!spec) return;
	if (!spec[2] && ctx.method === "GET") return delegate(ctx, `/${rid}/specs/${spec[1]}`);
	if (spec[2] && ctx.method === "POST") return atomic(() => publish(rid, decodeURIComponent(spec[1]), input, spec[2] === "update"));
};

export default { name: "stored-procedures", prefix, handle } satisfies Service;
export const bulkStoredProcedures: Service = {
	name: "stored-procedures-bulk",
	prefix: "/ai-fde/api/bulk/storedProcedures",
	handle: (ctx) => ctx.path === "/ai-fde/api/bulk/storedProcedures" && ctx.method === "POST" ? delegate(ctx, "/bulk") : undefined,
};
