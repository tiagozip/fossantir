import {
	catalog,
	listProviders,
	type Provider,
	resolveKey,
} from "./llm-providers";
import { persistentMap } from "./persistent-state";

export const EMBEDDING_DIMENSIONS = 384;
export const LOCAL_EMBEDDING_MODEL = "local-hashing-384";

const embeddingModelPattern = /embed/i;

const STOPWORDS = new Set([
	"a",
	"an",
	"and",
	"are",
	"be",
	"can",
	"do",
	"does",
	"for",
	"how",
	"i",
	"in",
	"is",
	"it",
	"me",
	"my",
	"of",
	"on",
	"or",
	"our",
	"the",
	"this",
	"to",
	"what",
	"when",
	"where",
	"which",
	"who",
	"why",
	"with",
	"you",
	"your",
]);

const tokenize = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

const fnv1a = (text: string, seed: number) => {
	let hash = 0x811c9dc5 ^ seed;
	for (let i = 0; i < text.length; i += 1) {
		hash ^= text.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193);
	}
	return hash >>> 0;
};

const featuresOf = (word: string) => {
	const padded = `#${word}#`;
	const grams = Array.from({ length: padded.length - 2 }, (_, i) =>
		padded.slice(i, i + 3),
	);
	return [
		{ feature: word, weight: 1 },
		...grams.map((feature) => ({ feature, weight: 0.5 })),
	];
};

const normalise = (vector: Float32Array) => {
	let sum = 0;
	for (const value of vector) sum += value * value;
	const norm = Math.sqrt(sum);
	if (norm === 0) return vector;
	for (let i = 0; i < vector.length; i += 1) vector[i] /= norm;
	return vector;
};

const hashVector = (text: string) => {
	const vector = new Float32Array(EMBEDDING_DIMENSIONS);
	for (const word of tokenize(text).filter((token) => !STOPWORDS.has(token)))
		for (const { feature, weight } of featuresOf(word)) {
			const bucket = fnv1a(feature, 0) % EMBEDDING_DIMENSIONS;
			const sign = (fnv1a(feature, 0x9e3779b9) & 1) === 1 ? 1 : -1;
			vector[bucket] += sign * weight;
		}
	return normalise(vector);
};

const remoteTargetOf = (model?: string) =>
	listProviders()
		.filter((provider) => provider.type === "openai-compatible")
		.flatMap((provider) =>
			provider.models
				.filter((modelId) =>
					model === undefined
						? embeddingModelPattern.test(modelId)
						: modelId === model,
				)
				.map((modelId) => ({ provider, modelId })),
		)
		.at(0);

export type EmbeddingTarget = {
	providerId: string;
	modelId: string;
	modelApiName: string;
};

export const embeddingTarget = (model?: string): EmbeddingTarget => {
	const found = remoteTargetOf(model);
	if (!found)
		return {
			providerId: "local",
			modelId: LOCAL_EMBEDDING_MODEL,
			modelApiName: LOCAL_EMBEDDING_MODEL,
		};
	const apiName =
		catalog().find(
			(m) => m.provider.id === found.provider.id && m.modelId === found.modelId,
		)?.apiName ?? found.modelId;
	return {
		providerId: found.provider.id,
		modelId: found.modelId,
		modelApiName: apiName,
	};
};

const remoteEmbed = async (provider: Provider, modelId: string, texts: string[]) => {
	const key = resolveKey(provider);
	const response = await fetch(
		`${provider.baseUrl.replace(/\/+$/, "")}/embeddings`,
		{
			method: "POST",
			headers: {
				"content-type": "application/json",
				...(key ? { authorization: `Bearer ${key}` } : {}),
			},
			body: JSON.stringify({ model: modelId, input: texts }),
		},
	);
	if (!response.ok)
		throw new Error(
			`embedding provider ${provider.name} answered ${response.status}`,
		);
	const data = (await response.json()) as {
		data: { index: number; embedding: number[] }[];
		usage?: { prompt_tokens?: number };
	};
	const rows = [...data.data].sort((a, b) => a.index - b.index);
	if (rows.length !== texts.length)
		throw new Error(
			`embedding provider ${provider.name} returned ${rows.length} vectors for ${texts.length} texts`,
		);
	return {
		vectors: rows.map((row) => normalise(Float32Array.from(row.embedding))),
		inputTokens: data.usage?.prompt_tokens ?? 0,
	};
};

export const embed = async (texts: string[], model?: string) => {
	const found = remoteTargetOf(model);
	if (found) return remoteEmbed(found.provider, found.modelId, texts);
	return {
		vectors: texts.map(hashVector),
		inputTokens: texts.reduce((sum, text) => sum + tokenize(text).length, 0),
	};
};

export type VectorMetadata = Record<string, string | number | boolean | null>;

export type VectorMatch = {
	id: string;
	score: number;
	metadata: VectorMetadata;
};

type StoredVector = {
	vector: string;
	metadata: VectorMetadata;
};

const encode = (vector: Float32Array) =>
	Buffer.from(
		vector.buffer,
		vector.byteOffset,
		vector.byteLength,
	).toString("base64");

const decode = (text: string) => {
	const bytes = Buffer.from(text, "base64");
	return new Float32Array(
		bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
	);
};

const matchesFilter = (metadata: VectorMetadata, filter: VectorMetadata) =>
	Object.entries(filter).every(([key, value]) => metadata[key] === value);

export class VectorIndex {
	readonly #stored: Map<string, StoredVector>;
	readonly #save: () => Promise<unknown>;
	readonly #vectors = new Map<string, Float32Array>();

	private constructor(stored: Map<string, StoredVector>, save: () => Promise<unknown>) {
		this.#stored = stored;
		this.#save = save;
	}

	static async open(namespace: string, key: string) {
		const { map, save } = await persistentMap<string, StoredVector>(namespace, key);
		const index = new VectorIndex(map, save);
		for (const [id, row] of map) index.#vectors.set(id, decode(row.vector));
		return index;
	}

	get size() {
		return this.#stored.size;
	}

	get dimensions() {
		return this.#vectors.values().next().value?.length ?? 0;
	}

	async upsert(id: string, vector: ArrayLike<number>, metadata: VectorMetadata = {}) {
		const normalised = normalise(Float32Array.from(vector));
		if (this.size > 0 && normalised.length !== this.dimensions)
			throw new Error(
				`vector has ${normalised.length} dimensions, index holds ${this.dimensions}`,
			);
		this.#stored.set(id, { vector: encode(normalised), metadata });
		this.#vectors.set(id, normalised);
		await this.#save();
	}

	async delete(id: string) {
		const removed = this.#stored.delete(id);
		this.#vectors.delete(id);
		if (removed) await this.#save();
		return removed;
	}

	topK(query: ArrayLike<number>, k = 5, filter: VectorMetadata = {}): VectorMatch[] {
		const normalised = normalise(Float32Array.from(query));
		if (this.size > 0 && normalised.length !== this.dimensions)
			throw new Error(
				`query has ${normalised.length} dimensions, index holds ${this.dimensions}`,
			);
		const matches: VectorMatch[] = [];
		for (const [id, stored] of this.#stored) {
			const vector = this.#vectors.get(id);
			if (!vector || !matchesFilter(stored.metadata, filter)) continue;
			let score = 0;
			for (let i = 0; i < vector.length; i += 1)
				score += normalised[i] * vector[i];
			matches.push({ id, score, metadata: stored.metadata });
		}
		return matches.sort((a, b) => b.score - a.score).slice(0, k);
	}
}
