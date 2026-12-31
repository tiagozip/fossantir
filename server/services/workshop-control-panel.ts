import { kvGet, kvSet } from "../db";
import { conjureErrorResponse } from "../lib/conjure";
import { administersOrganization } from "../lib/access";
import { org } from "../lib/store";
import { json, type Service } from "../router";
import { kioskSessionHistory } from "./workshop";

const prefix = "/carbon-server/api";
const settingKey = (kind: string, organizationRid: string) => `${kind}/${organizationRid}`;

const defaults = (kind: string) =>
	kind === "kiosk-mode"
		? { enabled: false, allowList: [] as string[] }
		: { enabled: false, allowedUriPrefixes: [] as string[] };

const denied = () => conjureErrorResponse("PERMISSION_DENIED");

const invalidUriPrefixes = (prefixes: unknown) =>
	Array.isArray(prefixes)
		? prefixes.filter((value: unknown) => typeof value !== "string" || !URL.canParse(value))
		: [prefixes];

export default {
	name: "workshop-control-panel",
	prefix,
	async handle({ path, method, body }) {
		const rest = path.slice(prefix.length);
		const settings = rest.match(/^\/workshop-control-panel\/(kiosk-mode|external-uri)\/([^/]+)\/settings$/);
		if (settings && method === "GET") {
			const [, kind, organizationRid] = settings;
			return json((await kvGet("workshop-control-panel", settingKey(kind, organizationRid))) ?? defaults(kind));
		}
		const update = rest.match(/^\/workshop-control-panel\/(kiosk-mode|external-uri)\/([^/]+)\/update-settings$/);
		if (update && method === "POST") {
			const [, kind, organizationRid] = update;
			if (!administersOrganization(decodeURIComponent(organizationRid))) return denied();
			const input = await body();
			if (!input || typeof input !== "object" || Array.isArray(input) || (input.enabled !== undefined && typeof input.enabled !== "boolean"))
				return conjureErrorResponse("INVALID_ARGUMENT");
			const prefixes = input.allowedUriPrefixes ?? input.externalUriAllowList ?? [];
			const allowList = input.allowList ?? [];
			if (kind === "external-uri" && invalidUriPrefixes(prefixes).length)
				return conjureErrorResponse("INVALID_ARGUMENT", undefined, { field: "allowedUriPrefixes" });
			if (kind === "kiosk-mode" && (!Array.isArray(allowList) || allowList.some((rid: unknown) => typeof rid !== "string" || !rid)))
				return conjureErrorResponse("INVALID_ARGUMENT", undefined, { field: "allowList" });
			const saved = {
				...defaults(kind),
				...input,
				...(kind === "external-uri" ? { allowedUriPrefixes: prefixes } : { allowList }),
				updatedAt: new Date().toISOString(),
			};
			await kvSet("workshop-control-panel", settingKey(kind, organizationRid), saved);
			return json(saved);
		}
		const validation = rest.match(/^\/workshop-control-panel\/external-uri\/([^/]+)\/validate-settings$/);
		if (validation && method === "POST") {
			const input = await body();
			if (!input || typeof input !== "object" || Array.isArray(input))
				return conjureErrorResponse("INVALID_ARGUMENT");
			const invalidUris = invalidUriPrefixes(input.allowedUriPrefixes ?? input.externalUriAllowList ?? []);
			return json({ valid: invalidUris.length === 0, invalidUris });
		}
		const allowed = rest.match(/^\/workshop-control-panel\/kiosk-mode\/([^/]+)\/allowList\/([^/]+)$/);
		if (allowed && method === "GET") {
			const settings = (await kvGet<{ allowList?: string[] }>("workshop-control-panel", settingKey("kiosk-mode", allowed[1]))) ?? defaults("kiosk-mode");
			return json({ isOnAllowList: settings.allowList?.includes(decodeURIComponent(allowed[2])) ?? false });
		}
		const history = rest.match(/^\/workshop-control-panel\/kiosk-mode\/([^/]+)\/session-history$/);
		if (history && method === "POST") {
			const query = await body();
			const moduleRid = typeof query?.moduleRid === "string" ? query.moduleRid : undefined;
			const values = history[1] === org.rid ? kioskSessionHistory(moduleRid) : [];
			return json({ values, nextPageToken: null });
		}
	},
} satisfies Service;
