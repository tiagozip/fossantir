import { kvGet, kvSet } from "../db";

type ReviewData = { type: "openReview"; openReview: Record<string, never> } | {
	type: "acceptedReview" | "rejectedReview";
	acceptedReview?: { reviewMetadata: ReviewMetadata };
	rejectedReview?: { reviewMetadata: ReviewMetadata };
};
type ReviewMetadata = { reviewedBy: string; reviewedAt: string; reason?: string };
type StagedAction = {
	id: string;
	rid: string;
	monitorEventId: string;
	fromEffect: string;
	generatedAt: string;
	executionId: string;
	triggeredBy: { type: "objects"; objects: string[] };
	parameters: Record<string, unknown>;
	reviewData: ReviewData;
};
const namespace = "monitor-staged-actions";
const queues = new Map<string, Promise<unknown>>();
export const listStagedActions = async (monitorRid: string) => (await kvGet<StagedAction[]>(namespace, monitorRid)) ?? [];
const update = async <T>(monitorRid: string, run: (actions: StagedAction[]) => Promise<T>) => {
	const pending = (queues.get(monitorRid) ?? Promise.resolve()).catch(() => undefined).then(async () => run(await listStagedActions(monitorRid)));
	queues.set(monitorRid, pending);
	try {
		return await pending;
	} finally {
		if (queues.get(monitorRid) === pending) queues.delete(monitorRid);
	}
};
export const stageMonitorAction = (monitorRid: string, input: Omit<StagedAction, "id" | "generatedAt" | "executionId" | "reviewData">) => update(monitorRid, async (values) => {
	const id = crypto.randomUUID();
	const action: StagedAction = { ...input, id, generatedAt: new Date().toISOString(), executionId: id, reviewData: { type: "openReview", openReview: {} } };
	await kvSet(namespace, monitorRid, [...values, action]);
	return action.id;
});
export const reviewStagedActions = (monitorRid: string, ids: string[], accept: ((action: StagedAction) => Promise<void>) | undefined, reviewMetadata: ReviewMetadata) => update(monitorRid, async (actions) => {
	const selected = [...new Set(ids)].map((id) => actions.find((action) => action.id === id));
	if (selected.some((action) => !action)) return "missing";
	if (selected.some((action) => action?.reviewData.type !== "openReview")) return "conflict";
	for (const action of selected) {
		if (!action) continue;
		if (accept) await accept(action);
		action.reviewData = accept ? { type: "acceptedReview", acceptedReview: { reviewMetadata } } : { type: "rejectedReview", rejectedReview: { reviewMetadata } };
		await kvSet(namespace, monitorRid, actions);
	}
	return "success";
});
