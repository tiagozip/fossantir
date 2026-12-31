import { byRid } from "../lib/store";
import { type Ctx, json, type Service } from "../router";

const prefix = "/activity/api";

export default {
	name: "activity",
	prefix,
	handle(ctx: Ctx) {
		if (ctx.method !== "GET") return undefined;
		const path = ctx.path.slice(prefix.length);
		if (path === "" || path === "/") {
			return json({ values: [], nextPageToken: null });
		}
		const rid = path.split("/").find((part) => part.startsWith("ri."));
		if (rid && !byRid(rid)) {
			return json(
				{
					errorCode: "NOT_FOUND",
					errorName: "ActivityService:ResourceNotFound",
				},
				{ status: 404 },
			);
		}
		return undefined;
	},
} satisfies Service;
