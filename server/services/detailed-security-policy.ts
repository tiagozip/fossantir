import { authorize } from "../lib/access";
import { invalidArgument } from "../lib/conjure";
import { policyOf } from "../lib/rlp-eval";
import { objectTypeDefs } from "../lib/store";
import { json, type Service } from "../router";

const handle: Service["handle"] = async ({ path, method, body }) => {
	if (method !== "POST" || !path.endsWith("/detailed-security-policy/current")) return undefined;
	const request = await body();
	if (!Array.isArray(request?.objectTypes)) return invalidArgument("Default:InvalidArgument", { message: "objectTypes must be an array" });
	const policies = [];
	for (const locator of request.objectTypes as { rid?: unknown; ref?: unknown }[]) {
		const rid = locator?.rid;
		const definition = objectTypeDefs.find((item) => item.rid === rid);
		const readable = typeof rid !== "string" || (await authorize(rid)).allowed && (!definition || (await authorize(definition.datasetRid)).allowed);
		policies.push({
			objectType: locator,
			policy: readable && typeof rid === "string" ? policyOf(rid) ?? (definition ? policyOf(definition.datasetRid) : undefined) ?? null : null,
		});
	}
	return json({ policies });
};

export default { name: "detailed-security-policy", prefix: "/objects-data-funnel/api/detailed-security-policy/current", handle } satisfies Service;
export const aiFdeDetailedSecurityPolicy = { name: "ai-fde-detailed-security-policy", prefix: "/ai-fde/api/detailed-security-policy/current", handle } satisfies Service;
