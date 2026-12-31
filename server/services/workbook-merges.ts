import { createHash } from "node:crypto";
import { kvGet, kvSet } from "../db";
import { assertAccess, WRITE } from "../lib/access";
import { json, type Ctx, type Service } from "../router";
import { listWorkbookMerges } from "../lib/workbook-merge-list";
import { saveWorkbook, workbooks } from "./vector";

const namespace = "vector:merges";
type Merge = { mergeRid: string; workbookRid: string; sourceBranch: string; targetBranch: string; status: string; sourceVersion: string; targetVersion: string; resolutions: Record<string, boolean> };
const fingerprint = (branch: any) => createHash("sha256").update(JSON.stringify({ ...branch, logicNodes: [...branch.logicNodes], dataNodes: [...branch.dataNodes], displayNodes: [...branch.displayNodes] })).digest("hex");
const missing = () => json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound" }, { status: 404 });
const invalid = () => json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, { status: 400 });
const conflict = () => json({ errorCode: "CONFLICT", errorName: "Default:Conflict" }, { status: 409 });
const save = (merge: Merge) => kvSet(namespace, `${merge.workbookRid}:${merge.mergeRid}`, merge);
const wrapped = (merge: Merge) => json({ merge });

const mount = (name: string, prefix: string) => ({
	name,
	prefix,
	async handle({ path, method, body, url }: Ctx) {
		const match = path.slice(prefix.length).match(/^\/([^/]+)\/merges(?:\/([^/]+)(?:\/(close|complete|resolveBoardMergeConflict|stale|update))?)?$/);
		if (!match) return undefined;
		const workbookRid = decodeURIComponent(match[1]);
		const workbook = workbooks.get(workbookRid);
		if (!workbook) return missing();
		if (method === "POST") await assertAccess(workbookRid, WRITE);
		if (!match[2] && method === "GET") return json({ merges: await listWorkbookMerges(workbookRid, url.searchParams.getAll("status")) });
		if (!match[2] && method === "POST") {
			const request = await body();
			const sourceBranch = request?.sourceBranch;
			const targetBranch = request?.targetBranch ?? "master";
			const source = workbook.branches.get(sourceBranch);
			const target = workbook.branches.get(targetBranch);
			if (!source || !target || sourceBranch === targetBranch) return invalid();
			const merge: Merge = { mergeRid: crypto.randomUUID(), workbookRid, sourceBranch, targetBranch, status: "OPEN", sourceVersion: fingerprint(source), targetVersion: fingerprint(target), resolutions: {} };
			await save(merge);
			return wrapped(merge);
		}
		if (!match[2]) return undefined;
		const merge = await kvGet<Merge>(namespace, `${workbookRid}:${decodeURIComponent(match[2])}`);
		if (!merge) return missing();
		const source = workbook.branches.get(merge.sourceBranch);
		const target = workbook.branches.get(merge.targetBranch);
		const stale = !source || !target || fingerprint(source) !== merge.sourceVersion || fingerprint(target) !== merge.targetVersion;
		const action = match[3];
		if (!action && method === "GET") return wrapped(merge);
		if (action === "stale" && method === "GET") return json(stale);
		if (method !== "POST") return undefined;
		if (merge.status !== "OPEN") return conflict();
		if (action === "close") {
			merge.status = "CLOSED";
			await save(merge);
			return new Response(null, { status: 204 });
		}
		if (!source || !target) return missing();
		if (action === "update") {
			merge.sourceVersion = fingerprint(source);
			merge.targetVersion = fingerprint(target);
			await save(merge);
			return wrapped(merge);
		}
		if (action === "resolveBoardMergeConflict") {
			const request = await body();
			if (typeof request?.logicNodeId !== "string" || typeof request?.takeFromSource !== "boolean") return invalid();
			const node = (request.takeFromSource ? source : target).logicNodes.get(request.logicNodeId);
			if (!node) return missing();
			merge.resolutions[request.logicNodeId] = request.takeFromSource;
			await save(merge);
			return json({ updatedLogicNode: node });
		}
		if (action === "complete") {
			if (stale) return conflict();
			for (const [id, node] of source.logicNodes) if (merge.resolutions[id] !== false) target.logicNodes.set(id, structuredClone(node));
			for (const [id, node] of source.displayNodes) if (merge.resolutions[id] !== false) target.displayNodes.set(id, structuredClone(node));
			for (const [id, node] of source.dataNodes) if (merge.resolutions[id.replace(/-data$/, "")] !== false) target.dataNodes.set(id, structuredClone(node));
			const request = await body();
			if (request?.shouldDeleteSourceBranch) workbook.branches.delete(merge.sourceBranch);
			merge.status = "COMPLETED";
			await saveWorkbook(workbookRid);
			await save(merge);
			return new Response(null, { status: 204 });
		}
		return undefined;
	},
}) satisfies Service;

export default mount("workbook-merges", "/ai-fde/api/workbooks");
export const vectorMerges = mount("vector-workbook-merges", "/vector/api/workbooks");
