import { markingsOf } from "./markings-enforce";
import { byRid, scheduleFlush } from "./store";

export const propagateDatasetMarkings = (
	outputDatasetRid: string,
	inputDatasetRids: Iterable<string>,
) => {
	const output = byRid(outputDatasetRid);
	if (output?.type !== "dataset") return [];
	const inherited = [...inputDatasetRids].flatMap(markingsOf);
	const markings = [...new Set([...(output.markings ?? []), ...inherited])];
	if (markings.length === (output.markings?.length ?? 0) && markings.every((id) => output.markings?.includes(id)))
		return markings;
	output.markings = markings;
	output.updatedAt = new Date().toISOString();
	scheduleFlush();
	return markings;
};
