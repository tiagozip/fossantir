import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { persistentMap } from "../lib/persistent-state";
import { type Ctx, json, type Service } from "../router";

type Rule = {
	id: string;
	pattern: string;
	action: "allow" | "deny";
	description: string;
	createdAt: string;
};

const prefix = "/allow-deny-proxy-v2/api";
const { map: rules, save } = await persistentMap<string, Rule>(
	"allow-deny-proxy-v2",
	"rules",
);

const matches = (pattern: string, value: string) => {
	const source = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replaceAll("*", ".*");
	return new RegExp(`^${source}$`, "i").test(value);
};

const decide = (value: string) => {
	const rule = [...rules.values()].find((item) => matches(item.pattern, value));
	return { value, decision: rule?.action ?? "allow", ruleId: rule?.id ?? null };
};

const handle = async ({ path, method, body }: Ctx) => {
	const rest = path.slice(prefix.length);
	if (method === "GET" && rest === "/rules") return json({ rules: [...rules.values()] });
	if ((rest === "/rules" || rest.startsWith("/rules/")) && !currentUser().isAdmin)
		return permissionDenied("AllowDenyProxy:AdminOnly");
	if (method === "PUT" && rest === "/rules") {
		const input = await body();
		const pattern = typeof input?.pattern === "string" ? input.pattern.trim() : "";
		if (!pattern || (input.action !== "allow" && input.action !== "deny"))
			return invalidArgument("AllowDenyProxy:InvalidRule", {});
		const rule: Rule = {
			id: crypto.randomUUID(),
			pattern,
			action: input.action,
			description: typeof input.description === "string" ? input.description : "",
			createdAt: new Date().toISOString(),
		};
		rules.set(rule.id, rule);
		await save();
		return json(rule);
	}
	const match = rest.match(/^\/rules\/([^/]+)$/);
	if (match && method === "DELETE") {
		if (!rules.delete(match[1]))
			return resourceNotFound("AllowDenyProxy:RuleNotFound", { ruleId: match[1] });
		await save();
		return new Response(null, { status: 204 });
	}
	if (method === "POST" && rest === "/check") {
		const input = await body();
		if (typeof input?.value !== "string" || !input.value)
			return invalidArgument("AllowDenyProxy:InvalidValue", {});
		return json(decide(input.value));
	}
	return undefined;
};

export default { name: "allow-deny-proxy-v2", prefix, handle } satisfies Service;
