import { pg } from "../db";

export const providerTypes = ["openai-compatible", "anthropic", "echo"] as const;
export type ProviderType = (typeof providerTypes)[number];

export type Provider = {
	id: string;
	name: string;
	type: ProviderType;
	baseUrl: string;
	apiKey: string | null;
	keyHint: string | null;
	models: string[];
	aliases?: Record<string, string>;
	createdAt: string;
	updatedAt: string;
};

export type CatalogModel = {
	rid: string;
	apiName: string;
	modelId: string;
	displayName: string;
	provider: Provider;
};

const defaultBaseUrl: Record<ProviderType, string> = {
	"openai-compatible": "https://api.openai.com/v1",
	anthropic: "https://api.anthropic.com",
	echo: "echo://local",
};

export const defaultBase = (type: ProviderType) => defaultBaseUrl[type];

let providers: Provider[] = [];

const envProvider = (
	id: string,
	type: ProviderType,
	baseUrl: string,
	apiKey: string | null,
	models: string[],
	aliases?: Record<string, string>,
): Provider => ({
	id,
	name: id,
	type,
	baseUrl,
	apiKey,
	keyHint: apiKey,
	models,
	aliases,
	createdAt: "1970-01-01T00:00:00.000Z",
	updatedAt: "1970-01-01T00:00:00.000Z",
});

const modelList = (value: string | undefined, fallback: string) =>
	(value || fallback)
		.split(",")
		.map((m) => m.trim())
		.filter(Boolean);

const modelAliases = (value: string | undefined) =>
	Object.fromEntries(
		(value ?? "").split(",").flatMap((entry) => {
			const [name, model, extra] = entry.split("=").map((part) => part.trim());
			return name && /^[A-Za-z][A-Za-z0-9_]*$/.test(name) && model && !extra
				? [[name, model]]
				: [];
		}),
	);

export const envProviders = (env = process.env): Provider[] => [
	...(env.FOSSANTIR_LLM_BASE_URL
		? [
				envProvider(
					"env",
					"openai-compatible",
					env.FOSSANTIR_LLM_BASE_URL,
					env.FOSSANTIR_LLM_API_KEY ? "env:FOSSANTIR_LLM_API_KEY" : null,
					modelList(env.FOSSANTIR_LLM_MODELS, "gpt-4o-mini"),
					modelAliases(env.FOSSANTIR_LLM_ALIASES),
				),
			]
		: []),
	...(env.FOSSANTIR_LLM_ECHO === "1"
		? [
				envProvider(
					"echo",
					"echo",
					defaultBaseUrl.echo,
					null,
					modelList(env.FOSSANTIR_LLM_ECHO_MODELS, "echo"),
				),
			]
		: []),
];

type Row = {
	id: string;
	name: string;
	type: ProviderType;
	base_url: string;
	api_key: string | null;
	key_hint: string | null;
	models: string[];
	created_at: Date;
	updated_at: Date;
};

const fromRow = (row: Row): Provider => ({
	id: row.id,
	name: row.name,
	type: row.type,
	baseUrl: row.base_url,
	apiKey: row.api_key,
	keyHint: row.key_hint,
	models: row.models,
	createdAt: row.created_at.toISOString(),
	updatedAt: row.updated_at.toISOString(),
});

export const loadProviders = async () => {
	const rows =
		(await pg`select * from llm_providers order by created_at`) as Row[];
	const stored = rows.map(fromRow);
	const ids = new Set(stored.map((p) => p.id));
	providers = [...stored, ...envProviders().filter((p) => !ids.has(p.id))];
	return providers;
};

export const listProviders = () => providers;

export const findProvider = (id: string) => providers.find((p) => p.id === id);

export const providerView = (provider: Provider) => ({
	id: provider.id,
	name: provider.name,
	type: provider.type,
	baseUrl: provider.baseUrl,
	hasKey: provider.apiKey !== null,
	keyHint: provider.keyHint,
	models: provider.models,
	createdAt: provider.createdAt,
	updatedAt: provider.updatedAt,
});

export const saveProvider = async (provider: Provider) => {
	await pg`insert into llm_providers (id, name, type, base_url, api_key, key_hint, models, created_at, updated_at)
		values (${provider.id}, ${provider.name}, ${provider.type}, ${provider.baseUrl}, ${provider.apiKey}, ${provider.keyHint}, ${pg.json(provider.models)}, ${provider.createdAt}, ${provider.updatedAt})
		on conflict (id) do update set name = excluded.name, type = excluded.type, base_url = excluded.base_url,
			api_key = excluded.api_key, key_hint = excluded.key_hint, models = excluded.models, updated_at = excluded.updated_at`;
	const index = providers.findIndex((p) => p.id === provider.id);
	if (index === -1) providers = [...providers, provider];
	else providers = providers.map((p) => (p.id === provider.id ? provider : p));
};

export const removeProvider = async (id: string) => {
	await pg`delete from llm_providers where id = ${id}`;
	providers = providers.filter((p) => p.id !== id);
};

export const keyHintOf = (key: string) => {
	if (key.startsWith("env:")) return key;
	const tail = key.slice(-4);
	return `${key.slice(0, 3)}…${tail}`;
};

export const resolveKey = (provider: Provider) => {
	const key = provider.apiKey;
	if (!key) return null;
	if (key.startsWith("env:")) return process.env[key.slice(4)] ?? null;
	return key;
};

const apiNameOf = (provider: Provider, modelId: string) =>
	`${provider.id}-${new Bun.CryptoHasher("sha1").update(modelId).digest("hex").slice(0, 10)}`;

export const catalog = (): CatalogModel[] =>
	providers.flatMap((provider) =>
		provider.models.map((modelId) => {
			const apiName = apiNameOf(provider, modelId);
			return {
				rid: `ri.language-model-service..language-model.${apiName}`,
				apiName,
				modelId,
				displayName: modelId,
				provider,
			};
		}),
	);

const capitalized = (word: string) =>
	`${word.charAt(0).toUpperCase()}${word.slice(1)}`;

export const wellKnownApiName = (modelId: string) => {
	const id = (modelId.toLowerCase().split("/").pop() ?? "").replace(/^(?:[a-z]+\.)?anthropic\./, "").replace(/-v\d+(?::\d+)?$/, "");
	const claude = id.match(
		/^claude-(?:(opus|sonnet|haiku)-(\d+)(?:[-.](\d))?|(\d+)(?:[-.](\d))?-(opus|sonnet|haiku))(?:-\d{8}|-latest)?$/,
	);
	if (claude) {
		const family = claude[1] ?? claude[6];
		const major = claude[2] ?? claude[4];
		const minor = claude[3] ?? claude[5];
		return `AnthropicClaude_${major}${minor && minor !== "0" ? `_${minor}` : ""}_${capitalized(family)}`;
	}
	const gpt = id.match(
		/^gpt-(\d+)(?:[.-](\d+))?(?:-(mini|codex|sol|terra|luna))?(?:-\d{4}-\d{2}-\d{2})?$/,
	);
	if (!gpt) return null;
	const variant = gpt[3];
	const suffix = !variant ? "" : variant === "mini" ? "_mini" : variant === "codex" ? (gpt[2] ? "_Codex" : "_codex") : `_${variant.toUpperCase()}`;
	return `GPT_${gpt[1]}${gpt[2] ? `_${gpt[2]}` : ""}${suffix}`;
};

export const aliasCatalog = (): CatalogModel[] => {
	const models = catalog();
	const taken = new Set(models.map((m) => m.apiName));
	const addAlias = (m: CatalogModel, apiName: string) => {
		if (taken.has(apiName)) return [];
		taken.add(apiName);
		return [{ ...m, apiName, rid: `ri.language-model-service..language-model.${apiName}` }];
	};
	return [
		...models.flatMap((m) =>
			Object.entries(m.provider.aliases ?? {}).flatMap(([name, id]) =>
				id === m.modelId ? addAlias(m, name) : [],
			),
		),
		...models.flatMap((m) => {
			const apiName = wellKnownApiName(m.modelId);
			return apiName ? addAlias(m, apiName) : [];
		}),
	];
};

export const findModel = (apiName: string) =>
	catalog().find((m) => m.apiName === apiName) ??
	aliasCatalog().find((m) => m.apiName === apiName);

export const slugOf = (name: string) =>
	name
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");

export const findModelByRid = (rid: string) =>
	catalog().find((m) => m.rid === rid) ??
	findModel(rid.slice(rid.lastIndexOf(".") + 1));
