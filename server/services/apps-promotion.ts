import { type Ctx, json, type Service } from "../router";

const prefix = "/apps-promotion-server/api";

export default {
	name: "apps-promotion",
	prefix,
	handle(ctx: Ctx) {
		if (
			ctx.method === "GET" &&
			(ctx.path === prefix || ctx.path === `${prefix}/`)
		) {
			return json({ values: [], nextPageToken: null });
		}
		return json(
			{
				errorCode: "NOT_FOUND",
				errorName: "AppsPromotionService:PromotionNotFound",
			},
			{ status: 404 },
		);
	},
} satisfies Service;
