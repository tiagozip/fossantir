import { migrate, pg, transaction } from "../db";
import { assertAccess, authorize, READ, WRITE } from "../lib/access";
import { json, type Service } from "../router";
import { deleteFunctionRecord, functionVersionsOf, registerSourceFunction } from "./function-registry";

type Input = Record<string, unknown>;
type Row = { rid: string; security_rid: string; name: string; function_rid?: string };
const prefix = "/foundry-sql-server/api/stored-procedures";
const bad = () => json({ errorCode: "INVALID_ARGUMENT", errorName: "StoredProcedure:InvalidRequest" }, 400);
const missing = () => json({ errorCode: "NOT_FOUND", errorName: "StoredProcedure:NotFound" }, 404);
const conflict = () => json({ errorCode: "CONFLICT", errorName: "StoredProcedure:VersionAlreadyExists" }, 409);
const obj = (value: unknown): value is Input => value !== null && typeof value === "object" && !Array.isArray(value);
const page = <T>(items: T[], input: Input) => {
	const size = Math.max(1, Math.min(1000, Number(input.pageSize ?? 100) || 100));
	const start = Math.max(0, Number(input.pageToken ?? 0) || 0);
	return { values: items.slice(start, start + size), nextPageToken: start + size < items.length ? String(start + size) : null };
};
const readable = async <T extends { security_rid: string }>(rows: T[]) => {
	const allowed = await Promise.all(rows.map((row) => authorize(row.security_rid, READ)));
	return rows.filter((_, index) => allowed[index].allowed);
};
const select = async (rid: string) => (await pg`select rid, security_rid, name, (select spec->>'functionRid' from stored_procedure_specs where procedure_rid = ${rid} and spec ? 'functionRid' limit 1) as function_rid from stored_procedures where rid = ${rid}`)[0] as Row | undefined;
const metadata = (row: Row) => ({ rid: row.rid, securityRid: row.security_rid, name: row.name, ...(row.function_rid ? { functionRid: row.function_rid } : {}) });
const specs = (rid: string) => pg`select uuid, version, spec from stored_procedure_specs where procedure_rid = ${rid} order by created_at desc, uuid`;
const specView = (row: { uuid: string; version: string; spec: Input }) => ({ ...row.spec, specUuid: row.uuid, version: row.version });
const register = async (rid: string, raw: Input) => {
	if (typeof raw.version !== "string" || !raw.version.trim()) return bad();
	const { functionRid: _functionRid, functionVersion: _functionVersion, functionParams: _functionParams, specUuid: _specUuid, ...input } = raw;
	const uuid = crypto.randomUUID();
	const [row] = await pg`insert into stored_procedure_specs (uuid, procedure_rid, version, spec) values (${uuid}, ${rid}, ${raw.version}, ${input}) on conflict (procedure_rid, version) do nothing returning uuid`;
	return row ? json(specView({ uuid, version: raw.version, spec: input })) : conflict();
};
const sqlOf = (input: Input) => typeof input.query === "string" ? input.query : obj(input.query) && typeof input.query.query === "string" ? input.query.query : undefined;
const publish = async (row: Row, version: string, input: Input) => {
	const query = sqlOf(input);
	if (!query) return bad();
	const published = registerSourceFunction({ functionRid: row.function_rid, displayName: String(input.name ?? row.name), version, sqlQuery: query, source: "export default () => null;" });
	if ("error" in published) return conflict();
	await pg`update stored_procedure_specs set spec = spec || ${{ functionRid: published.functionRid }}::jsonb where procedure_rid = ${row.rid} and version = ${version}`;
	return json({ ...published, storedProcedureRid: row.rid });
};

const svc: Service = {
	name: "furnace-stored-procedures",
	prefix,
	handle: async ({ path, method, body, url }) => {
		const rest = path.slice(prefix.length);
		await migrate();
		if ((rest === "/create" || rest === "/publish-function") && method === "POST") {
			const input = await body();
			if (!obj(input) || typeof input.securityRid !== "string" || typeof input.name !== "string" || !input.name.trim()) return bad();
			const version = typeof input.version === "string" ? input.version : rest === "/publish-function" ? "0.0.1" : undefined;
			if (version !== undefined && !version.trim()) return bad();
			if (rest === "/publish-function" && (!sqlOf(input) || !version || !/^\d+\.\d+\.\d+(?:-.+)?$/.test(version))) return bad();
			await assertAccess(input.securityRid, WRITE);
			return transaction(async () => {
				const rid = `ri.foundry-sql-server.main.stored-procedure.${crypto.randomUUID()}`;
				const row: Row = { rid, security_rid: input.securityRid, name: input.name };
				await pg`insert into stored_procedures (rid, security_rid, name) values (${rid}, ${row.security_rid}, ${row.name})`;
				if (version) {
					const created = await register(rid, { ...input, version });
					if (created.status !== 200) return created;
				}
				return rest === "/publish-function" && version ? publish(row, version, input) : json({ storedProcedure: metadata(row) });
			});
		}
		if (rest === "/list" && method === "POST") {
			const input = await body();
			const rows = await readable(await pg`select rid, security_rid, name from stored_procedures order by created_at, rid` as Row[]);
			return json({ storedProcedures: page(rows.filter((row) => !input?.securityRid || row.security_rid === input.securityRid).map(metadata), obj(input) ? input : {}) });
		}
		if (rest === "/bulk" && method === "POST") {
			const input = await body();
			const ids = Array.isArray(input?.storedProcedureRids) ? input.storedProcedureRids : Array.isArray(input) ? input : [];
			const rows = await readable(await pg`select rid, security_rid, name from stored_procedures where rid in ${pg(ids.length ? ids : [""])} order by created_at` as Row[]);
			return json({ storedProcedures: rows.map(metadata) });
		}
		if (rest === "/specs/bulk" && method === "POST") {
			const input = await body();
			const ids = Array.isArray(input?.specUuids) ? input.specUuids : Array.isArray(input) ? input : [];
			const rows = await readable(await pg`select s.uuid, s.version, s.spec, p.security_rid from stored_procedure_specs s join stored_procedures p on p.rid = s.procedure_rid where s.uuid in ${pg(ids.length ? ids : [""])}` as { uuid: string; version: string; spec: Input; security_rid: string }[]);
			return json({ specs: rows.map(specView) });
		}
		const bySecurity = rest.match(/^\/by-security-rid\/([^/]+)$/);
		if (bySecurity && method === "POST") {
			const securityRid = decodeURIComponent(bySecurity[1]);
			await assertAccess(securityRid, READ);
			const rows = await pg`select rid, security_rid, name from stored_procedures where security_rid = ${securityRid} order by created_at` as Row[];
			return json({ storedProcedures: rows.map(metadata) });
		}
		const match = rest.match(/^\/([^/]+)(?:\/(.*))?$/);
		if (!match) return;
		const [, rid, tail = ""] = match;
		const byUuid = tail.match(/^specs\/([^/]+)$/);
		const byVersion = tail.match(/^specs\/by-version\/([^/]+)$/);
		const isRead = method === "GET" && (!tail || tail === "spec" || byUuid || byVersion);
		const isPage = method === "POST" && tail === "specs/page";
		const isWrite = (method === "DELETE" && !tail) || (method === "POST" && (tail === "specs" || tail === "publish-function-version"));
		if (!isRead && !isPage && !isWrite) return;
		const row = await select(rid);
		if (!row) return missing();
		await assertAccess(row.security_rid, isWrite ? WRITE : READ);
		if (!tail && method === "GET") return json({ storedProcedure: metadata(row) });
		if (!tail && method === "DELETE") {
			await pg`delete from stored_procedures where rid = ${rid}`;
			if (row.function_rid) deleteFunctionRecord(row.function_rid);
			return new Response(null, { status: 204 });
		}
		if (tail === "specs" && method === "POST") {
			const input = await body();
			return obj(input) ? register(rid, input) : bad();
		}
		if (tail === "publish-function-version" && method === "POST") {
			const input = await body();
			if (!obj(input) || typeof input.version !== "string" || !/^\d+\.\d+\.\d+(?:-.+)?$/.test(input.version)) return bad();
			if (row.function_rid) {
				const versions = functionVersionsOf(row.function_rid);
				if (!versions || versions.includes(input.version)) return conflict();
			}
			const [existing] = await pg`select spec from stored_procedure_specs where procedure_rid = ${rid} and version = ${input.version}`;
			if (existing) return publish(row, input.version, existing.spec);
			if (!sqlOf(input)) return bad();
			const created = await register(rid, input);
			if (created.status !== 200) return created;
			return publish(row, input.version, input);
		}
		if (tail === "specs/page" && method === "POST") return json({ specs: page((await specs(rid)).map(specView), (await body()) ?? {}) });
		if (tail === "spec" && method === "GET") {
			const uuid = url.searchParams.get("specUuid");
			const [spec] = await pg`select uuid, version, spec from stored_procedure_specs where procedure_rid = ${rid} and (${uuid}::text is null or uuid = ${uuid}) order by created_at desc, uuid limit 1`;
			return spec ? json(specView(spec)) : missing();
		}
		if (byUuid && method === "GET") {
			const [spec] = await pg`select uuid, version, spec from stored_procedure_specs where procedure_rid = ${rid} and uuid = ${byUuid[1]}`;
			return spec ? json(specView(spec)) : missing();
		}
		if (byVersion && method === "GET") {
			const [spec] = await pg`select uuid, version, spec from stored_procedure_specs where procedure_rid = ${rid} and version = ${decodeURIComponent(byVersion[1])}`;
			return spec ? json(specView(spec)) : missing();
		}
	},
};
export default svc;
