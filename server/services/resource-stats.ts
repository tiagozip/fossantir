import { pg } from "../db";
import { authorize } from "../lib/access";
import { conjureErrorResponse } from "../lib/conjure";
import { byRid } from "../lib/store";
import { json, type Service } from "../router";
import { favoritesByUser } from "./people";

const shapes = {
	"get-view-counts": ["viewCounts", "numViews"],
	"get-unique-view-counts": ["uniqueViewCounts", "numUniqueViews"],
	"get-views-over-time": ["viewBuckets", "numViews"],
	"get-unique-views-over-time": ["uniqueViewBuckets", "numUniqueViews"],
	"get-contribution-counts": ["contributionCounts", "numContributions"],
	"get-contributions-over-time": ["contributionBuckets", "numContributions"],
	"get-contributors": ["contributors", "numContributions"],
	"get-favorite-counts": ["favoriteCounts", "numFavorites"],
} as const;

type Event = { userId: string; day: string };
const service = {
	name: "ResourceStatsService",
	prefix: "/people/api/resource/statistics",
	async handle(ctx) {
		const op = ctx.path.slice(service.prefix.length + 1) as keyof typeof shapes;
		if (ctx.method !== "POST" || !Object.hasOwn(shapes, op)) return undefined;
		const body = await ctx.body();
		if (!Array.isArray(body?.resourceRids) || body.resourceRids.length > 1000 || body.resourceRids.some((rid: unknown) => typeof rid !== "string")) return conjureErrorResponse("INVALID_ARGUMENT");
		const rids = [...new Set<string>(body.resourceRids)];
		const start = body.startTime == null ? null : new Date(body.startTime);
		const end = body.endTime == null ? null : new Date(body.endTime);
		if (start && !Number.isFinite(+start) || end && !Number.isFinite(+end) || start && end && start >= end) return conjureErrorResponse("INVALID_ARGUMENT");
		const [field, countField] = shapes[op];
		const unique = op.includes("unique");
		const rows = await Promise.all(rids.map(async (resourceRid) => {
			if (!byRid(resourceRid) || !(await authorize(resourceRid)).allowed) return [];
			if (op === "get-favorite-counts") {
				const count = [...favoritesByUser.values()].filter((ids) => ids.includes(resourceRid)).length;
				return [{ resourceRid, [countField]: count }];
			}
			const events = (op.includes("view")
				? await pg`select user_id as "userId", to_char(viewed_at at time zone 'UTC', 'YYYY-MM-DD') as day from people_resource_views
					where resource_rid = ${resourceRid} and (${start}::timestamptz is null or viewed_at >= ${start}) and (${end}::timestamptz is null or viewed_at < ${end})`
				: await pg`select actor_id as "userId", to_char(ts at time zone 'UTC', 'YYYY-MM-DD') as day from audit_log
					where rid = ${resourceRid} and actor_id is not null and status between 200 and 299 and method in ('PUT', 'PATCH', 'DELETE')
					and (${start}::timestamptz is null or ts >= ${start}) and (${end}::timestamptz is null or ts < ${end})`) as Event[];
			const count = (values: Event[]) => unique ? new Set(values.map((event) => event.userId)).size : values.length;
			if (op === "get-contributors") {
				const groups = Object.groupBy(events, (event) => event.userId);
				return [{ resourceRid, contributors: Object.entries(groups).map(([userId, values]) => ({ userId, numContributions: values?.length ?? 0 })).sort((a, b) => b.numContributions - a.numContributions || a.userId.localeCompare(b.userId)) }];
			}
			if (op.endsWith("-over-time")) {
				const days = Object.groupBy(events, (event) => event.day);
				return Object.keys(days).sort().map((day) => ({ resourceRid, bucketStartTime: `${day}T00:00:00.000Z`, [countField]: count(days[day] ?? []) }));
			}
			return [{ resourceRid, [countField]: count(events) }];
		}));
		return json({ [field]: rows.flat() });
	},
} satisfies Service;
export default service;
