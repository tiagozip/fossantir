import { kvGet, kvSet } from "../db";
import { invalidArgument, permissionDenied } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { embed, embeddingTarget } from "../lib/embeddings";
import {
	completionResponse,
	completionSyncResponse,
	streamText,
	unconfiguredModel,
} from "../lib/llm-completion";
import {
	aliasCatalog,
	type CatalogModel,
	catalog,
	findModel,
	findModelByRid,
	loadProviders,
	wellKnownApiName,
} from "../lib/llm-providers";
import builtInModels from "../lib/models-94.json";
import { getLlmUsageSummary, recordLlmUsage } from "../lib/llm-usage";
import { bucketConfig, consumeRateLimit } from "../lib/rate-limit";
import { byRid, org } from "../lib/store";
import { json, type Service } from "../router";

const prefix = "/language-model-service/api";
const maxEmbeddingTexts = 256;

const embeddingsRoute = async (
	input: { texts?: unknown; model?: unknown } | undefined,
) => {
	const texts = input?.texts;
	if (
		!Array.isArray(texts) ||
		texts.length === 0 ||
		texts.length > maxEmbeddingTexts ||
		!texts.every((text) => typeof text === "string")
	)
		return json(
			{
				errorCode: "INVALID_ARGUMENT",
				errorName: "LanguageModelService:InvalidRequest",
			},
			{ status: 400 },
		);
	const model = typeof input?.model === "string" ? input.model : undefined;
	const userId = currentUser().id || "anonymous";
	const decision = consumeRateLimit("llm", `user:${userId}`);
	if (!decision.allowed)
		return json(
			{
				errorCode: "RESOURCE_EXHAUSTED",
				errorName: "LanguageModelService:RateLimitsExceeded",
			},
			{
				status: 429,
				headers: { "retry-after": String(decision.retryAfterSeconds) },
			},
		);
	const target = embeddingTarget(model);
	try {
		const result = await embed(texts, model);
		await recordLlmUsage({
			userId,
			providerId: target.providerId,
			modelApiName: target.modelApiName,
			modelId: target.modelId,
			inputTokens: result.inputTokens,
			outputTokens: 0,
			status: "ok",
		});
		return json({
			model: target.modelId,
			dimensions: result.vectors[0]?.length ?? 0,
			embeddings: result.vectors.map((vector) => Array.from(vector)),
			usage: { inputTokens: result.inputTokens },
		});
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		await recordLlmUsage({
			userId,
			providerId: target.providerId,
			modelApiName: target.modelApiName,
			modelId: target.modelId,
			inputTokens: 0,
			outputTokens: 0,
			status: "error",
			error: message,
		});
		return json(
			{
				errorCode: "INTERNAL",
				errorName: "Default:Internal",
			},
			{ status: 502 },
		);
	}
};

const familyOf = (model: CatalogModel) =>
	model.provider.type === "anthropic" ? "ANTHROPIC_CLAUDE" : "GPT";
const inputTypeOf = (model: CatalogModel) =>
	model.provider.type === "anthropic" ? "CLAUDE_CHAT" : "GPT_CHAT_COMPLETION";
const creatorOf = (model: CatalogModel) =>
	model.provider.type === "anthropic" ? "ANTHROPIC" : "OPEN_SOURCE";

const legacyModels = () => {
	const userModels = catalog().map((m) => ({
		rid: m.rid,
		modelIdentifier: m.apiName,
		name: m.displayName,
		apiName: m.apiName,
		spec: { type: "native", native: { type: "hubModel", hubModel: {} } },
		modelFamily: "UNDEFINED",
		modelFamilies: [familyOf(m)],
		modelCreator: creatorOf(m),
		lifecycleStatus: "GA",
		lifecycleStatusV2: { type: "generallyAvailable", generallyAvailable: {} },
		inputSpec: {
			type: "completionInputType",
			completionInputType: [inputTypeOf(m)],
		},
		contextWindow: 200000,
		maxOutputTokens: 8192,
		trainingDate: {},
		modelPerformanceAttributes: {
			modelClass: "HEAVYWEIGHT",
			cost: "MEDIUM",
			speed: "MEDIUM",
		},
	}));
	return [...builtInModels.models, ...userModels];
};

type BuiltInModel = (typeof builtInModels.models)[number];

type V4Source = {
	rid: string;
	apiName: string;
	displayName: string;
	modelIdentifier: string;
	modelCreator: string;
	modelFamilies: string[];
	inputTypes: string[];
	contextWindow: number;
	maxOutputTokens: number;
	externalUrl: string | null;
	cutoffDate: string | null;
	performanceAttributes: {
		cost: string;
		modelClass: string;
		speed: string;
	} | null;
	palantirProvided: boolean;
};

const builtInToV4Source = (m: BuiltInModel): V4Source => ({
	rid: m.rid,
	apiName: m.apiName,
	displayName: m.name,
	modelIdentifier: m.modelIdentifier,
	modelCreator: m.modelCreator,
	modelFamilies: m.modelFamilies ?? [],
	inputTypes: m.inputSpec?.completionInputType ?? ["GENERIC_CHAT_COMPLETION"],
	contextWindow: m.contextWindow ?? 200000,
	maxOutputTokens: m.maxOutputTokens ?? 8192,
	externalUrl: m.externalUrl ?? null,
	cutoffDate: m.trainingDate?.cutoffDate ?? null,
	performanceAttributes: m.modelPerformanceAttributes
		? {
				cost: m.modelPerformanceAttributes.cost,
				modelClass: m.modelPerformanceAttributes.modelClass,
				speed: m.modelPerformanceAttributes.speed,
			}
		: null,
	palantirProvided: true,
});

const catalogToV4Source = (m: CatalogModel): V4Source => ({
	rid: m.rid,
	apiName: m.apiName,
	displayName: m.displayName,
	modelIdentifier: m.modelId,
	modelCreator: creatorOf(m),
	modelFamilies: [familyOf(m)],
	inputTypes: inputTypesOf(m),
	contextWindow: 200000,
	maxOutputTokens: 8192,
	externalUrl: null,
	cutoffDate: null,
	performanceAttributes: null,
	palantirProvided: false,
});

const v4Of = (m: V4Source) => ({
	__typename: "LanguageModelV4",
	rid: m.rid,
	displayName: m.displayName,
	name: m.displayName,
	modelCreator: m.modelCreator,
	originInfo: m.palantirProvided
		? {
				__typename: "PalantirProvidedLanguageModelV4Info",
				apiName: m.apiName,
				modelIdentifier: m.modelIdentifier,
				recommended: false,
			}
		: {
				__typename: "RegisteredLanguageModelInfo",
				rid: m.rid,
				apiName: m.apiName,
				displayIcon: null,
			},
	availability: {
		__typename: "LanguageModelAvailability",
		modelUnavailability: null,
	},
	resolvedDetails: {
		__typename: "ResolvedLanguageModelDetails",
		attributionRateLimit: { tpm: 1000000 },
		lifecycleStatus: { __typename: "LanguageModelLifecycleStatus_Active" },
		properties: {
			__typename: "CompletionLanguageModelProperties",
			contextWindow: m.contextWindow,
			maxOutputTokens: m.maxOutputTokens,
			externalUrl: m.externalUrl,
			trainingDate: m.cutoffDate ? { cutoffDate: m.cutoffDate } : null,
			performanceAttributes: m.performanceAttributes
				? {
						__typename: "LanguageModelPerformanceAttributes",
						...m.performanceAttributes,
					}
				: null,
		},
		resolvedOriginInfo: {
			__typename: "PalantirProvidedLanguageModelResolvedInfo",
			modelFamilies: m.modelFamilies,
		},
		modelSpecs: m.inputTypes.map((inputType) => ({
			inputType,
			modelSpec: {
				inputModalities: [{ __typename: "LanguageModelTextInputModality" }],
				capabilities: [
					{
						__typename: "LanguageModel_CompletionModeCapability",
						supportedCompletionModes: [
							{ __typename: "LanguageModelStreamingCompletionMode" },
						],
					},
				],
			},
		})),
	},
});

export const languageModelsV4 = (onlyConfigured = false) => {
	const models = catalog();
	const configured = new Map(
		onlyConfigured ? aliasCatalog().map((m) => [m.apiName, m]) : [],
	);
	return [
		...builtInModels.models.flatMap((m) => {
			if (!onlyConfigured) return [v4Of(builtInToV4Source(m))];
			const backing = configured.get(m.apiName);
			if (!backing) return [];
			if (wellKnownApiName(backing.modelId) === m.apiName)
				return [v4Of(builtInToV4Source(m))];
			return [v4Of({ ...catalogToV4Source(backing), palantirProvided: true })];
		}),
		...models.map((m) => v4Of(catalogToV4Source(m))),
	];
};

export const languageModelV4 = (rid: string) =>
	languageModelsV4().find((m) => m.rid === rid) ?? null;

const inputTypesOf = (model: CatalogModel) => [
	inputTypeOf(model),
	"GENERIC_CHAT_COMPLETION",
	"GENERIC_COMPLETION",
	"GENERIC_VISION_COMPLETION",
];

const functionRidOf = (model: CatalogModel) =>
	`ri.function-registry.main.function.${model.apiName}`;

const languageModelV2Of = (model: CatalogModel) => {
	const self = {
		__typename: "LanguageModelV2",
		rid: model.rid,
		apiName: model.apiName,
		name: model.displayName,
		modelIdentifier: model.modelId,
		displayName: model.displayName,
		info: { type: "registered", registered: { rid: model.rid } },
		modelSpecs: Object.fromEntries(inputTypesOf(model).map((type) => [type, {}])),
		modelCreator: creatorOf(model),
		modelVersion: "1",
		enabled: true,
		isImported: true,
		contextWindow: 200000,
		maxOutputTokens: 8192,
		externalUrl: null,
		trainingDate: {},
		lifecycleStatusV2: {
			__typename: "LanguageModelLifecycleStatus_Active",
		},
		inputSpec: {
			__typename: "LanguageModelInputSpec_Completion",
			inputTypes: inputTypesOf(model),
		},
		modelPerformanceAttributes: {
			modelClass: "HEAVYWEIGHT",
			cost: "MEDIUM",
			speed: "MEDIUM",
		},
		permissions: { canUse: true, canImport: true },
		userRateLimit: { tpm: 1000000, rpm: 1000 },
		resourceRateLimit: { tpm: 1000000, rpm: 1000 },
	};
	const ref = {
		__typename: "Function",
		rid: functionRidOf(model),
		apiName: model.apiName,
		displayName: model.displayName,
	};
	const version = {
		__typename: "FunctionVersion",
		version: "1.0.0",
		function: ref,
		contracts: [],
		locatorV2: {
			__typename: "FunctionLocator_LanguageModel",
			languageModel: self,
		},
	};
	const fn = { ...ref, latestVersion: version };
	return {
		...self,
		function: fn,
		functions: [fn],
		functionVersions: [version],
	};
};

export const languageModelsV2 = () =>
	[...catalog(), ...aliasCatalog()].map(languageModelV2Of);

export const languageModelV2 = (rid: string) =>
	languageModelsV2().find((m) => m.rid === rid) ?? null;

const attribution = { type: "user", user: {} };
const enrollmentForAttribution = (value: { enrollmentRid?: string; type?: string; project?: { projectRid?: string } } | undefined) => {
	const projectRid = value?.type === "project" ? value.project?.projectRid : undefined;
	return value?.enrollmentRid ?? (projectRid ? byRid(projectRid)?.organization : undefined) ?? org.rid;
};
const setting = <T>(key: string, fallback: T) =>
	kvGet<T>("model-management", key).then((value) => value ?? fallback);
const rateLimits = async (enrollmentRid: string, rids: string[] = []) => {
	const cfg = bucketConfig("llm");
	const config = await setting<{ enabled?: boolean }>(`enrollment:${enrollmentRid}:config`, {});
	const limit = { requestsPerMinute: config.enabled === false ? 0 : cfg.limit, windowMs: cfg.windowMs };
	const known = new Set(legacyModels().map((model) => model.rid));
	return { rateLimits: rids.length ? rids.filter((rid) => known.has(rid)).map((languageModelRid) => ({ languageModelRid, ...limit })) : [limit] };
};
const selectedRids = (input: unknown) => {
	const obj = (input ?? {}) as Record<string, unknown>;
	const rids = obj.rids ?? obj.languageModelRids ?? obj.modelRids;
	return Array.isArray(rids) ? rids.filter((rid): rid is string => typeof rid === "string") : [];
};
const availableModels = (rids?: string[]) => {
	const models = languageModelsV2();
	return rids ? models.filter((model) => rids.includes(model.rid)) : models;
};
const metadataOf = (model: ReturnType<typeof languageModelsV2>[number]) => ({
	rid: model.rid,
	apiName: model.apiName,
	name: model.name,
	modelCreator: model.modelCreator,
	inputSpec: model.inputSpec,
});

const enrollmentConfig = () => ({
	enrollmentRid: org.rid,
	enabled: true,
	aipEnablementStatus: "ENABLED",
	tier: "STANDARD",
	allowedFeatures: [],
	enabledModelFamilies: [...new Set(catalog().map(familyOf))],
	modelFamilyEnablementStatus: {},
});

type ConfigPatch = Record<string, unknown> & { type: string };
const isConfigPatch = (patch: unknown): patch is ConfigPatch => {
	const type = (patch as ConfigPatch | null)?.type;
	return typeof type === "string" && (patch as ConfigPatch)[type] !== undefined;
};

const svc: Service = {
	name: "language-model-service",
	prefix,
	handle: async ({ path, method, body }) => {
		const rest = path.slice(prefix.length);
		const enablement = /^\/config\/v1\/(?:enrollment\/([^/]+)\/)?enabled$/.exec(rest);
		if (enablement && (method === "GET" || (method === "POST" && !enablement[1]))) {
			const input = method === "POST" ? await body() : undefined;
			const attribution = input?.attribution ?? input;
			const projectRid = attribution?.type === "project" ? attribution.project?.projectRid : undefined;
			const enrollmentRid = enablement[1] ? decodeURIComponent(enablement[1]) : enrollmentForAttribution(attribution);
			await loadProviders();
			const config = await setting<{ enabled?: boolean }>(`enrollment:${enrollmentRid}:config`, {});
			return json(catalog().length > 0 && config.enabled !== false && (!projectRid || !!byRid(projectRid)));
		}

		const completion = rest.match(
			/^\/llm\/v3\/(registered\/)?completion\/([^/]+)(\/(stream|streamCompletionChunk))?$/,
		);
		if (completion && method === "PUT") {
			const apiName = decodeURIComponent(completion[2]);
			const isTextStream = completion[4] === "stream";
			const isChunkStream = completion[4] === "streamCompletionChunk";
			await loadProviders();
			const input = (await body()) as
				| { request?: Record<string, unknown> }
				| undefined;
			const request = input?.request ?? {};
			const model =
				(completion[1] ? findModelByRid(apiName) : findModel(apiName)) ??
				(!completion[1] && builtInModels.models.some((m) => m.apiName === apiName)
					? unconfiguredModel(apiName, request)
					: undefined);
			if (!model)
				return json(
					{
						errorCode: "NOT_FOUND",
						errorName: "LanguageModelService:LanguageModelNotFound",
					},
					{ status: 404 },
				);
			if (isChunkStream) return completionResponse(model, request);
			if (isTextStream) return streamText(model, request);
			return completionSyncResponse(model, request);
		}
		if (rest === "/embeddings/v1" && method === "POST")
			return embeddingsRoute(await body());
		if (!rest.startsWith("/model-management")) return undefined;
		const route = rest.slice("/model-management".length);
		await loadProviders();
		const enrollmentMatch = /^\/enrollment\/([^/]+)(?:\/(.*))?$/.exec(route);
		const enrollmentRid = enrollmentMatch ? decodeURIComponent(enrollmentMatch[1]) : undefined;
		const enrollmentKey = (suffix: string) => `enrollment:${enrollmentRid}:${suffix}`;
		const changesSettings =
			method === "PUT" &&
			(/^\/enrollment\/[^/]+\/(?:config|self-service-config|usage-attribution-config)$/.test(route) ||
				route.startsWith("/model-family-enablement/") ||
				route.startsWith("/feature-enablement/"));
		if (changesSettings && !currentUser().isAdmin) return permissionDenied();
		if (method === "PUT" && route === "/models/v2/availability/by-rids") {
			const rids = selectedRids(await body());
			const known = new Set([...builtInModels.models, ...availableModels()].map((m) => m.rid));
			return json({ availability: Object.fromEntries(rids.map((rid) => [rid, known.has(rid) ? "AVAILABLE" : "NOT_AVAILABLE"])) });
		}
		if (method === "PUT" && /^\/models\/v2(?:\/metadata)?(?:\/by-rids)?$/.test(route)) {
			const req = (await body()) as Record<string, unknown>;
			const byRids = route.endsWith("/by-rids");
			const metadata = route.includes("/metadata");
			const models = availableModels(byRids ? selectedRids(req) : undefined);
			const filter = req?.modelFilter as { type?: string } | undefined;
			const registered = !Array.isArray(req?.modelOrigins) || !req.modelOrigins.length || req.modelOrigins.includes("REGISTERED");
			const filtered = registered && filter?.type !== "backingResource" ? models : [];
			const values = metadata ? filtered.map(metadataOf) : filtered;
			if (byRids) return json({ models: Object.fromEntries(values.map((model) => [model.rid, model])) });
			const size = req?.pageSize ?? 100;
			const token = req?.pageToken ?? "0";
			if (typeof size !== "number" || !Number.isSafeInteger(size) || size < 1) return invalidArgument(undefined, { message: "pageSize must be a positive integer" });
			if (typeof token !== "string" || !/^(0|[1-9][0-9]*)$/.test(token) || !Number.isSafeInteger(Number(token))) return invalidArgument(undefined, { message: "pageToken must be a non-negative integer" });
			const offset = Number(token);
			const pageSize = Math.min(1000, size);
			return json({ models: values.slice(offset, offset + pageSize), nextPageToken: offset + pageSize < values.length ? String(offset + pageSize) : null });
		}
		if (enrollmentRid && method === "PUT" && enrollmentMatch?.[2] === "config") {
			const value = await body();
			const patches: unknown = value?.patches;
			if (patches !== undefined && !(Array.isArray(patches) && patches.every(isConfigPatch))) return invalidArgument();
			const config: Record<string, unknown> = Array.isArray(patches)
				? { ...await setting(enrollmentKey("config"), {}), ...Object.fromEntries(patches.map((patch: ConfigPatch) => [patch.type, patch[patch.type]])) }
				: value?.enrollmentConfig ?? value ?? {};
			await kvSet("model-management", enrollmentKey("config"), config);
			return json({ enrollmentConfig: { ...enrollmentConfig(), ...config, enrollmentRid } });
		}
		if (enrollmentRid && method === "PUT" && enrollmentMatch?.[2] === "self-service-config") {
			const value = (await body()) as Record<string, unknown>;
			const previous = await setting(enrollmentKey("config"), {});
			const config = { ...previous, ...(value?.enrollmentConfig ?? value ?? {}) };
			await kvSet("model-management", enrollmentKey("config"), config);
			return json({ enrollmentConfig: { ...enrollmentConfig(), ...config, enrollmentRid } });
		}
		if (enrollmentRid && enrollmentMatch?.[2] === "usage-attribution-config") {
			if (method === "PUT") await kvSet("model-management", enrollmentKey("attributions"), await body());
			return json(await setting(enrollmentKey("attributions"), { attributions: [] }));
		}
		if (method === "PUT" && route.startsWith("/model-family-enablement/")) {
			const parts = route.split("/");
			const key = `families:${decodeURIComponent(parts[2])}`;
			const families = await setting<string[]>(key, enrollmentConfig().enabledModelFamilies);
			const family = decodeURIComponent(parts[3] ?? "");
			const request = (await body()) as Record<string, unknown>;
			if (!family) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, { status: 400 });
			const enabled = request?.enabled !== false && request?.allowed !== false;
			const next = enabled ? [...new Set([...families, family])] : families.filter((item) => item !== family);
			await kvSet("model-management", key, next);
			return json({ modelFamilies: next });
		}
		if (method === "PUT" && route.startsWith("/feature-enablement/")) {
			const rid = decodeURIComponent(route.split("/")[2]);
			const request = await body();
			if (typeof request?.feature !== "string") return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, { status: 400 });
			const key = `enrollment:${rid}:config`;
			const config = await setting<{ allowedFeatures?: string[] }>(key, {});
			const features = config.allowedFeatures ?? [];
			const allowedFeatures = request.enabled === false || request.allowed === false ? features.filter((feature) => feature !== request.feature) : [...new Set([...features, request.feature])];
			await kvSet("model-management", key, { ...config, allowedFeatures });
			return json({ allowedFeatures });
		}
		if (route === "/model-families/enabled" && method === "POST") {
			const req = (await body()) as Record<string, unknown>;
			const rid = typeof req?.enrollmentRid === "string" ? req.enrollmentRid : org.rid;
			return json({ modelFamilies: await setting(`families:${rid}`, enrollmentConfig().enabledModelFamilies) });
		}
		if (route === "/function/versions" && method === "POST") {
			const req = (await body()) as Record<string, unknown>;
			const rids = selectedRids(req);
			return json({ versions: availableModels(rids.length ? rids : undefined).flatMap((model) => model.functionVersions) });
		}
		if (method === "POST" && /^\/rate-limit(?:s(?:\/v2|\/default-per-user)?|\/[^/]+)$/.test(route)) {
			const req = await body();
			const rids = route.startsWith("/rate-limit/") ? [decodeURIComponent(route.split("/")[2])] : selectedRids(req);
			const limits = await rateLimits(req?.enrollmentRid ?? enrollmentForAttribution(req?.attribution), rids);
			if (route.startsWith("/rate-limit/")) return json({ ...limits.rateLimits[0], tpm: limits.rateLimits[0] ? limits.rateLimits[0].requestsPerMinute * 1000 : 0 });
			return json(limits);
		}
		if (enrollmentRid && ((method === "GET" && enrollmentMatch?.[2] === "rate-limits") || (method === "POST" && enrollmentMatch?.[2] === "rate-limits/v2"))) {
			return json(await rateLimits(enrollmentRid, method === "POST" ? selectedRids(await body()) : []));
		}

		if (route === "/models" || route === "/models/view" || route === "/native-models") {
			return json({ models: legacyModels() });
		}

		if (route === "/models/identification") {
			return json({ models: legacyModels().map((m) => ({ rid: m.rid, apiName: m.apiName, modelIdentifier: m.modelIdentifier })) });
		}

		if (route === "/default-usage-attribution" || route === "/user-usage-attribution") {
			const config = await setting<{ defaultUsageAttribution?: unknown; userAttributions?: Record<string, unknown> }>(`enrollment:${org.rid}:attributions`, {});
			const fallback = config.defaultUsageAttribution ?? attribution;
			return json(route === "/user-usage-attribution" ? config.userAttributions?.[currentUser().id] ?? fallback : fallback);
		}

		if (route === "/usage") {
			const summary = getLlmUsageSummary();
			const user = currentUser();
			return json(
				user.isAdmin
					? summary
					: {
							byUser: {
								[user.id]: summary.byUser[user.id] ?? {
									requests: 0,
									errors: 0,
									inputTokens: 0,
									outputTokens: 0,
									lastUsedAt: null,
								},
							},
						},
			);
		}

		if (route.startsWith("/model-family-enablement/") && method === "GET")
			return json({ modelFamilies: await setting(`families:${decodeURIComponent(route.split("/")[2])}`, enrollmentConfig().enabledModelFamilies) });

		if (route.startsWith("/enrollment/")) {
			const tail = route.split("/").slice(3).join("/");
			if (tail === "") return json({ models: legacyModels(), enrollmentConfig: { ...enrollmentConfig(), ...await setting(enrollmentKey("config"), {}), enrollmentRid } });
			if (tail === "config" && method === "GET")
				return json({ enrollmentConfig: { ...enrollmentConfig(), ...await setting(enrollmentKey("config"), {}), enrollmentRid } });
			if (tail === "tier") return json((await setting<{ tier?: string }>(enrollmentKey("config"), {})).tier ?? "STANDARD");
			if (tail === "model-availability") {
				const config = await setting<{ enabled?: boolean }>(enrollmentKey("config"), {});
				return json({ availability: Object.fromEntries(legacyModels().map((m) => [m.rid, config.enabled === false ? "NOT_AVAILABLE" : "AVAILABLE"])) });
			}
		}

		return undefined;
	},
};

export default svc;
