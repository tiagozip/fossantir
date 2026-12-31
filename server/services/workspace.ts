import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { kvGet, kvSet } from "../db";
import { currentUser, LEGACY_USER_ID } from "../lib/current-user";
import { gothamMetadata } from "../lib/gotham-apps";
import { productTraits } from "../lib/product-flavor";
import {
	developerModeEnabled,
	developerModePermitted,
	previewManifest,
	previewMetadata,
	putActivePreviewSession,
	putCommitPreview,
	putLocalhostPreview,
	putPreviewOverrides,
	setDeveloperModeEnabled,
} from "../lib/developer-mode";
import { org, resources } from "../lib/store";
import {
	platformBranding,
	readSettings,
} from "../lib/workspace-settings-store";
import { canOpenApplication } from "./approvals";
import { json, type Service } from "../router";

const captured = (name: string) => {
	const file = join(
		import.meta.dir,
		"..",
		"captured",
		"workspace",
		"api",
		name,
	);
	if (!existsSync(file)) return undefined;
	return JSON.parse(readFileSync(file, "utf8"));
};

const lifecycleDefaults = () =>
	captured("lifecycleStatusByApplication__70746399.body") ?? {
		lifecycleStatusByApplication: {},
	};
type ApplicationId = string | { appId: string };
type ApplicationMetadata = {
	id: ApplicationId;
	route?: string;
	lifecycleStatus?: string;
	assetName?: string;
	assetRoles?: string[];
	environments?: string[];
};
const nameOf = (app: ApplicationMetadata) =>
	typeof app.id === "string" ? app.id : app.id.appId;
type CommandGroup = {
	applicationId: ApplicationId;
	commands: Array<{ commandId: { identifier: string } }>;
};
const metadata = async (): Promise<{
	applicationMetadata: ApplicationMetadata[];
}> =>
	(await kvGet<{ applicationMetadata: ApplicationMetadata[] }>(
		"workspace",
		"application-metadata",
	)) ??
	captured("ams/metadataV2__43994184.body") ?? { applicationMetadata: [] };
const commands = async (): Promise<{ config: CommandGroup[] }> =>
	(await kvGet<{ config: CommandGroup[] }>("workspace", "commands")) ??
	captured("commands/load__43994184.body") ?? { config: [] };
const featureFlags = {
	"8b863935-9b01-4401-84e8-dab125819ae2": {
		description: "Enable fossantir workspace compatibility patches",
		displayName: "fossantir workspace compatibility",
		enabled: true,
		flagId: "8b863935-9b01-4401-84e8-dab125819ae2",
		name: "fossantir-workspace-compatibility",
		userDefault: true,
	},
	"2a9dd198-4df2-48f8-bdca-7059c8284427": {
		description: "Enable GraphQL websocket subscriptions in supported shells",
		displayName: "websocket subscriptions",
		enabled: true,
		flagId: "2a9dd198-4df2-48f8-bdca-7059c8284427",
		name: "websocket-subscriptions",
		userDefault: true,
	},
};
const applicationEnabled = (id: ApplicationId, settings: unknown) => {
	const appId = typeof id === "string" ? id : id.appId;
	if (!canOpenApplication(appId)) return false;
	if (!Array.isArray(settings)) return true;
	const configured = settings.find((entry) => entry.applicationId === appId);
	return (
		configured?.enabled !== false &&
		configured?.effectiveEnablementStatus?.type !== "disabledForOrg"
	);
};

const applicationSettings = async () =>
	(await readSettings()).scopes[`org:${org.rid}`]?.APPLICATION_SETTINGS
		?.applicationSettings;

const effectiveMetadata = async (url: URL) => {
	const settings = await applicationSettings();
	const requested = url.searchParams.get("domain");
	const domain =
		requested && /^[a-z0-9.-]+(?::\d{1,5})?$/i.test(requested)
			? requested
			: url.host;
	return {
		applicationMetadata: (await metadata()).applicationMetadata
			.filter((app) => applicationEnabled(app.id, settings))
			.map((app) => ({
				...app,
				...(app.route
					? {
							route: `${url.protocol}//${domain}${new URL(app.route, url).pathname}`,
						}
					: {}),
			}))
			.concat(productTraits().athena ? gothamMetadata(`${url.protocol}//${domain}`) : []),
	};
};

const effectiveCommands = async () => {
	const settings = await applicationSettings();
	return {
		config: (await commands()).config.filter((entry) =>
			applicationEnabled(entry.applicationId, settings),
		),
	};
};

const orgSettings = async () =>
	(await readSettings()).scopes[`org:${org.rid}`] ?? {};
const localesOf = (configured: unknown): string[] =>
	Array.isArray(configured) &&
	configured.some((x) => typeof x === "string" && x.length)
		? configured.filter((x): x is string => typeof x === "string" && !!x.length)
		: ["en"];
const negotiateLocale = (locales: string[], languages: string) => {
	const requested = languages
		.split(",")
		.map((item) => {
			const [tag, q] = item.trim().split(";q=");
			return { tag: tag.toLowerCase(), weight: Number(q ?? 1) };
		})
		.filter((item) => item.weight > 0)
		.sort((a, b) => b.weight - a.weight);
	for (const { tag } of requested) {
		const found =
			locales.find((lang) => lang.toLowerCase() === tag) ??
			locales.find(
				(lang) => lang.toLowerCase().split("-")[0] === tag.split("-")[0],
			);
		if (found) return found;
	}
	return locales[0];
};
const shellMeta = readFileSync(
	join(import.meta.dir, "../shells/compass.html"),
	"utf8",
).match(/<meta name="x-workspace-page-environment-data" content="([^"]+)"/);
const pageDefaults = JSON.parse(
	(shellMeta?.[1] ?? "{}").replaceAll("&quot;", '"').replaceAll("&amp;", "&"),
);
const flagViews = async (userId: string) => {
	const configured = (await orgSettings()).FEATURE_FLAGS?.featureFlags as
		| Record<string, boolean>
		| undefined;
	const settings = await userSettingsOf(userId);
	return Object.values(featureFlags).map((flag) => {
		const enabled = configured?.[flag.flagId] ?? flag.enabled;
		return {
			...flag,
			enabled,
			value: settings.featureFlags?.[flag.flagId] ?? enabled,
		};
	});
};
const legacyUserConfiguration =
	(await kvGet<Record<string, unknown>>(
		"workspace",
		"user-configuration-settings",
	)) ?? {};
const configurationKey = (userId: string) =>
	userId === LEGACY_USER_ID
		? "user-configuration-settings"
		: `user-configuration-settings:${userId}`;
const userConfigurationOf = async (userId: string) =>
	(await kvGet<Record<string, unknown>>(
		"workspace",
		configurationKey(userId),
	)) ?? (userId === LEGACY_USER_ID ? legacyUserConfiguration : {});
type UserSettings = {
	featureFlags?: Record<string, boolean>;
	userFacingTrack?: string;
};
const settingsKey = (userId: string) =>
	userId === LEGACY_USER_ID ? "user-settings" : `user-settings:${userId}`;
const userSettingsOf = async (userId: string) =>
	(await kvGet<UserSettings>("workspace", settingsKey(userId))) ?? {
		featureFlags: {},
		userFacingTrack: "STABLE",
	};
const saveUserConfiguration = (
	userId: string,
	settings: Record<string, unknown>,
) => kvSet("workspace", configurationKey(userId), settings);
const saveUserSettings = (userId: string, settings: UserSettings) =>
	kvSet("workspace", settingsKey(userId), settings);

type PreferencesState = {
	global: Record<string, unknown>;
	byUser: Record<string, Record<string, unknown>>;
};

const storedViewed = await kvGet<
	Record<string, string | Record<string, string>>
>("workspace", "recently-viewed");
const viewedByUser = new Map<string, Map<string, string>>();
if (storedViewed && typeof storedViewed === "object") {
	for (const [key, value] of Object.entries(storedViewed)) {
		if (value && typeof value === "object") {
			viewedByUser.set(key, new Map(Object.entries(value)));
		}
	}
}
const viewedOf = (userId: string) => {
	let map = viewedByUser.get(userId);
	if (!map) {
		map = new Map<string, string>();
		viewedByUser.set(userId, map);
	}
	return map;
};
const saveViewed = () =>
	kvSet(
		"workspace",
		"recently-viewed",
		Object.fromEntries(
			[...viewedByUser.entries()].map(([userId, map]) => [
				userId,
				Object.fromEntries(map),
			]),
		),
	);

const storedPrefs = await kvGet<PreferencesState>("workspace", "preferences");
const preferences: PreferencesState = {
	global: storedPrefs?.global ?? { tablePreferences: [] },
	byUser: storedPrefs?.byUser ?? {},
};
const savePreferences = () => kvSet("workspace", "preferences", preferences);

const svc: Service = {
	name: "workspace",
	prefix: "/workspace/api",
	handle: async ({ path, method, body, url, req }) => {
		const rest = path.slice("/workspace/api".length);
		const userId = currentUser().id;

		if (rest === "/lifecycleStatusByApplication") {
			const defaults = lifecycleDefaults().lifecycleStatusByApplication;
			return json({
				lifecycleStatusByApplication: {
					...defaults,
					...Object.fromEntries(
						(await metadata()).applicationMetadata.map((app) => [
							nameOf(app),
							app.lifecycleStatus ?? defaults[nameOf(app)] ?? "GA",
						]),
					),
				},
			});
		}
		if (rest === "/ams/metadataV2" && method === "GET")
			return json(await effectiveMetadata(url));
		if (rest === "/metadata" && method === "GET")
			return json((await effectiveMetadata(url)).applicationMetadata);
		if (rest === "/commands/load" && method === "GET")
			return json(await effectiveCommands());

		if (rest === "/commands/load/id") {
			const ids = (await body()) as unknown;
			const wanted = new Set(
				Array.isArray(ids)
					? ids.map((x: { identifier?: string } | string) =>
							typeof x === "string" ? x : x?.identifier,
						)
					: [],
			);
			const all = (await effectiveCommands()).config;
			const filtered = all
				.map((c) => ({
					...c,
					commands: c.commands.filter((x) =>
						wanted.has(x.commandId.identifier),
					),
				}))
				.filter((entry) => entry.commands.length > 0);
			return json({ config: filtered });
		}

		if (rest === "/userConfigurationSettings") {
			const settings = await userConfigurationOf(userId);
			if (method === "PUT" || method === "POST") {
				Object.assign(settings, ((await body()) as object) ?? {});
				await saveUserConfiguration(userId, settings);
			}
			return json({ settings, userId });
		}
		if (rest === "/developerModeOptions") {
			const permitted = developerModePermitted();
			return json({
				available: permitted,
				developerModeEnabled: await developerModeEnabled(),
				developerModePermitted: permitted,
				prPreviewPermitted: permitted,
			});
		}
		if (rest === "/developerMode") {
			if (method === "PUT" || method === "POST") {
				const value = (await body()) as { developerModeEnabled?: unknown };
				if (
					developerModePermitted() &&
					typeof value?.developerModeEnabled === "boolean"
				)
					await setDeveloperModeEnabled(value.developerModeEnabled);
			}
			return json({ developerModeEnabled: await developerModeEnabled() });
		}
		if (rest.startsWith("/preview/") && !developerModePermitted())
			return json(
				{
					errorCode: "PERMISSION_DENIED",
					errorName: "Default:PermissionDenied",
					errorInstanceId: crypto.randomUUID(),
					parameters: {},
				},
				{ status: 403 },
			);
		if (rest === "/preview/metadata-v2") return json(await previewMetadata());
		if (rest.startsWith("/preview/manifest/"))
			return json(
				await previewManifest(
					decodeURIComponent(rest.slice("/preview/manifest/".length)),
				),
			);
		if (rest === "/preview/overrides-v2") {
			if (method === "PUT" || method === "POST") {
				const value = (await body()) as {
					partialPreviewOverrides?: Record<string, unknown>;
				};
				await putPreviewOverrides(value?.partialPreviewOverrides ?? {});
			}
			return json({});
		}
		if (rest === "/preview/commit-v3") {
			await putCommitPreview(((await body()) as object) ?? {});
			return json({});
		}
		if (rest === "/preview/localhost-v3") {
			await putLocalhostPreview(((await body()) as object) ?? {});
			return json({});
		}
		if (rest === "/preview/preview-session-id") {
			await putActivePreviewSession(((await body()) as object) ?? {});
			return json({});
		}
		if (rest === "/getAvailableLocales" || rest === "/getPageLocale") {
			const locales = localesOf(
				(await orgSettings()).AVAILABLE_LOCALES?.availableLocales,
			);
			return json(
				rest === "/getAvailableLocales"
					? locales
					: negotiateLocale(locales, req.headers.get("accept-language") ?? ""),
			);
		}
		if (
			[
				"/configEnabledFeatureFlags",
				"/featureFlagV2Info",
				"/enabledFeatureFlagV2Info",
				"/evaluatedFeatureFlagInfo",
			].includes(rest)
		) {
			const flags = await flagViews(userId);
			if (rest === "/configEnabledFeatureFlags")
				return json(
					flags.filter((flag) => flag.enabled).map((flag) => flag.flagId),
				);
			return json(
				Object.fromEntries(
					flags
						.filter(
							(flag) => rest !== "/enabledFeatureFlagV2Info" || flag.value,
						)
						.map(({ value, ...flag }) => [
							flag.flagId,
							rest === "/evaluatedFeatureFlagInfo"
								? { ...flag, value }
								: {
										...flag,
										enabled:
											rest === "/enabledFeatureFlagV2Info" || flag.enabled,
									},
						]),
				),
			);
		}
		if (
			[
				"/athenaEnabled",
				"/userHasAccessToAthenaApplications",
				"/enabled-application-names",
				"/disabled-application-routes",
				"/installedAssets",
				"/assetRoleInfo",
				"/pageEnvironmentData-v2",
			].includes(rest)
		) {
			const apps = (await metadata()).applicationMetadata;
			const settings = await orgSettings();
			const enabled = apps.filter((app) =>
				applicationEnabled(
					app.id,
					settings.APPLICATION_SETTINGS?.applicationSettings,
				),
			);
			const athena = (app: ApplicationMetadata) =>
				app.environments?.includes("ATHENA");
			if (rest === "/athenaEnabled")
				return json(productTraits().athena || apps.some(athena));
			if (rest === "/userHasAccessToAthenaApplications")
				return json({
					userHasAccessToAthenaApplications:
						productTraits().athena || enabled.some(athena),
				});
			if (rest === "/enabled-application-names")
				return json(enabled.map(nameOf));
			if (rest === "/installedAssets")
				return json({
					installedAssets: [
						...new Set(apps.map((app) => app.assetName ?? nameOf(app))),
					],
				});
			if (rest === "/assetRoleInfo") {
				const roles = new Map<string, Set<string>>();
				for (const app of apps)
					for (const role of app.assetRoles ?? []) {
						const asset = app.assetName ?? nameOf(app);
						const values = roles.get(asset) ?? new Set<string>();
						values.add(role);
						roles.set(asset, values);
					}
				return json({
					assetRoleInfo: Object.fromEntries(
						[...roles].map(([name, values]) => [name, [...values]]),
					),
					assetRoles: [
						...new Set([...roles.values()].flatMap((values) => [...values])),
					],
				});
			}
			const routes = apps.flatMap((app) =>
				app.route ? [{ app, route: new URL(app.route, url).pathname }] : [],
			);
			const disabledApplicationRoutes = routes
				.filter(({ app }) => !enabled.includes(app))
				.map(({ route }) => route.replace(/^\/workspace\//, "/"));
			if (rest === "/disabled-application-routes")
				return json(disabledApplicationRoutes);
			const endpoints = Object.fromEntries(
				Object.entries(pageDefaults.endpoints as Record<string, string>).map(
					([key, value]) => {
						const endpoint = new URL(value, url);
						endpoint.host = url.host;
						endpoint.protocol = endpoint.protocol.startsWith("ws")
							? url.protocol === "https:"
								? "wss:"
								: "ws:"
							: url.protocol;
						return [key, endpoint.href];
					},
				),
			);
			const enabledFlags = new Set<string>(pageDefaults.enabledFeatureFlags);
			for (const flag of await flagViews(userId)) {
				if (flag.value) enabledFlags.add(flag.flagId);
				else enabledFlags.delete(flag.flagId);
			}
			return json({
				...pageDefaults,
				endpoints,
				applicationRoutes: {
					...pageDefaults.applicationRoutes,
					...Object.fromEntries(
						routes.map(({ app, route }) => [nameOf(app), route]),
					),
				},
				disabledApplicationRoutes,
				availableLocales: localesOf(
					settings.AVAILABLE_LOCALES?.availableLocales,
				),
				isAthenaEnabled: productTraits().athena || apps.some(athena),
				platformBranding: platformBranding(),
				isDeveloperModeEnabled: await developerModeEnabled(),
				enabledFeatureFlags: [...enabledFlags],
			});
		}

		if (
			rest === "/user-settings/get-toggleable-feature-flags" &&
			method === "GET"
		) {
			const settings = await userSettingsOf(userId);
			return json(
				Object.values(featureFlags).map((flag) => ({
					...flag,
					enabled: settings.featureFlags?.[flag.flagId] ?? flag.userDefault,
				})),
			);
		}
		if (rest === "/user-settings/user-track-setting") {
			const userSettings = await userSettingsOf(userId);
			const request = ((await body()) as { userFacingTrack?: string }) ?? {};
			if (request.userFacingTrack) {
				userSettings.userFacingTrack = request.userFacingTrack;
				await saveUserSettings(userId, userSettings);
			}
			return json({
				configuredUserFacingTrack: userSettings.userFacingTrack ?? "STABLE",
				currentUserFacingTrack: userSettings.userFacingTrack ?? "STABLE",
			});
		}
		if (rest === "/user-settings/user-feature-flag-setting") {
			const userSettings = await userSettingsOf(userId);
			const request =
				((await body()) as {
					enabled?: boolean;
					flagId?: string;
					featureFlagId?: string;
				}) ?? {};
			const flagId = request.flagId ?? request.featureFlagId;
			if (flagId) {
				userSettings.featureFlags = {
					...(userSettings.featureFlags ?? {}),
					[flagId]: Boolean(request.enabled),
				};
				await saveUserSettings(userId, userSettings);
			}
			return json({ featureFlagSettings: userSettings.featureFlags ?? {} });
		}
		if (
			rest === "/user-settings/user-feature-flag-settings" &&
			method === "DELETE"
		) {
			const userSettings = await userSettingsOf(userId);
			await saveUserSettings(userId, { ...userSettings, featureFlags: {} });
			return json({ featureFlagSettings: {} });
		}
		if (rest.startsWith("/user-settings/"))
			return json({ settings: await userSettingsOf(userId) });

		if (rest === "/user-preferences/ping") return json("pong");
		if (rest === "/user-preferences/global/hasWritePermissions")
			return json(currentUser().isAdmin);
		if (rest.startsWith("/user-preferences")) {
			const isGlobal = rest.includes("/global");
			if (isGlobal && method !== "GET" && !currentUser().isAdmin)
				return json(
					{
						errorCode: "PERMISSION_DENIED",
						errorName: "Default:PermissionDenied",
						errorInstanceId: crypto.randomUUID(),
						parameters: {},
					},
					{ status: 403 },
				);
			if (method === "GET") {
				return json(
					isGlobal
						? preferences.global
						: (preferences.byUser[userId] ?? { tablePreferences: [] }),
				);
			}
			if (method === "DELETE") {
				if (isGlobal) preferences.global = { tablePreferences: [] };
				else preferences.byUser[userId] = { tablePreferences: [] };
				await savePreferences();
				return json({});
			}
			const next = {
				tablePreferences: [],
				...(((await body()) as object) ?? {}),
			};
			if (isGlobal) preferences.global = next;
			else preferences.byUser[userId] = next;
			await savePreferences();
			return json({});
		}

		if (rest === "/user-history/recently-viewed" && method === "GET") {
			const viewed = viewedOf(userId);
			const rows = [...viewed.entries()]
				.sort((a, b) => b[1].localeCompare(a[1]))
				.filter(([rid]) => resources.some((r) => r.rid === rid))
				.map(([rid, lastViewed]) => ({ rid, lastViewed }));
			return json(rows);
		}
		if (rest === "/user-history/batch/recently-viewed" && method === "POST") {
			const viewed = viewedOf(userId);
			const rids = (await body()) as unknown;
			for (const rid of Array.isArray(rids) ? rids : [])
				viewed.set(String(rid), new Date().toISOString());
			await saveViewed();
			return json({});
		}
		if (rest.startsWith("/user-history/recently-viewed/") && method === "POST") {
			const viewed = viewedOf(userId);
			viewed.set(
				decodeURIComponent(rest.slice("/user-history/recently-viewed/".length)),
				new Date().toISOString(),
			);
			await saveViewed();
			return json({});
		}

		return undefined;
	},
};

export default svc;
