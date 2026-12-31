import { authorize, READ, requireWrite, WRITE } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { conflict, invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { persistentMap } from "../lib/persistent-state";
import { branches, byRid, files, flush, notifyTransactionCommit, now, resources, schemas, transactions } from "../lib/store";
import { type Ctx, json, type Service } from "../router";
import { liveDeployment } from "./foundry-ml-live";

type Ledger = { bufferDatasetRid: string; enabled: boolean };
const prefix = "/foundry-ml-live/api/ledger";
const state = await persistentMap<string, Ledger>("inference-ledger", "ledgers");

export const recordInference = async (liveRid: string, input: unknown, output: unknown) => {
	const ledger = state.map.get(liveRid);
	if (!ledger?.enabled) return;
	const timestamp = now();
	const transactionRid = `ri.foundry.main.transaction.${crypto.randomUUID()}`;
	const content = `${JSON.stringify({ timestamp, liveRid, input: JSON.stringify(input), output: JSON.stringify(output) })}\n`;
	transactions.push({ rid: transactionRid, datasetRid: ledger.bufferDatasetRid, branchId: "master", status: "COMMITTED", type: "APPEND", startedAt: timestamp, closedAt: timestamp });
	files.push({ datasetRid: ledger.bufferDatasetRid, transactionRid, path: `${crypto.randomUUID()}.jsonl`, content, sizeBytes: Buffer.byteLength(content) });
	notifyTransactionCommit(ledger.bufferDatasetRid);
	await flush();
};

const allowedOn = async (rids: unknown[], operation: string) => {
	for (const rid of rids)
		if (typeof rid === "string" && rid && !(await authorize(rid, operation)).allowed) return false;
	return true;
};

export default {
	name: "inference-ledger",
	prefix,
	async handle(ctx: Ctx) {
		const match = ctx.path.slice(prefix.length).match(/^\/liveDeployment\/([^/]+)\/(createAndSet|details|enable|disable|remove)$/);
		if (!match) return undefined;
		const liveRid = decodeURIComponent(match[1]);
		const deployment = liveDeployment(liveRid);
		if (!deployment) return resourceNotFound("Default:NotFound", { liveRid });
		const action = match[2];
		const ledger = state.map.get(liveRid);
		const operation = action === "details" ? READ : WRITE;
		if (!(await allowedOn([deployment.modelRid, deployment.conjure?.parentRid, ledger?.bufferDatasetRid], operation)))
			return permissionDenied("Default:PermissionDenied", { liveRid });
		if (action === "createAndSet" && ctx.method === "POST") {
			if (ledger) return conflict("Default:Conflict", { liveRid });
			const body = (await ctx.body()) ?? {};
			if (typeof body.ledgerName !== "string" || !body.ledgerName.trim() || typeof body.parentFolderRid !== "string" || !Array.isArray(body.securityMarkings) || body.securityMarkings.some((id: unknown) => typeof id !== "string")) return invalidArgument("Default:InvalidArgument");
			const parent = byRid(body.parentFolderRid);
			if (!parent || !["compass-folder", "compass-project"].includes(parent.type)) return resourceNotFound("Default:NotFound", { parentFolderRid: body.parentFolderRid });
			await requireWrite(parent.rid);
			const name = body.ledgerName.trim();
			if (resources.some((r) => r.parent === parent.rid && r.name === name)) return conflict("Default:Conflict", { name });
			const rid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
			const timestamp = now();
			resources.push({ rid, name, type: "dataset", parent: parent.rid, createdAt: timestamp, updatedAt: timestamp, createdBy: currentUser().id, markings: body.securityMarkings });
			branches.push({ id: "master", rid: `ri.foundry.main.branch.${crypto.randomUUID()}`, datasetRid: rid, parentBranchId: null, createdAt: timestamp });
			schemas.push({ datasetRid: rid, branchId: "master", fields: ["timestamp", "liveRid", "input", "output"].map((name) => ({ name, type: "STRING", nullable: false })) });
			const created = { bufferDatasetRid: rid, enabled: true };
			state.map.set(liveRid, created);
			await flush();
			await state.save();
			return json(created);
		}
		if (action === "details" && ctx.method === "GET") return json(ledger ?? null);
		if (!ledger) return resourceNotFound("Default:NotFound", { liveRid });
		if ((action === "enable" || action === "disable") && ctx.method === "PUT") {
			ledger.enabled = action === "enable";
			await state.save();
			return new Response(null, { status: 204 });
		}
		if (action === "remove" && ctx.method === "DELETE") {
			state.map.delete(liveRid);
			await state.save();
			return new Response(null, { status: 204 });
		}
		return undefined;
	},
} satisfies Service;
