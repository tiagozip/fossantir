import { kvGet, kvWriter } from "../db";
import { org } from "./store";

export type Setting = { type: string } & Record<string, unknown>;

export type PendingSetting = {
	rid: string;
	organizationRid: string;
	kind: string;
	request: Record<string, unknown>;
	createdBy: string;
	createdAt: string;
};

type Persisted = {
	pending?: Record<string, PendingSetting>;
	scopes: Record<string, Record<string, Setting>>;
	groups: Record<string, Record<string, unknown>>;
};

export const enrollmentRid = "ri.control-panel.main.enrollment.fossantir";

const persisted = (await kvGet<Persisted>("workspace-settings", "state")) ?? {
	scopes: {},
	groups: {},
};

export const save = kvWriter("workspace-settings", "state", () => persisted);

export const readSettings = async () =>
	(await kvGet<Persisted>("workspace-settings", "state")) ?? persisted;

export const scopeKey = (kind: "org" | "enrollment", rid: string) =>
	`${kind}:${rid}`;

export const scopeSettings = (key: string) => {
	persisted.scopes[key] ??= {};
	return persisted.scopes[key];
};

export const pendingSettings = () => {
	persisted.pending ??= {};
	return persisted.pending;
};

export const groupSettings = (rid: string) => {
	persisted.groups[rid] ??= {};
	return persisted.groups[rid];
};

export const imageTypes = [
	"image/svg+xml",
	"image/png",
	"image/jpeg",
	"image/gif",
];

const maxImageBytes = 512 * 1024;
const imageSettings = new Set([
	"platformFavicon",
	"platformLogoSmall",
	"platformLogo",
	"platformLogoLarge",
]);

const dataUrl = /^data:([a-z]+\/[a-z+]+);base64,([A-Za-z0-9+/]+={0,2})$/;

export const parseImage = (value: unknown) => {
	if (typeof value !== "string") return undefined;
	const match = dataUrl.exec(value);
	if (!match || !imageTypes.includes(match[1])) return undefined;
	const bytes = Buffer.from(match[2], "base64");
	if (bytes.length === 0 || bytes.length > maxImageBytes) return undefined;
	return { type: match[1], bytes };
};

export const validSetting = (setting: Setting) => {
	if (imageSettings.has(setting.type))
		return parseImage(setting[setting.type]) !== undefined;
	if (setting.type === "platformTitle")
		return (
			typeof setting.platformTitle === "string" &&
			setting.platformTitle.length > 0 &&
			setting.platformTitle.length <= 100
		);
	return true;
};

const effective = (name: string, field: string) => {
	const value =
		persisted.scopes[scopeKey("org", org.rid)]?.[name]?.[field] ??
		persisted.scopes[scopeKey("enrollment", enrollmentRid)]?.[name]?.[field];
	return typeof value === "string" ? value : null;
};

export const platformBranding = () => ({
	favicon: effective("PLATFORM_FAVICON", "platformFavicon"),
	largeLogo: effective("PLATFORM_LOGO_LARGE", "platformLogoLarge"),
	mediumLogo: effective("PLATFORM_LOGO", "platformLogo"),
	smallLogo: effective("PLATFORM_LOGO_SMALL", "platformLogoSmall"),
	platformTitle: effective("PLATFORM_TITLE", "platformTitle"),
});

const footerKey = "FOSSANTIR_LOGIN_CREDIT";
const connectionPathLimitsKey = "FOSSANTIR_CONNECTION_PATH_LIMITS";
export const defaultFooterText =
	"This is a self-hosted [fossantir](https://github.com/tiagozip/fossantir) instance";

export const loginFooter = () => {
	const stored = scopeSettings(scopeKey("enrollment", enrollmentRid))[
		footerKey
	];
	return {
		show: stored?.show !== false,
		text: typeof stored?.text === "string" ? stored.text : defaultFooterText,
	};
};

export const setLoginFooter = async (show: boolean, text: string) => {
	scopeSettings(scopeKey("enrollment", enrollmentRid))[footerKey] = {
		type: "fossantirLoginCredit",
		show,
		text,
	};
	await save();
};

export const connectionPathLimits = (): Record<string, string[]> => {
	const stored = scopeSettings(scopeKey("enrollment", enrollmentRid))[
		connectionPathLimitsKey
	]?.limits;
	if (!stored || typeof stored !== "object" || Array.isArray(stored)) return {};
	return Object.fromEntries(
		Object.entries(stored as Record<string, unknown>).map(([k, v]) => [
			k,
			Array.isArray(v)
				? v
						.filter((item): item is string => typeof item === "string")
						.map((item) => item.trim())
						.filter(Boolean)
				: [],
		]),
	);
};

export const userConnectionPathPrefixes = (userId: string): string[] | null => {
	const limits = connectionPathLimits();
	if (Array.isArray(limits[userId])) return limits[userId];
	if (Array.isArray(limits["*"])) return limits["*"];
	const envRoots = (process.env.FOSSANTIR_CONNECTION_ALLOWED_PATHS ?? "")
		.split(":")
		.map((part) => part.trim())
		.filter(Boolean);
	if (envRoots.length > 0) return envRoots;
	return null;
};

export const setUserConnectionPathPrefixes = async (
	userId: string,
	prefixes: string[] | null,
) => {
	const current = { ...connectionPathLimits() };
	if (prefixes === null) delete current[userId];
	else current[userId] = prefixes;
	scopeSettings(scopeKey("enrollment", enrollmentRid))[
		connectionPathLimitsKey
	] = {
		type: "fossantirConnectionPathLimits",
		limits: current,
	};
	await save();
};

export const loginLogo = () => {
	const { mediumLogo, smallLogo, largeLogo } = platformBranding();
	return [mediumLogo, smallLogo, largeLogo]
		.map(parseImage)
		.find((image) => image !== undefined);
};
