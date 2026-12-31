import { kvGet, kvSet, migrate } from "../db";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { json, type Service } from "../router";
import { functionVersionsOf, getFunctionRecord, getFunctionSpec } from "./function-registry";

type Data = Record<string, unknown>;
type Branch = { rid: string; resourceRids: string[]; state: string };
const object = (value: unknown): value is Data => !!value && typeof value === "object" && !Array.isArray(value);
const branchState = async () => (await kvGet<{ branches: Branch[] }>("branch-service", "state"))?.branches ?? [];
const versionsOn = async (rid: string, branchRid: string) => {
	const overrides = await kvGet<{ versions: string[] }>("function-branches", `${rid}:${branchRid}`);
	return overrides?.versions ?? functionVersionsOf(rid) ?? [];
};

const handle: Service["handle"] = async ({ method, path, body }) => {
	const rest = path.replace(/^\/(?:ai-fde|function-registry)\/api\/branch/, "");
	if (!["/branches", "/batch/rebase", "/batch/range/validate"].includes(rest)) return undefined;
	if (method !== (rest === "/batch/range/validate" ? "PUT" : "POST")) return undefined;
	const input = await body();
	if (!object(input)) return invalidArgument();
	await migrate();
	const branches = await branchState();
	if (rest === "/branches") {
		if (typeof input.functionRid !== "string") return invalidArgument();
		if (!getFunctionRecord(input.functionRid)) return resourceNotFound();
		const found = branches.filter((branch) => branch.state === "OPEN" && branch.resourceRids.includes(input.functionRid as string));
		const offset = Math.max(0, Number(input.pageToken) || 0);
		const limit = Math.min(500, Math.max(1, Number(input.pageSize) || 100));
		return json({ branchRids: found.slice(offset, offset + limit).map((branch) => branch.rid), isPublishedOnMain: !!functionVersionsOf(input.functionRid)?.length, pageToken: offset + limit < found.length ? String(offset + limit) : null });
	}
	if (!Array.isArray(input.requests) || !input.requests.every((item) => object(item) && typeof item.functionRid === "string" && typeof item.branchRid === "string")) return invalidArgument();
	const results = await Promise.all(input.requests.map(async (item) => {
		const rid = String(item.functionRid);
		const branchRid = String(item.branchRid);
		const branch = branches.find((entry) => entry.rid === branchRid && entry.state === "OPEN" && entry.resourceRids.includes(rid));
		const versions = functionVersionsOf(rid);
		if (!branch || !versions) return { functionRid: rid, branchRid, valid: false, error: "function or branch not found" };
		if (rest === "/batch/rebase") {
			const specs = versions.map((version) => getFunctionSpec(rid, version));
			await kvSet("function-branches", `${rid}:${branchRid}`, { versions, specs, rebasedAt: new Date().toISOString() });
			return { functionRid: rid, branchRid, valid: true, versions };
		}
		const range = String(item.versionRange ?? item.range ?? "*");
		const matched = (await versionsOn(rid, branchRid)).filter((version) => Bun.semver.satisfies(version, range));
		return { functionRid: rid, branchRid, valid: matched.length > 0, versions: matched };
	}));
	return json({ results });
};

const service: Service = { name: "function-branches", prefix: "/ai-fde/api/branch", handle };
export const registryFunctionBranches: Service = { name: "registry-function-branches", prefix: "/function-registry/api/branch", handle };

export default service;
