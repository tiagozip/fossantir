import { isDeepStrictEqual } from "node:util";
import { migrate, pg, transaction } from "../db";
import { authorize } from "../lib/access";
import { conflict, invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { type Handler, json, type Service } from "../router";
import { getFunctionSpec } from "./function-registry";

type Data = Record<string, unknown>;
type Contract = { rid: string; api_name: string; owner_id: string; metadata: Data };
const object = (value: unknown): value is Data => !!value && typeof value === "object" && !Array.isArray(value);
const versionPattern = /^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/i;
const apiNamePattern = /^[a-zA-Z][a-zA-Z0-9_.-]{0,99}$/;
const find = async (rid: string): Promise<Contract | undefined> => (await pg`select * from function_contracts where rid = ${rid}`)[0] as Contract | undefined;
const spec = async (rid: string, version: string) => (await pg`select spec from function_contract_specs where contract_rid = ${rid} and version = ${version}`)[0]?.spec;
const canWrite = (c: Contract) => currentUser().isAdmin || c.owner_id === currentUser().id;
const metadata = (c: Contract) => ({ ...c.metadata, rid: c.rid, apiName: c.api_name });
const patch = async (rid: string, change: Data) => {
	const { rid: _rid, apiName: _apiName, serviceProvided: _provided, ...mutable } = change;
	const [updated] = await pg`update function_contracts set metadata = metadata || ${mutable}::jsonb where rid = ${rid} returning *`;
	return metadata(updated as Contract);
};
const handle: Handler = async ({ path, method, body }) => {
	const raw = path.replace(/^\/(?:ai-fde|function-registry)\/api\/contracts\/?/, "");
	const parts = raw ? raw.split("/").map(decodeURIComponent) : [];
	const [rid, section, tail] = parts;
	await migrate();
	if (method === "GET" && raw === "service-provided") {
		const rows = await pg`select * from function_contracts where metadata @> '{"serviceProvided":true}' order by api_name`;
		return json({ contracts: (rows as Contract[]).map(metadata) });
	}
	if (method === "GET" && section === "metadata" && tail === "by-api-name" && parts.length === 3) {
		const [row] = await pg`select * from function_contracts where api_name = ${rid}`;
		if (!row || !(await authorize(row.rid)).allowed) return json({});
		return json({ metadata: metadata(row as Contract) });
	}
	if (method === "GET" && section === "contract" && tail && parts.length === 3) {
		const c = await find(rid);
		const s = c && await spec(rid, tail);
		return c && s ? json({ metadata: metadata(c), spec: s }) : resourceNotFound();
	}
	if (method !== "POST" && method !== "PUT") return undefined;
	const input = await body();
	if (!object(input)) return invalidArgument();
	if (method === "POST" && !parts.length) {
		const details = object(input.metadata) ? input.metadata : input;
		if (typeof details.apiName !== "string" || !apiNamePattern.test(details.apiName)) return invalidArgument();
		if (details.serviceProvided === true && !currentUser().isAdmin) return permissionDenied();
		const id = `ri.function-registry.main.contract.${crypto.randomUUID()}`;
		const [created] = await pg`insert into function_contracts values (${id}, ${details.apiName}, ${currentUser().id}, ${details}) on conflict (api_name) do nothing returning *`;
		return created ? json({ contractRid: id, metadata: metadata(created as Contract) }) : conflict();
	}
	if (method === "POST" && raw === "batch/metadata") {
		if (!Array.isArray(input.contractRids) || input.contractRids.some((id) => typeof id !== "string")) return invalidArgument();
		const rows = await pg`select * from function_contracts where rid = any(${input.contractRids as string[]}::text[])`;
		return json({ metadata: Object.fromEntries((rows as Contract[]).map((c) => [c.rid, metadata(c)])) });
	}
	if (method === "PUT" && raw === "batch/metadata/update") {
		if (!object(input.updates)) return invalidArgument();
		const updates = Object.entries(input.updates);
		if (!updates.every((entry): entry is [string, Data] => object(entry[1]))) return invalidArgument();
		return transaction(async () => {
			for (const [id] of updates) {
				const c = await find(id);
				if (!c) return resourceNotFound();
				if (!canWrite(c)) return permissionDenied();
			}
			const result = await Promise.all(updates.map(async ([id, change]) => [id, await patch(id, change)]));
			return json({ metadata: Object.fromEntries(result) });
		});
	}
	if (method === "POST" && (raw === "batch/specs" || raw === "batch/validate-implementation")) {
		if (!Array.isArray(input.requests) || !input.requests.every((item) => object(item) && typeof item.contractRid === "string" && typeof item.version === "string")) return invalidArgument();
		const results = await Promise.all(input.requests.map(async (item) => {
			const registered = await spec(item.contractRid, item.version);
			if (raw === "batch/specs") return { contractRid: item.contractRid, version: item.version, spec: registered ?? null };
			const implementation = typeof item.functionRid === "string" && typeof item.functionVersion === "string"
				? getFunctionSpec(item.functionRid, item.functionVersion) : undefined;
			const valid = !!registered && !!implementation && isDeepStrictEqual(registered.inputs, implementation.inputs) && isDeepStrictEqual(registered.output, implementation.output);
			return { contractRid: item.contractRid, version: item.version, functionRid: item.functionRid, valid };
		}));
		return json({ results });
	}
	const c = rid && await find(rid);
	if (!c) return resourceNotFound();
	if (method === "POST" && section === "versions" && parts.length === 2) {
		const rows = await pg`select version from function_contract_specs where contract_rid = ${rid}`;
		const versions = rows.map(({ version }) => String(version)).sort((a, b) => Bun.semver.order(b, a));
		return json({ versions: typeof input.range === "string" ? versions.filter((v) => Bun.semver.satisfies(v, input.range as string)) : versions });
	}
	if (!canWrite(c)) return permissionDenied();
	if (method === "PUT" && section === "metadata" && tail === "update" && parts.length === 3)
		return json({ metadata: await patch(rid, object(input.metadata) ? input.metadata : input) });
	if (method === "POST" && section === "specs" && parts.length === 2) {
		if (typeof input.version !== "string" || !versionPattern.test(input.version) || !object(input.spec) || !Array.isArray(input.spec.inputs)) return invalidArgument();
		const [created] = await pg`insert into function_contract_specs values (${rid}, ${input.version}, ${input.spec}) on conflict do nothing returning version`;
		return created ? json({ contractRid: rid, version: created.version }) : conflict();
	}
	return undefined;
};
const service: Service = { name: "function-contracts", prefix: "/ai-fde/api/contracts", handle };
export const registryContracts: Service = { name: "registry-contracts", prefix: "/function-registry/api/contracts", handle };
export default service;
