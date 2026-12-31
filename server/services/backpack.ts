import { kvGet, kvSet } from "../db";
import { AccountError, getUser } from "../lib/accounts";
import { invalidArgument, permissionDenied } from "../lib/conjure";
import { administersUser } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

type Value = { type: string; [key: string]: unknown };
type Override = { preferenceId: string; value: Value | null };
type Overrides = {
	crossApp: Record<string, Value>;
	app: Record<string, Record<string, Value>>;
};
type Category = { id: string; preferences: string[] };
type PreferenceConfiguration = {
	levels: string[];
	field: Record<string, unknown>;
};
type StoredConfigurations = {
	crossAppCategories: Category[];
	crossAppPreferences: Record<string, PreferenceConfiguration>;
	appCategories: Record<string, Category[]>;
	appPreferences: Record<string, Record<string, PreferenceConfiguration>>;
};
type RuleSetting = {
	defaultValue?: Value | null;
	groupRules?: Array<{ groupId: string; value: Value | null }>;
};
type TestSubject =
	| { type: "userId"; userId: string }
	| { type: "groupId"; groupId: string }
	| { type: "groupIds"; groupIds: string[] };

const NAMESPACE = "backpack-overrides";
const CONFIG_NAMESPACE = "backpack-configurations";
const CONFIG_KEY = "default";
const DARK_MODE = "ca-dark-mode-id";
const DARK_MODE_VALUES = ["light", "dark", "system"];
const DEFAULT_LEVELS = ["USER"];

export const crossAppCategories: Category[] = [
	{
		id: "ca-date-time-category-id",
		preferences: ["ca-time-zone-id", "ca-hour-format-id"],
	},
	{ id: "ca-appearance-category-id", preferences: [DARK_MODE] },
];

const crossAppPreferences: Record<string, PreferenceConfiguration> = {
	"ca-time-zone-id": {
		levels: DEFAULT_LEVELS,
		field: { type: "timezone", timezone: { subfields: [] } },
	},
	"ca-hour-format-id": {
		levels: DEFAULT_LEVELS,
		field: {
			type: "enumeration",
			enumeration: { enumerations: ["12-hour", "24-hour"], subfields: [] },
		},
	},
	[DARK_MODE]: {
		levels: DEFAULT_LEVELS,
		field: {
			type: "enumeration",
			enumeration: { enumerations: DARK_MODE_VALUES, subfields: [] },
		},
	},
};

export const crossAppConfigurations = { preferences: crossAppPreferences };

const APP_DARK_MODE = "control-panel-dark-mode-id";

export const appCategories: Record<string, Category[]> = {
	"control-panel-app": [
		{
			id: "control-panel-appearance-category-id",
			preferences: [APP_DARK_MODE],
		},
	],
	"gotham-application-gaia": [
		{ id: "gaia-appearance-category-id", preferences: ["gaia-dark-mode-id"] },
	],
	"gotham-application-kairos": [
		{
			id: "kairos-appearance-category-id",
			preferences: ["kairos-dark-mode-id"],
		},
	],
	"gotham-application-stencil": [
		{
			id: "stencil-appearance-category-id",
			preferences: ["stencil-dark-mode-id"],
		},
	],
	"pack-demo-app": [
		{
			id: "pack-demo-app-appearance-category-id",
			preferences: ["pack-demo-app-dark-mode-id"],
		},
	],
};

const darkModeOverrideConfig = (): PreferenceConfiguration => ({
	levels: DEFAULT_LEVELS,
	field: { type: "overrides", overrides: { crossAppPreferenceId: DARK_MODE } },
});

export const appConfigurations: Record<
	string,
	Record<string, PreferenceConfiguration>
> = {
	"control-panel-app": { [APP_DARK_MODE]: darkModeOverrideConfig() },
	"gotham-application-gaia": { "gaia-dark-mode-id": darkModeOverrideConfig() },
	"gotham-application-kairos": {
		"kairos-dark-mode-id": darkModeOverrideConfig(),
	},
	"gotham-application-stencil": {
		"stencil-dark-mode-id": darkModeOverrideConfig(),
	},
	"pack-demo-app": { "pack-demo-app-dark-mode-id": darkModeOverrideConfig() },
};

export const loadConfigurations = async (): Promise<StoredConfigurations> => ({
	crossAppCategories,
	crossAppPreferences: crossAppConfigurations.preferences,
	appCategories,
	appPreferences: appConfigurations,
	...(await kvGet<Partial<StoredConfigurations>>(CONFIG_NAMESPACE, CONFIG_KEY)),
});

const load = async (userId = currentUser().id): Promise<Overrides> => {
	const stored = await kvGet<Partial<Overrides>>(NAMESPACE, userId);
	return { crossApp: stored?.crossApp ?? {}, app: stored?.app ?? {} };
};

export const storedColorSchemes = async () => {
	const data = await load();
	const result: Record<string, string> = {};
	const caValue = data.crossApp[DARK_MODE];
	if (
		caValue?.type === "string" &&
		DARK_MODE_VALUES.includes(caValue.string as string)
	)
		result.crossApp = caValue.string as string;

	const cpValue = data.app["control-panel-app"]?.[APP_DARK_MODE];
	if (
		cpValue?.type === "string" &&
		DARK_MODE_VALUES.includes(cpValue.string as string)
	)
		result.controlPanel = cpValue.string as string;

	return result;
};

const entries = (record: Record<string, Value>, ids?: string[]): Override[] =>
	Object.entries(record)
		.filter(([id]) => ids == null || ids.length === 0 || ids.includes(id))
		.map(([preferenceId, value]) => ({ preferenceId, value }));

const filterRecord = <T>(
	record: Record<string, T>,
	ids?: string[],
): Record<string, T> => {
	if (!Array.isArray(ids) || ids.length === 0) return record;
	return Object.fromEntries(
		Object.entries(record).filter(([id]) => ids.includes(id)),
	);
};

const isValue = (value: unknown): value is Value =>
	typeof value === "object" &&
	value !== null &&
	typeof (value as Value).type === "string";

const isDarkModeValue = (value: Value) =>
	value.type !== "string" || DARK_MODE_VALUES.includes(value.string as string);

const apply = (target: Record<string, Value>, incoming: Override[]) => {
	for (const entry of incoming) {
		if (!entry || typeof entry.preferenceId !== "string") continue;
		const { preferenceId, value } = entry;
		if (value == null) {
			delete target[preferenceId];
			continue;
		}
		if (!isValue(value)) continue;
		if (preferenceId === DARK_MODE || preferenceId.endsWith("-dark-mode-id")) {
			if (!isDarkModeValue(value)) {
				const error = new AccountError("Invalid dark mode value");
				error.name = "InvalidArgument";
				throw error;
			}
		}
		Object.defineProperty(target, preferenceId, { value, enumerable: true, writable: true, configurable: true });
	}
};

const applyOverridesPatch = (
	stored: Overrides,
	patch: { crossApp?: unknown; app?: unknown },
) => {
	apply(stored.crossApp, Array.isArray(patch.crossApp) ? patch.crossApp : []);
	if (
		patch.app != null &&
		typeof patch.app === "object" &&
		!Array.isArray(patch.app)
	) {
		for (const [appId, incoming] of Object.entries(patch.app)) {
			if (!Array.isArray(incoming)) continue;
			stored.app = { ...stored.app, [appId]: Object.hasOwn(stored.app, appId) ? stored.app[appId] : {} };
			apply(stored.app[appId], incoming);
		}
	}
};

const evaluateRuleScope = (
	level: "APP" | "CROSS_APP",
	scope: RuleSetting | undefined,
	groupIds: Set<string>,
) => {
	if (!scope) return undefined;
	const rules = Array.isArray(scope.groupRules) ? scope.groupRules : [];
	for (let index = 0; index < rules.length; index++) {
		const rule = rules[index];
		if (
			rule &&
			typeof rule.groupId === "string" &&
			groupIds.has(rule.groupId) &&
			rule.value != null
		) {
			return {
				source: {
					type: "groupRule",
					groupRule: { level, index, value: rule.value },
				},
			};
		}
	}
	if (scope.defaultValue != null) {
		return {
			source: {
				type: "defaultValue",
				defaultValue: { level, value: scope.defaultValue },
			},
		};
	}
	return undefined;
};

const svc: Service = {
	name: "backpack",
	prefix: "/backpack-rest/api",
	handle: async ({ path, method, body }) => {
		const rest = path.slice("/backpack-rest/api".length);

		if (
			rest === "/user-preferences/configurations/cross-app/categories" &&
			method === "GET"
		) {
			const configs = await loadConfigurations();
			return json({ categories: configs.crossAppCategories });
		}
		if (rest === "/user-preferences/configurations/cross-app/preferences") {
			const configs = await loadConfigurations();
			const ids =
				method === "POST"
					? ((await body()) as { preferenceIds?: string[] } | undefined)?.preferenceIds
					: undefined;
			return json({
				preferences: filterRecord(configs.crossAppPreferences, ids),
			});
		}
		if (rest === "/user-preferences/configurations/apps/categories") {
			const configs = await loadConfigurations();
			const appIds = ((await body()) as { appIds?: string[] })?.appIds ?? [];
			return json({
				categories: Object.fromEntries(
					appIds
						.filter((id) => configs.appCategories[id])
						.map((id) => [id, configs.appCategories[id]]),
				),
			});
		}
		if (rest === "/user-preferences/configurations/apps/preferences") {
			const configs = await loadConfigurations();
			const filters =
				((
					await body()
				) as { filters?: Record<string, { preferenceIds?: string[] }> })
					?.filters ?? {};
			return json({
				configurations: Object.fromEntries(
					Object.entries(filters)
						.filter(([id]) => configs.appPreferences[id])
						.map(([id, filter]) => [
							id,
							filterRecord(
							configs.appPreferences[id],
							method === "POST" ? filter?.preferenceIds : undefined,
						),
						]),
				),
			});
		}

		if (rest === "/user-preferences/overrides/cross-app") {
			const { crossApp } = await load();
			const ids = ((await body()) as { preferenceIds?: string[] } | undefined)
				?.preferenceIds;
			return json({ overrides: entries(crossApp, ids) });
		}

		if (rest === "/user-preferences/overrides/apps") {
			const { app } = await load();
			const filters = (((await body()) as {
				filters?: Array<{ appId: string; preferenceIds?: string[] }>;
			})?.filters ?? []) as Array<{ appId: string; preferenceIds?: string[] }>;
			const overrides: Record<string, Override[]> = {};
			for (const { appId, preferenceIds } of filters)
				overrides[appId] = entries(app[appId] ?? {}, preferenceIds);
			return json({ overrides });
		}

		const appOverrideMatch = rest.match(
			/^\/user-preferences\/overrides\/apps\/([^/]+)$/,
		);
		if (appOverrideMatch && method === "PUT") {
			const appId = decodeURIComponent(appOverrideMatch[1]);
			const stored = await load();
			const input = (await body()) ?? {};
			const incoming: Override[] = Array.isArray(input)
				? input
				: Array.isArray((input as { overrides?: Override[] }).overrides)
					? ((input as { overrides: Override[] }).overrides)
					: [];
			stored.app = { ...stored.app, [appId]: Object.hasOwn(stored.app, appId) ? stored.app[appId] : {} };
			try {
				apply(stored.app[appId], incoming);
			} catch (err) {
				if (err instanceof Error && err.name === "InvalidArgument")
					return invalidArgument();
				throw err;
			}
			await kvSet(NAMESPACE, currentUser().id, stored);
			return json({});
		}

		if (
			rest === "/user-preferences/overrides/on-behalf-of" &&
			method === "PUT"
		) {
			const input = ((await body()) ?? {}) as {
				userId?: unknown;
				overrides?: { crossApp?: Override[]; app?: Record<string, Override[]> };
				crossApp?: Override[];
				app?: Record<string, Override[]>;
			};
			const targetUserId =
				typeof input.userId === "string" && input.userId.trim().length > 0
					? input.userId.trim()
					: undefined;
			if (!targetUserId) return invalidArgument();
			if (
				targetUserId !== currentUser().id &&
				!administersUser(targetUserId)
			)
				return permissionDenied();
			const stored = await load(targetUserId);
			try {
				applyOverridesPatch(stored, input.overrides ?? input);
			} catch (err) {
				if (err instanceof Error && err.name === "InvalidArgument")
					return invalidArgument();
				throw err;
			}
			await kvSet(NAMESPACE, targetUserId, stored);
			return json({});
		}

		if (rest === "/user-preferences/overrides" && method === "PUT") {
			const stored = await load();
			const input = ((await body()) ?? {}) as {
				crossApp?: Override[];
				app?: Record<string, Override[]>;
			};
			try {
				applyOverridesPatch(stored, input);
			} catch (err) {
				if (err instanceof Error && err.name === "InvalidArgument")
					return invalidArgument();
				throw err;
			}
			await kvSet(NAMESPACE, currentUser().id, stored);
			return json({});
		}

		if (rest === "/user-preferences/evaluate") {
			const { crossApp, app } = await load();
			const { appId, preferenceIds = [] } = ((await body()) ?? {}) as {
				appId?: string;
				preferenceIds?: string[];
			};
			const values: Record<string, Value> = {};
			for (const id of preferenceIds) {
				const isAppDarkMode = id.endsWith("-dark-mode-id") && id !== DARK_MODE;
				const value =
					(appId == null ? undefined : app[appId]?.[id]) ??
					(isAppDarkMode ? crossApp[DARK_MODE] : crossApp[id]);
				if (value != null) values[id] = value;
			}
			return json({ values });
		}

		if (rest === "/user-preferences/test-evaluate" && method === "POST") {
			const { subject, preferences = [] } = ((await body()) ?? {}) as {
				subject?: TestSubject;
				preferences?: Array<{ app?: RuleSetting; crossApp?: RuleSetting }>;
			};
			const groupIds = new Set<string>();
			if (subject?.type === "userId" && typeof subject.userId === "string") {
				if (
					subject.userId !== currentUser().id &&
					!administersUser(subject.userId)
				)
					return permissionDenied();
				const user = await getUser(subject.userId);
				for (const g of user?.groups ?? []) groupIds.add(g);
			} else if (
				subject?.type === "groupId" &&
				typeof subject.groupId === "string"
			) {
				groupIds.add(subject.groupId);
			} else if (
				subject?.type === "groupIds" &&
				Array.isArray(subject.groupIds)
			) {
				for (const id of subject.groupIds) {
					if (typeof id === "string") groupIds.add(id);
				}
			}
			const results = (Array.isArray(preferences) ? preferences : []).map(
				(entry) =>
					evaluateRuleScope("APP", entry?.app, groupIds) ??
					evaluateRuleScope("CROSS_APP", entry?.crossApp, groupIds) ??
					{},
			);
			return json({ results });
		}

		return undefined;
	},
};

export default svc;
