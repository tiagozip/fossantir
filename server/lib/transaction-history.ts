import { scheduleRunForBuild } from "../services/scheduler";
import { type BuildRun, buildRuns, canceledRids } from "./build-runs";
import { byRid, type Transaction } from "./store";

const statusOf = (run: BuildRun) =>
	canceledRids.includes(run.buildRid) || canceledRids.includes(run.jobRid) ? "CANCELED" : run.status;

const buildInfoOf = (run: BuildRun) => {
	const status = statusOf(run);
	const finishedTime = status === "RUNNING" || status === "WAITING" ? null : run.finishedAt;
	return {
		buildId: run.buildRid,
		buildStatus: status,
		branchId: run.branch,
		scheduleRid: scheduleRunForBuild(run.buildRid)?.scheduleRid ?? null,
		numJobs: buildRuns.filter((item) => item.buildRid === run.buildRid).length,
		finishedTime,
		transactionMissing: false,
		job: {
			jobId: run.jobRid,
			buildId: run.buildRid,
			jobStatus: status,
			branchId: run.branch,
			submittedTime: run.startedAt,
			startedTime: run.startedAt,
			finishedTime,
			outputDatasets: [
				{
					datasetRid: run.datasetRid,
					branchId: run.branch,
					securedProperties: { name: byRid(run.datasetRid)?.name ?? run.datasetRid, hidden: false },
				},
			],
		},
	};
};

export const historyItem = (transaction?: Transaction, run?: BuildRun) => ({
	type: "dataChange",
	dataChange: {
		securedTransaction: transaction
			? {
					rid: transaction.rid,
					transaction: {
						rid: transaction.rid,
						datasetRid: transaction.datasetRid,
						branchId: transaction.branchId,
						type: transaction.type,
						status: transaction.status,
						startTime: transaction.startedAt,
						closeTime: transaction.closedAt,
						isDataDeleted: false,
						isDeletionComplete: false,
					},
				}
			: null,
		buildInfo: run ? buildInfoOf(run) : null,
	},
});

export const runOfTransaction = (transaction: Transaction) =>
	buildRuns.find((run) => run.transactionRid === transaction.rid && run.datasetRid === transaction.datasetRid);

export const runsWithStatus = (datasetRid: string, branch: string, statuses: string[]) =>
	buildRuns
		.filter((run) => run.datasetRid === datasetRid && run.branch === branch && statuses.includes(statusOf(run)))
		.toSorted((a, b) => b.startedAt.localeCompare(a.startedAt));
