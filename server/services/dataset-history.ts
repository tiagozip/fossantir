import { historyItem, runOfTransaction, runsWithStatus } from "../lib/transaction-history";
import { txnsOf } from "../lib/store";
import { json, type Service } from "../router";

const prefix = "/monocle/api/transaction/history";

export default {
	name: "dataset-history",
	prefix,
	handle: async ({ path, method, body }) => {
		const byJob = path === `${prefix}/job`;
		if (method !== "POST" || (path !== prefix && !byJob)) return undefined;
		const request = await body();
		const offset = Math.max(0, Number.parseInt(request.pageToken ?? "0", 10) || 0);
		const size = Math.max(1, Math.min(100, Number(request.pageSize) || 20));
		const paged = <T>(items: T[], view: (item: T) => unknown) =>
			json({
				history: items.slice(offset, offset + size).map(view),
				pageToken: offset + size < items.length ? String(offset + size) : null,
			});
		const transactions = txnsOf(request.rid).filter((transaction) => transaction.branchId === request.branch);
		if (byJob) {
			const statuses = Array.isArray(request.jobFilter) ? request.jobFilter : [];
			return paged(runsWithStatus(request.rid, request.branch, statuses), (run) =>
				historyItem(transactions.find((transaction) => transaction.rid === run.transactionRid), run),
			);
		}
		return paged(
			transactions.filter((transaction) => !request.onlyCatalogTxns || transaction.status === "COMMITTED").toReversed(),
			(transaction) => historyItem(transaction, runOfTransaction(transaction)),
		);
	},
} satisfies Service;
