import { aipSettings, setAipEnabled } from "../lib/aip-settings";
import { currentUser } from "../lib/current-user";
import {
	defaultBase,
	findProvider,
	keyHintOf,
	listProviders,
	type Provider,
	type ProviderType,
	providerTypes,
	providerView,
	removeProvider,
	resolveKey,
	saveProvider,
	slugOf,
} from "../lib/llm-providers";
import {
	isTrainingRunner,
	setTrainingRunner,
	trainingRunnerSettings,
} from "../lib/training-runner";
import { getLlmUsageSummary, resetLlmUsage } from "../lib/llm-usage";
import { checkRateLimit } from "../lib/rate-limit";
import { json, type Service } from "../router";

const prefix = "/fossantir/api/ai-models";
const envRef = /^env:[A-Za-z_][A-Za-z0-9_]*$/;

class Invalid extends Error {
	constructor(
		message: string,
		readonly status = 400,
	) {
		super(message);
	}
}

const string = (value: unknown) =>
	typeof value === "string" ? value.trim() : "";

const cleanBaseUrl = (type: ProviderType, value: unknown) => {
	if (type === "echo") return defaultBase(type);
	const raw = string(value) || defaultBase(type);
	try {
		const url = new URL(raw);
		if (url.protocol !== "http:" && url.protocol !== "https:")
			throw new Error();
		if (url.password)
			throw new Invalid("put keys in the api key field, not in the base url");
		return raw.replace(/\/+$/, "");
	} catch (error) {
		if (error instanceof Invalid) throw error;
		throw new Invalid(
			"base url must be an http or https url, for example https://api.openai.com/v1",
		);
	}
};

const cleanKey = (value: unknown) => {
	const key = string(value);
	if (!key) return null;
	if (key.startsWith("env:") && !envRef.test(key))
		throw new Invalid("env key references look like env:OPENAI_API_KEY");
	return key;
};

const cleanModels = (value: unknown) => {
	if (!Array.isArray(value)) return [];
	const ids = value.map(string).filter(Boolean);
	return [...new Set(ids)];
};

const cleanType = (value: unknown): ProviderType => {
	const type = string(value) as ProviderType;
	if (!providerTypes.includes(type))
		throw new Invalid(`type must be one of ${providerTypes.join(", ")}`);
	return type;
};

const find = (id: string) => {
	const provider = findProvider(decodeURIComponent(id));
	if (!provider) throw new Invalid("provider not found", 404);
	return provider;
};

const upstreamHeaders = (provider: Provider) => {
	const key = resolveKey(provider);
	if (provider.type === "anthropic")
		return {
			"anthropic-version": "2023-06-01",
			...(key ? { "x-api-key": key } : {}),
		};
	return key ? { authorization: `Bearer ${key}` } : {};
};

export const fetchModelIds = async (provider: Provider) => {
	const path = provider.type === "anthropic" ? "/v1/models" : "/models";
	const response = await fetch(`${provider.baseUrl}${path}`, {
		headers: upstreamHeaders(provider),
	}).catch(() => null);
	if (!response) throw new Invalid(`could not reach ${provider.baseUrl}`, 502);
	if (!response.ok)
		throw new Invalid(
			`provider answered ${response.status} to GET /models`,
			502,
		);
	const payload = (await response.json().catch(() => null)) as {
		data?: { id?: unknown }[];
	} | null;
	const ids = (payload?.data ?? [])
		.map((item) => string(item.id))
		.filter(Boolean);
	return [...new Set(ids)].sort();
};

const create = async (req: Record<string, unknown>) => {
	const name = string(req.name);
	const id = slugOf(name);
	if (!id) throw new Invalid("name is required");
	if (findProvider(id))
		throw new Invalid(`a provider named ${name} already exists`, 409);
	const type = cleanType(req.type);
	const key = cleanKey(req.apiKey);
	const now = new Date().toISOString();
	const provider: Provider = {
		id,
		name,
		type,
		baseUrl: cleanBaseUrl(type, req.baseUrl),
		apiKey: key,
		keyHint: key ? keyHintOf(key) : null,
		models: cleanModels(req.models),
		createdAt: now,
		updatedAt: now,
	};
	await saveProvider(provider);
	return providerView(provider);
};

const update = async (provider: Provider, req: Record<string, unknown>) => {
	const name = string(req.name) || provider.name;
	const type = req.type === undefined ? provider.type : cleanType(req.type);
	const baseUrl = cleanBaseUrl(
		type,
		req.baseUrl === undefined ? provider.baseUrl : req.baseUrl,
	);
	const replaceKey = req.apiKey !== undefined;
	const key = replaceKey ? cleanKey(req.apiKey) : provider.apiKey;
	const updated: Provider = {
		...provider,
		name,
		type,
		baseUrl,
		apiKey: key,
		keyHint: replaceKey && key ? keyHintOf(key) : key ? provider.keyHint : null,
		models:
			req.models === undefined ? provider.models : cleanModels(req.models),
		updatedAt: new Date().toISOString(),
	};
	await saveProvider(updated);
	return providerView(updated);
};

const api: Service = {
	name: "fossantir-ai-models",
	prefix,
	handle: async ({ req, path, method, body }) => {
		if (!currentUser().isAdmin)
			return json({ error: "only admins can call this api" }, { status: 403 });
		const seg = path.slice(prefix.length).split("/").filter(Boolean);
		try {
			if (!seg.length && method === "GET")
				return json(listProviders().map(providerView));
			if (!seg.length && method === "POST")
				return json(await create(await body()), { status: 201 });
			if (seg.length === 1 && seg[0] === "usage") {
				if (method === "GET") return json(getLlmUsageSummary());
				if (method === "DELETE") {
					await resetLlmUsage();
					return json({ ok: true });
				}
			}
			if (seg.length === 1 && seg[0] === "settings") {
				if (method === "GET") return json(await aipSettings());
				if (method === "PUT") {
					const reqBody = (await body()) as { enabled?: unknown };
					if (typeof reqBody?.enabled !== "boolean")
						throw new Invalid("enabled must be true or false");
					return json(await setAipEnabled(reqBody.enabled));
				}
			}
			if (seg.length === 1 && seg[0] === "training-runner") {
				if (method === "GET") return json(await trainingRunnerSettings());
				if (method === "PUT") {
					const req = (await body()) as { runner?: unknown };
					if (!isTrainingRunner(req?.runner))
						throw new Invalid("runner must be one of local, modal or beam");
					return json(await setTrainingRunner(req.runner));
				}
			}
			if (!seg.length) return json({ error: "not found" }, { status: 404 });
			const provider = find(seg[0]);
			if (seg.length === 1 && method === "GET")
				return json(providerView(provider));
			if (seg.length === 1 && method === "PUT")
				return json(await update(provider, await body()));
			if (seg.length === 1 && method === "DELETE") {
				await removeProvider(provider.id);
				return json({ ok: true });
			}
			if (seg[1] === "models" && method === "POST") {
				const limited = checkRateLimit(
					"llm",
					req,
					"rate limit exceeded for model discovery",
				);
				if (limited) return limited;
				return json({ models: await fetchModelIds(provider) });
			}
		} catch (e) {
			if (e instanceof Invalid)
				return json({ error: e.message }, { status: e.status });
			return json({ error: "could not save the provider" }, { status: 500 });
		}
		return json({ error: "not found" }, { status: 404 });
	},
};

export default api;
