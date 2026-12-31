import { kvGet, kvSet } from "../db";
import { commitOf, filesAt } from "./code-repo";
import { txnsOf } from "./store";

type RepositoryCode = { repoRid: string; commit: string; filePath: string };
type PipelineCode = { pipelineRid: string; versionId: string };

const namespace = "transaction-code";

export const recordTransactionCode = (transactionRid: string, code: RepositoryCode | PipelineCode) => kvSet(namespace, transactionRid, code);

export const builtPipelineOf = async (transactionRid: string) => {
	const code = await kvGet<Partial<PipelineCode>>(namespace, transactionRid);
	return code?.pipelineRid && code.versionId ? { pipelineRid: code.pipelineRid, versionId: code.versionId } : undefined;
};

export const builtCodeOf = async (transactionRid: string) => {
	const code = await kvGet<Partial<RepositoryCode>>(namespace, transactionRid);
	if (!code?.repoRid || !code.commit || !code.filePath || !commitOf(code.repoRid, code.commit)) return undefined;
	const { repoRid, commit, filePath } = code;
	return { repoRid, commit, filePath, text: filesAt(repoRid, commit).get(filePath) ?? "" };
};

export const lastBuiltCodeOf = async (datasetRid: string, branch: string) => {
	const last = txnsOf(datasetRid).findLast((item) => item.branchId === branch && item.status === "COMMITTED");
	return last && builtCodeOf(last.rid);
};
