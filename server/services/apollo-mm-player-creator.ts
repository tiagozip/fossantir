import { appendPlan, changeApollo, readApollo } from "../lib/apollo-store";
import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

const prefix = "/ai-fde/api/mm-player-create-requests";
export default {
	name: "apollo-mm-player-creator",
	prefix,
	handle: async ({ path, method, body }) => {
		if ((path === prefix || path.startsWith(`${prefix}/`)) && !currentUser().isAdmin)
			return permissionDenied("ApolloMmPlayerCreator:AdminOnly");
		if (path === prefix && method === "POST") {
			const input = await body();
			if (!input || typeof input.environmentId !== "string" || !input.environmentId.trim())
				return invalidArgument("ApolloMmPlayerCreator:EnvironmentRequired");
			const result = await changeApollo((state) => {
				const requestId = crypto.randomUUID();
				const playerId = `player-${requestId}`;
				const entity = {
					apolloEntityId: typeof input.apolloEntityId === "string" ? input.apolloEntityId : `entity-${requestId}`,
					environmentId: input.environmentId,
					playerId,
					productType: String(input.productType ?? "SERVICE"),
					status: "RUNNING" as const,
					generation: 1,
					config: input.config ?? {},
				};
				if (state.entities.some((item) => item.apolloEntityId === entity.apolloEntityId)) return undefined;
				state.entities.push(entity);
				const plan = appendPlan(state, entity, "CREATE");
				const request = {
					requestId, status: "SUCCEEDED" as const, playerId,
					environmentId: entity.environmentId,
					apolloEntityId: entity.apolloEntityId,
					planRid: plan.planRid, request: input,
				};
				state.requests.push(request);
				return request;
			});
			return result ? json(result) : invalidArgument("ApolloMmPlayerCreator:DuplicateEntity");
		}
		if (method === "GET" && path.startsWith(`${prefix}/`)) {
			const requestId = decodeURIComponent(path.slice(prefix.length + 1));
			const request = (await readApollo()).requests.find((item) => item.requestId === requestId);
			return request ? json(request) : resourceNotFound("ApolloMmPlayerCreator:RequestNotFound", { requestId });
		}
	},
} satisfies Service;
