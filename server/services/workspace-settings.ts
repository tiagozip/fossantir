import { currentUser } from "../lib/current-user";
import {
	groupSettings,
	pendingSettings,
	readSettings,
	type Setting,
	save,
	scopeSettings,
	validSetting,
} from "../lib/workspace-settings-store";
import { json, type Service } from "../router";

const prefix = "/workspace/api/settings";

const settingName = (type: string) =>
	type.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toUpperCase();

const isSetting = (value: unknown): value is Setting =>
	typeof value === "object" &&
	value !== null &&
	typeof (value as Setting).type === "string";

const names = (raw: unknown, key: string) => {
	const list = (raw as Record<string, unknown> | undefined)?.[key];
	return Array.isArray(list)
		? list.filter((x): x is string => typeof x === "string")
		: [];
};

const internal = (name: string) => name.startsWith("FOSSANTIR_");

const read = (settings: Record<string, Setting> | undefined, requested: string[]) =>
	Object.entries(settings ?? {})
		.filter(([name]) => currentUser().isAdmin || !internal(name))
		.filter(([name]) => requested.length === 0 || requested.includes(name))
		.map(([, value]) => value);

const forbidden = () =>
	json(
		{ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" },
		{ status: 403 },
	);

const svc: Service = {
	name: "workspace-settings",
	prefix,
	handle: async ({ path, method, body }) => {
		const seg = path.slice(prefix.length).split("/").filter(Boolean);
		const [kind, rid, action] = seg;

		if (kind === "contentSecurityPolicyBlocklist" || kind === "defaultContentSecurityPolicy") {
			const input = await body();
			const organizationRid = typeof input === "string" ? input : input?.organizationRid;
			const scoped = (await readSettings()).scopes[`org:${organizationRid}`] ?? {};
			if (kind === "contentSecurityPolicyBlocklist")
				return json({ contentSecurityPolicyBlocklist: scoped.CONTENT_SECURITY_POLICY_BLOCKLIST?.contentSecurityPolicyBlocklist ?? [] });
			return json({ contentSecurityPolicy: scoped.DEFAULT_CONTENT_SECURITY_POLICY?.contentSecurityPolicy ?? { defaultSrc: ["'self'"], objectSrc: ["'none'"] } });
		}
		if (kind?.startsWith("get-pending-")) {
			const raw = await body();
			const requested = new Set(Array.isArray(raw) ? raw : raw?.pendingRids ?? raw?.rids ?? []);
			const pending = Object.values((await readSettings()).pending ?? {}).filter((entry) =>
				entry.kind === kind.slice("get-pending-".length) &&
				(requested.size === 0 || requested.has(entry.rid)) &&
				(currentUser().isAdmin || entry.createdBy === currentUser().id),
			);
			return json({ pending });
		}

		if (kind === "organizations" && rid === "batch-v2") {
			const raw = (await body()) as Record<string, unknown>;
			const orgs = names(raw, "organizationRids");
			const requested = names(raw, "settingNames");
			const { scopes } = await readSettings();
			return json({
				settings: Object.fromEntries(
					orgs.map((org) => [org, read(scopes[`org:${org}`], requested)]),
				),
			});
		}

		if (kind !== "organizations" && kind !== "enrollments") return undefined;
		if (!rid) return undefined;
		const key = `${kind === "organizations" ? "org" : "enrollment"}:${rid}`;

		if (!action && method === "DELETE") {
			if (!currentUser().isAdmin) return forbidden();
			const scoped = scopeSettings(key);
			for (const name of names(await body(), "settingNames"))
				delete scoped[name];
			await save();
			return json(null);
		}

		if (action === "settings" || action === "settings-v2")
			return json({ settings: read((await readSettings()).scopes[key], names(await body(), "settingNames")) });

		if (action === "setting" || action === "setting-v2") {
			if (!currentUser().isAdmin) return forbidden();
			const raw = await body();
			const setting = isSetting(raw)
				? raw
				: (raw as { setting?: unknown } | undefined)?.setting;
			if (!isSetting(setting)) return json(null);
			if (!validSetting(setting))
				return json(
					{
						errorCode: "INVALID_ARGUMENT",
						errorName: "Default:InvalidArgument",
					},
					{ status: 400 },
				);
			scopeSettings(key)[settingName(setting.type)] = setting;
			await save();
			return json(null);
		}

		if (action === "groups") {
			if (method === "PUT") {
				const current = groupSettings(rid);
				if (!currentUser().isAdmin) return forbidden();
				const raw = (await body()) as {
					settingName?: string;
					groupSettings?: unknown;
				};
				if (raw?.settingName) current[raw.settingName] = raw.groupSettings;
				await save();
				return json(null);
			}
			const requested = names(await body(), "groupSettingNames");
			return json({
				settings: Object.fromEntries(
					Object.entries((await readSettings()).groups[rid] ?? {}).filter(
						([name]) => requested.length === 0 || requested.includes(name),
					),
				),
			});
		}

		if (action === "application-settings")
			return json({ applicationSettings: (await readSettings()).scopes[key]?.APPLICATION_SETTINGS?.applicationSettings ?? [] });
		if (action === "approval-policy") {
			const requested = names(await body(), "approvalsSettingNames");
			const policies = (await readSettings()).scopes[key]?.APPROVAL_POLICY?.policyBySettingName ?? {};
			return json({ policyBySettingName: Object.fromEntries(Object.entries(policies).filter(([name]) => requested.length === 0 || requested.includes(name))) });
		}
		if (action?.startsWith("create-pending-")) {
			if (!currentUser().isAdmin) return forbidden();
			const request = (await body()) ?? {};
			const kind = action.slice("create-pending-".length);
			const field = {
				"application-settings": "pendingApplicationSettings",
				"approval-policy": "pendingApprovalPolicy",
				"organization-setting-v2": "pendingOrganizationSetting",
			} as Record<string, string>;
			const fieldName = field[kind];
			if (!Object.hasOwn(field, kind) || !request[fieldName] || typeof request[fieldName] !== "object")
				return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, { status: 400 });
			const pendingRid = `ri.workspace.main.pending-setting.${crypto.randomUUID()}`;
			pendingSettings()[pendingRid] = {
				rid: pendingRid,
				organizationRid: rid,
				kind,
				request,
				createdBy: currentUser().id,
				createdAt: new Date().toISOString(),
			};
			await save();
			return json({ [`${fieldName}Rid`]: pendingRid });
		}

		return undefined;
	},
};

export default svc;
