import { authenticate } from "../lib/auth";
import { endpointNotFound, unauthorized } from "../lib/conjure";
import { userContext } from "../lib/current-user";
import { handleMcp } from "../lib/mcp-runtime";
import { userContext } from "../lib/current-user";
import { consumeRateLimit, rateLimitResponse } from "../lib/rate-limit";
import type { Ctx, Service } from "../router";

const prefix = "/mcp/api";
const endpoints = new Set([prefix, `${prefix}/`, `${prefix}/mcp`]);

export default {
	name: "mcpServiceApi",
	prefix,
	async handle(ctx: Ctx) {
		if (ctx.path !== prefix && !ctx.path.startsWith(`${prefix}/`))
			return undefined;
		if (!endpoints.has(ctx.path))
			return endpointNotFound("McpService", ctx.method, ctx.path);
		const origin = ctx.req.headers.get("origin");
		if (origin && new URL(origin).host !== ctx.url.host)
			return new Response("forbidden origin", { status: 403 });
		const auth = await authenticate(ctx.req);
		if (auth.kind === "anonymous" || auth.kind === "invalid") {
			const response = unauthorized(undefined, {
				message: auth.kind === "invalid" ? auth.reason : "send a bearer token",
			});
			response.headers.set("www-authenticate", "Bearer");
			return response;
		}
		const decision = consumeRateLimit("mcp", `user:${auth.user.id}`);
		if (!decision.allowed) return rateLimitResponse(decision);
		return userContext.run(auth.user, () => handleMcp(ctx.req, auth.user.id));
	},
} satisfies Service;
