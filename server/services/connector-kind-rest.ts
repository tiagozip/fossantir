import { restKind, schemaPreview, testConnection } from "../lib/connector-rest";
import { getKind, registerKind } from "../lib/connectors";
import { currentUser } from "../lib/current-user";
import { isSecretRef, resolveSecret } from "../query/connections";
import { json, type Service } from "../router";

if (!getKind(restKind.id)) registerKind(restKind);

const PREFIX = "/fossantir/api/connectors/rest-api";

const resolved = (config: Record<string, unknown>) => {
	const out = { ...config };
	const secret = config.authSecret;
	if (typeof secret !== "string" || !secret) return out;
	if (!isSecretRef(secret))
		throw new Error("authSecret must be a secret reference");
	out.authSecret = resolveSecret(secret);
	return out;
};

export const restConnectorTools: Service = {
	name: "connector-rest-api",
	prefix: PREFIX,
	handle: async ({ path, method, body }) => {
		if (method !== "POST") return undefined;
		const rest = path.slice(PREFIX.length);
		if (rest !== "/test" && rest !== "/preview") return undefined;
		if (!currentUser().isAdmin)
			return json({ error: "only admins can call this api" }, { status: 403 });
		const input = (await body()) as { config?: Record<string, unknown> };
		if (!input?.config)
			return json({ error: "config is required" }, { status: 400 });
		try {
			const config = resolved(input.config);
			if (rest === "/test") return json(await testConnection(config));
			return json(await schemaPreview(config));
		} catch (e) {
			return json({ error: (e as Error).message }, { status: 400 });
		}
	},
};
