import { kvGet, kvSet } from "../db";
import { now } from "../lib/store";
import { json, type Ctx, type Service } from "../router";

type PushEvent = {
	id: string;
	workbookRid: string;
	branch: string;
	createdAt: string;
	payload: unknown;
};

const keyOf = (workbookRid: string, branch: string) =>
	`${workbookRid}|${branch}`;

export const handleAuthoringPush = async (
	ctx: Ctx,
	workbookRid: string,
	branch: string,
) => {
	const key = keyOf(workbookRid, branch);
	const events = (await kvGet<PushEvent[]>("authoring-push-events", key)) ?? [];
	if (ctx.method === "POST") {
		const payload = await ctx.body();
		const event = {
			id: crypto.randomUUID(),
			workbookRid,
			branch,
			createdAt: now(),
			payload,
		};
		await kvSet("authoring-push-events", key, [...events, event]);
		return json(event);
	}
	if (ctx.method === "GET") {
		const offset = Math.max(0, Number(ctx.url.searchParams.get("pageToken") ?? 0));
		const size = Math.max(1, Math.min(100, Number(ctx.url.searchParams.get("pageSize") ?? 20)));
		return json({
			events: events.slice(offset, offset + size),
			...(events.length > offset + size
				? { pageToken: String(offset + size) }
				: {}),
		});
	}
	return undefined;
};

const service: Service = {
	name: "authoring-push",
	prefix: "/ai-fde/api/workbooks",
	handle: async (ctx) => {
		const match = ctx.path.match(/^\/ai-fde\/api\/workbooks\/([^/]+)\/branches\/([^/]+)\/authoringPushEvents$/);
		if (!match) return undefined;
		return handleAuthoringPush(ctx, match[1], decodeURIComponent(match[2]));
	},
};

export default service;
