import { datasetHead } from "../lib/dataset-staleness";
import { byRid } from "../lib/store";
import { type Handler, json, type Service } from "../router";

type Reference = { datasetRid: string; branchId?: string; transactionRid?: string };
const checkAt = (prefix: string): Handler => async ({ method, path, body }) => {
		if (method !== "POST" || path !== prefix) return undefined;
		const request = await body();
		const refs = request?.datasets;
		if (!Array.isArray(refs) || refs.some((ref) => typeof ref?.datasetRid !== "string"))
			return json({ errorName: "StalenessChecker:InvalidDatasets" }, 400);
		return json({ datasets: refs.map(({ datasetRid, branchId, transactionRid }: Reference) => {
			const head = datasetHead(datasetRid, branchId);
			return { datasetRid, branchId: branchId ?? "master", latestTransactionRid: head?.rid ?? null, isStale: byRid(datasetRid)?.type !== "dataset" || (head?.rid ?? null) !== (transactionRid ?? null) };
		}) });
};

const buildPath = "/build2/api/staleness/check";
const legacyPath = "/ai-fde/api/staleness/check";

export default {
	name: "staleness-checker",
	prefix: buildPath,
	handle: checkAt(buildPath),
} satisfies Service;

export const legacyStalenessChecker = {
	name: "legacy-staleness-checker",
	prefix: legacyPath,
	handle: checkAt(legacyPath),
} satisfies Service;
