import { requireWrite } from "../lib/access";
import { branchesOf, byRid, flush, txnsOf } from "../lib/store";
import { json, type Service } from "../router";
import { rewindBranch } from "./foundry-catalog";

const prefix = "/build2/api";
const fail = (type: string, details: Record<string, unknown> = {}) =>
	json({ type: "error", error: { type, [type]: details } });

export default {
	name: "rollback",
	prefix,
	async handle({ method, path, body }) {
		if (method !== "POST" || path !== `${prefix}/rollback/rollback`) return undefined;
		const input = await body();
		const rid = input?.outputRid;
		const branch = input?.branch;
		const request = input?.rollbackRequest;
		if (typeof rid !== "string" || byRid(rid)?.type !== "dataset") return fail("outputTypeMismatch", { outputRid: rid });
		await requireWrite(rid);
		const branchId = branchesOf(rid).find((b) => b.id === branch || b.rid === branch)?.id;
		if (!branchId) return fail("branchNotFound", { branch });
		if (txnsOf(rid).some((t) => t.branchId === branchId && t.status === "OPEN")) return fail("currentLatestTransactionIsOpen");
		if (request?.type === "catalogDatasetRollback") {
			const target = request.catalogDatasetRollback?.newLatestTransaction;
			if (typeof target !== "string" || !rewindBranch(rid, branchId, target)) return fail("newLatestTransactionNotFound", { transactionRid: target });
		} else if (request?.type === "resetOutput") {
			rewindBranch(rid, branchId);
		} else return fail("unknownReason", { requestType: request?.type });
		await flush();
		return json({ type: "success", success: {} });
	},
} satisfies Service;
