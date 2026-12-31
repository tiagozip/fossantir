import { transactions } from "./store";

export const datasetHead = (rid: string, branch = "master") => {
	let latest = undefined as (typeof transactions)[number] | undefined;
	for (const txn of transactions) {
		if (txn.datasetRid !== rid || txn.branchId !== branch || txn.status !== "COMMITTED") continue;
		if (!latest || (txn.closedAt ?? txn.startedAt) >= (latest.closedAt ?? latest.startedAt)) latest = txn;
	}
	return latest;
};
