import { appendPlan, changeApollo, readApollo } from "../lib/apollo-store";
import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

const prefix = "/ai-fde/api/apollo";
const missing = (kind: string, id: string) => resourceNotFound(`Apollo:${kind}NotFound`, { id });

export default {
	name: "apollo",
	prefix,
	handle: async ({ path, method, url, body }) => {
		const [, group, rawId, operation, extra] = path.slice(prefix.length).split("/");
		const id = decodeURIComponent(rawId ?? "");
		if (extra !== undefined) return;
		if (path.startsWith(`${prefix}/`) && !currentUser().isAdmin)
			return permissionDenied("Apollo:AdminOnly");
		if (method === "POST" && group === "entities" && id && operation && ["start", "stop", "restart"].includes(operation)) {
			const plan = await changeApollo((state) => {
				const entity = state.entities.find((item) => item.apolloEntityId === id);
				if (!entity) return;
				if (operation === "restart" || (operation === "start" && entity.status === "STOPPED")) entity.generation++;
				entity.status = operation === "stop" ? "STOPPED" : "RUNNING";
				return appendPlan(state, entity, operation.toUpperCase());
			});
			return plan ? json(plan) : missing("Entity", id);
		}
		if (method === "POST" && group === "environments" && id === "plans" && !operation) {
			const input = await body();
			const ids = input?.environmentIds;
			if (!Array.isArray(ids) || !ids.every((value) => typeof value === "string"))
				return invalidArgument("Apollo:InvalidEnvironmentIds");
			const { plans } = await readApollo();
			return json({ plansByEnvironmentId: Object.fromEntries(ids.map((value: string) => [value, { plans: plans.filter((plan) => plan.environmentIds.includes(value)) }])) });
		}
		if (method !== "GET") return;
		const { requests, entities, plans } = await readApollo();
		if (group === "connectivity" && !id)
			return json({ status: requests.length ? "CONNECTED" : "UNCONFIGURED" });
		if (group === "players" && !id)
			return json({ managedPlayers: requests.map(({ playerId, environmentId, apolloEntityId }) => ({ playerId, environmentId, apolloEntityId })) });
		if (group === "reported-state" && id === "entities" && !operation) {
			const products = url.searchParams.getAll("productType");
			return json({ entities: entities.filter((entity) => !products.length || products.includes(entity.productType)).map(({ config, ...entity }) => ({ ...entity, reportedDetails: { type: "service", service: { serviceLocator: { serviceName: config.serviceName ?? entity.apolloEntityId } } } })) });
		}
		if (group === "plans" && !operation) {
			if (!id) return json({ plans });
			const plan = id === "current" ? plans.at(-1) : plans.find((item) => item.planRid === id);
			return plan ? json(plan) : missing("Plan", id);
		}
		if (group === "entities" && id && (operation === "config" || operation === "plans")) {
			const entity = entities.find((item) => item.apolloEntityId === id);
			if (!entity) return missing("Entity", id);
			if (operation === "config") return json(entity.config);
			return json({ plans: plans.filter((plan) => plan.entityIds.includes(id)) });
		}
	},
} satisfies Service;
