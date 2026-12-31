import { type Ctx, json, type Service } from "../router";
import { handleNetworkPolicy } from "./network-policy";

const prefix = "/connectivity-config/api";

export default {
	name: "connectivity-config",
	prefix,
	async handle(ctx: Ctx) {
		const policy = await handleNetworkPolicy(ctx);
		if (policy) return policy;
		if (ctx.method === "GET" && ctx.path === prefix) {
			return json({ values: [], nextPageToken: null });
		}
		return json(
			{
				errorCode: "NOT_FOUND",
				errorName: "ConnectivityConfigService:ResourceNotFound",
			},
			{ status: 404 },
		);
	},
} satisfies Service;
