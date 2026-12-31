import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";
import oauthClients from "./oauth2-clients";

const prefix = "/ai-fde/api/v0/clients";

export default {
	name: "oauth2-client-tokens",
	prefix,
	async handle(ctx) {
		const path = ctx.path.slice(prefix.length);
		const webhook = ctx.method === "GET" && /^\/[^/]+\/user\/([^/]+)\/webhook\/[^/]+\/token$/.exec(path);
		if (!webhook && !(ctx.method === "PUT" && /^\/[^/]+\/authorization$/.test(path))) return;
		if (webhook && decodeURIComponent(webhook[1]) !== currentUser().id)
			return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied", parameters: {} }, 403);
		return oauthClients.handle({ ...ctx, path: `/oauth2-clients/api/v0/clients${path}` });
	},
} satisfies Service;
