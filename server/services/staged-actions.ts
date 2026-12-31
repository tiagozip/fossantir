import { currentUser } from "../lib/current-user";
import { listStagedActions, reviewStagedActions } from "../lib/staged-actions";
import { type Ctx, json, type Service } from "../router";
import actions from "./objects-writeback";

const denied = () => json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, 403);

const canReview = async (monitorRid: string) => {
	const user = currentUser();
	if (user.isAdmin) return true;
	const { monitors } = await import("./object-sentinel");
	const entry = monitors.get(monitorRid);
	if (!entry) return false;
	const metadata = entry.versions.at(-1)?.metadata ?? {};
	const owners = [metadata.owner, metadata.ownerRid, metadata.createdBy].filter((value): value is string => typeof value === "string");
	return owners.includes(user.id);
};

const handle = async ({ path, method, body, url }: Ctx) => {
	const route = path.split("/staged-actions/v0/")[1];
	if (method !== "PUT" || !["staged-actions", "monitors-acceptStagedAction", "monitors-rejectStagedAction"].includes(route)) return undefined;
	const request = await body();
	if (typeof request?.monitorRid !== "string") return json({ errorName: "StagedAction:InvalidMonitor" }, 400);
	if (!(await canReview(request.monitorRid))) return denied();
	if (route === "staged-actions") {
		const all = await listStagedActions(request.monitorRid);
		const types: Record<string, string> = { OPEN: "openReview", ACCEPTED: "acceptedReview", REJECTED: "rejectedReview" };
		if (request.reviewStatus !== undefined && !types[request.reviewStatus]) return json({ errorName: "StagedAction:InvalidReviewStatus" }, 400);
		const offset = Number(url.searchParams.get("pageToken") ?? 0);
		const size = Number(url.searchParams.get("pageSize") ?? 50);
		if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(size) || size < 1 || size > 100) return json({ errorName: "StagedAction:InvalidPage" }, 400);
		const filtered = all.filter((action) => !request.reviewStatus || action.reviewData.type === types[request.reviewStatus]);
		return json({ stagedActions: filtered.slice(offset, offset + size), nextPageToken: offset + size < filtered.length ? String(offset + size) : null });
	}
	if (!Array.isArray(request.actionInReviewIds) || !request.actionInReviewIds.length || request.actionInReviewIds.some((id: unknown) => typeof id !== "string")) return json({ errorName: "StagedAction:InvalidIds" }, 400);
	const accept = route === "monitors-acceptStagedAction" ? async (action: Awaited<ReturnType<typeof listStagedActions>>[number]) => {
		const actionUrl = new URL("http://localhost/actions/api/actionsV2");
		const response = await actions.handle({ req: new Request(actionUrl, { method: "POST" }), url: actionUrl, path: actionUrl.pathname, method: "POST", body: async () => ({ actionTypeRid: action.rid, parameters: action.parameters }) });
		if (!response?.ok) throw new Error(response ? await response.text() : "Action execution unavailable");
	} : undefined;
	try {
		const result = await reviewStagedActions(request.monitorRid, request.actionInReviewIds, accept, { reviewedBy: currentUser().id, reviewedAt: new Date().toISOString(), reason: request.reason });
		if (result === "missing") return json({ errorName: "StagedAction:NotFound" }, 404);
		if (result === "conflict") return json({ errorName: "StagedAction:AlreadyReviewed" }, 409);
		return new Response(null, { status: 204 });
	} catch (error) {
		return json({ errorName: "StagedAction:ExecutionFailed", message: (error as Error).message }, 400);
	}
};
export default { name: "staged-actions", prefix: "/ai-fde/api/staged-actions/v0", handle } satisfies Service;
export const monitorStagedActions = { name: "monitor-staged-actions", prefix: "/object-sentinel/api/staged-actions/v0", handle } satisfies Service;
