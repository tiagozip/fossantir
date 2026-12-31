import { resourceNotFound } from "../lib/conjure";
import { buildRuns } from "../lib/build-runs";
import { pg } from "../db";
import { transactionCode } from "../lib/dataset-code";
import { byRid, type Transaction } from "../lib/store";
import { historyItem, runOfTransaction } from "../lib/transaction-history";
import { type Ctx, json, type Service } from "../router";

const prefix = "/monocle/api/transaction";
const missing = (rid: string) => resourceNotFound("Default:NotFound", { rid });
const findTransaction = async (datasetRid: string, branch: string, rid: unknown) => {
	if (typeof rid !== "string") return undefined;
	const [row] = await pg`select rid, dataset_rid as "datasetRid", branch_id as "branchId", status, type, started_at as "startedAt", closed_at as "closedAt" from transactions where rid = ${rid} and dataset_rid = ${datasetRid} and branch_id = ${branch}`;
	return row as Transaction | undefined;
};
export default {
	name: "transaction-metadata",
	prefix,
	async handle({ path, method, body }: Ctx) {
		if (method !== "POST") return undefined;
		const route = path.slice(prefix.length);
		if (!["/code", "/history-for-build", "/history-for-txn"].includes(route))
			return undefined;
		const input = await body();
		const datasetRid = input?.datasetRid;
		const branch = input?.branch ?? "master";
		if (typeof datasetRid !== "string" || byRid(datasetRid)?.type !== "dataset")
			return missing(String(datasetRid ?? ""));
		if (route === "/history-for-build") {
			const run = buildRuns.find((item) => item.buildRid === input?.buildRid && item.datasetRid === datasetRid && item.branch === branch);
			if (!run) return missing(String(input?.buildRid ?? ""));
			const txn = await findTransaction(datasetRid, branch, run.transactionRid);
			return json(historyItem(txn, run));
		}
		const transaction = await findTransaction(datasetRid, branch, input?.txnRid ?? input?.transactionRid);
		if (!transaction) return missing(String(input?.txnRid ?? input?.transactionRid ?? ""));
		if (route === "/history-for-txn") return json(historyItem(transaction, runOfTransaction(transaction)));
		const code = await transactionCode(transaction.rid, branch);
		if (code) return json(code);
		const writtenFiles = await pg`select path, size_bytes from files where dataset_rid = ${datasetRid} and transaction_rid = ${transaction.rid} order by path`;
		return json({
			type: "uploaded",
			uploaded: {
				transactionRid: transaction.rid,
				datasetRid,
				branch,
				files: writtenFiles.map((file) => ({ path: file.path, sizeBytes: Number(file.size_bytes) })),
			},
		});
	},
} satisfies Service;
