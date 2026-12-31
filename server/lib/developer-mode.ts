import { kvGet, kvSet } from "../db";
import { currentUser, userContext } from "./current-user";

type Overrides = {
	endpointOverrides: Record<
		string,
		{ value: { type: string; url?: string }; isEnabled: boolean }
	>;
	featureFlagOverrides: Record<string, { isEnabled: boolean }>;
	previewSettingOverrides: Record<
		string,
		{ jsonContent: string; isEnabled: boolean }
	>;
};

type Session = {
	metadata: unknown;
	manifestV1?: { assetConfigurationRoles?: unknown[] };
	manifestV3?: { assetConfigurations?: unknown[] };
	lastUsed: number;
};

type State = {
	enabled: boolean;
	activeSessionId?: string;
	overrides: Overrides;
	sessions: Record<string, Session>;
	localhost?: {
		previewManifestUrl: string;
		previewManifestHash: string;
		manifestV1?: unknown;
		manifestV3?: unknown;
	};
};

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const LOCALHOST = "LOCALHOST";
const emptyOverrides = (): Overrides => ({
	endpointOverrides: {},
	featureFlagOverrides: {},
	previewSettingOverrides: {},
});

const states = new Map<string, State>();

export const developerModePermitted = () => {
	const setting = process.env.FOSSANTIR_DEVELOPER_MODE || "1";
	return setting === "1" && userContext.getStore()?.isAdmin === true;
};

const stateOf = async (userId: string) => {
	const cached = states.get(userId);
	if (cached) return cached;
	const stored = await kvGet<Partial<State>>("developer-mode", userId);
	const state: State = {
		enabled: stored?.enabled ?? false,
		activeSessionId: stored?.activeSessionId,
		overrides: { ...emptyOverrides(), ...stored?.overrides },
		sessions: stored?.sessions ?? {},
		localhost: stored?.localhost,
	};
	states.set(userId, state);
	return state;
};

const save = (userId: string, state: State) =>
	kvSet("developer-mode", userId, state);

const prune = (state: State) => {
	const cutoff = Date.now() - SESSION_TTL_MS;
	for (const [id, session] of Object.entries(state.sessions))
		if (session.lastUsed < cutoff && id !== state.activeSessionId)
			delete state.sessions[id];
};

export const developerModeEnabled = async () =>
	developerModePermitted() && (await stateOf(currentUser().id)).enabled;

export const setDeveloperModeEnabled = async (enabled: boolean) => {
	const userId = currentUser().id;
	const state = await stateOf(userId);
	state.enabled = enabled;
	await save(userId, state);
};

export const previewMetadata = async () => {
	const state = await stateOf(currentUser().id);
	prune(state);
	return {
		previewOverrides: state.overrides,
		sessionIdToPreviewMetadata: Object.fromEntries(
			Object.entries(state.sessions).map(([id, session]) => [
				id,
				session.metadata,
			]),
		),
		...(state.localhost
			? {
					localhostPreviewMetadata: {
						previewManifestUrl: state.localhost.previewManifestUrl,
						previewManifestHash: state.localhost.previewManifestHash,
					},
				}
			: {}),
	};
};

export const previewManifest = async (sessionId: string) => {
	const state = await stateOf(currentUser().id);
	const session = state.sessions[sessionId];
	const localhost = sessionId === LOCALHOST ? state.localhost : undefined;
	const v1 = (session?.manifestV1 ?? localhost?.manifestV1) as
		| Session["manifestV1"]
		| undefined;
	const v3 = (session?.manifestV3 ?? localhost?.manifestV3) as
		| Session["manifestV3"]
		| undefined;
	return {
		assetConfigurationRoles: v1?.assetConfigurationRoles ?? [],
		assetConfigurationsV3: v3?.assetConfigurations ?? [],
		previewOverrides: state.overrides,
	};
};

export const putPreviewOverrides = async (partial: Partial<Overrides>) => {
	const userId = currentUser().id;
	const state = await stateOf(userId);
	state.overrides = { ...state.overrides, ...partial };
	await save(userId, state);
};

const randomId = () => crypto.randomUUID();

export const putCommitPreview = async (request: {
	previewManifestV1?: Session["manifestV1"];
	previewManifestV3?: Session["manifestV3"];
	previewMetadata?: unknown;
}) => {
	const userId = currentUser().id;
	const state = await stateOf(userId);
	const id = randomId();
	state.sessions[id] = {
		metadata: request.previewMetadata ?? {},
		manifestV1: request.previewManifestV1,
		manifestV3: request.previewManifestV3,
		lastUsed: Date.now(),
	};
	state.activeSessionId = id;
	prune(state);
	await save(userId, state);
	return id;
};

export const putLocalhostPreview = async (request: {
	previewManifestV1?: unknown;
	previewManifestV3?: unknown;
	metadata?: { previewManifestUrl?: string; previewManifestHash?: string };
}) => {
	const userId = currentUser().id;
	const state = await stateOf(userId);
	state.localhost = {
		previewManifestUrl: request.metadata?.previewManifestUrl ?? "",
		previewManifestHash: request.metadata?.previewManifestHash ?? "",
		manifestV1: request.previewManifestV1,
		manifestV3: request.previewManifestV3,
	};
	state.activeSessionId = LOCALHOST;
	await save(userId, state);
};

export const putActivePreviewSession = async (request: {
	previewSessionId?: {
		type?: string;
		staticPreviewSessionId?: string;
		uniquePreviewSessionId?: string;
	};
}) => {
	const userId = currentUser().id;
	const state = await stateOf(userId);
	const wanted = request.previewSessionId;
	const id =
		wanted?.type === "uniquePreviewSessionId"
			? wanted.uniquePreviewSessionId
			: wanted?.staticPreviewSessionId;
	if (id === "NO_ASSET_OVERRIDES" || !id) {
		state.activeSessionId = undefined;
	} else if (id === LOCALHOST || state.sessions[id]) {
		state.activeSessionId = id;
		if (state.sessions[id]) state.sessions[id].lastUsed = Date.now();
	}
	await save(userId, state);
};

const decodeAttribute = (value: string) =>
	value
		.replaceAll("&quot;", '"')
		.replaceAll("&#39;", "'")
		.replaceAll("&lt;", "<")
		.replaceAll("&gt;", ">")
		.replaceAll("&amp;", "&");

const encodeAttribute = (value: string) =>
	value.replaceAll("&", "&amp;").replaceAll('"', "&quot;");

const parseJson = (text: string) => {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
};

export const applyDeveloperMode = async (html: string) => {
	if (!developerModePermitted()) return html;
	const state = await stateOf(currentUser().id);
	if (!state.enabled) return html;
	let out = html.replace(
		"&quot;isDeveloperModeEnabled&quot;:false",
		"&quot;isDeveloperModeEnabled&quot;:true",
	);
	const { endpointOverrides, featureFlagOverrides, previewSettingOverrides } =
		state.overrides;
	out = out.replace(
		/(<meta name="x-workspace-page-environment-data" content=")([^"]+)(")/,
		(match, head, content, tail) => {
			const config = parseJson(decodeAttribute(content));
			if (!config) return match;
			if (Array.isArray(config.enabledFeatureFlags)) {
				const flags = new Set<string>(config.enabledFeatureFlags);
				for (const [flagId, override] of Object.entries(featureFlagOverrides)) {
					if (override.isEnabled) flags.add(flagId);
					else flags.delete(flagId);
				}
				config.enabledFeatureFlags = [...flags];
			}
			for (const [key, override] of Object.entries(endpointOverrides)) {
				if (!override.isEnabled || override.value.type !== "url") continue;
				if (!override.value.url) continue;
				config.endpoints = { ...config.endpoints, [key]: override.value.url };
			}
			for (const [key, override] of Object.entries(previewSettingOverrides)) {
				if (!override.isEnabled) continue;
				const parsed = parseJson(override.jsonContent);
				if (parsed === undefined) continue;
				config.settings = { ...config.settings, [key]: parsed };
			}
			return `${head}${encodeAttribute(JSON.stringify(config))}${tail}`;
		},
	);
	const sessionId = state.activeSessionId;
	if (sessionId)
		out = out.replace(
			/<\/head>/i,
			`<meta name="preview-session-id" content="${encodeAttribute(sessionId)}" /></head>`,
		);
	return out;
};
