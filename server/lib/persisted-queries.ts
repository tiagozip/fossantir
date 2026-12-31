import codeQueries from "../data/code-queries.json";
import notepadQueries from "../data/notepad-queries.json";
import persistedQueries from "../data/persisted-queries.json";
import persistedQueryHashes from "../data/persisted-query-hashes.json";
import persistedQueryVariants from "../data/persisted-query-variants.json";

export const manifest: Record<string, string> = {
	...persistedQueries,
	...codeQueries,
	...notepadQueries,
};
export const byHash = persistedQueryHashes as Record<string, string>;

import { kvGet, kvWriter } from "../db";

const additions = (await kvGet<any>("persisted-queries", "additions")) ?? { manifest: {}, byHash: {} };
for (const [k, v] of Object.entries(additions.manifest)) manifest[k] ??= v as string;
for (const [k, v] of Object.entries(additions.byHash)) byHash[k] ??= v as string;

const saveAdditions = kvWriter("persisted-queries", "additions", () => additions);

export const indexPersistedQueries = (source: string) => {
	const definitions =
		/def:("((?:query|mutation|subscription) ([A-Za-z0-9_]+)[^"\\]*(?:\\.[^"\\]*)*)")(?:,dependencies:\[[^\]]*\],hash:"([a-f0-9]{64})")?/g;
	for (const match of source.matchAll(definitions)) {
		try {
			const query = JSON.parse(match[1]) as string;
			if (!(match[3] in manifest)) {
					manifest[match[3]] = query;
					additions.manifest[match[3]] = query;
					saveAdditions();
				}
				if (match[4] && !(match[4] in byHash)) {
					byHash[match[4]] = query;
					additions.byHash[match[4]] = query;
					saveAdditions();
				}
		} catch {}
	}
};

const variants = persistedQueryVariants as Record<string, string[]>;

const declaredVariables = (query: string) => {
	const header = query.slice(0, query.indexOf("{"));
	return [
		...header.matchAll(/\$([A-Za-z0-9_]+)\s*:\s*([^,)=]+?)\s*(=|,|\))/g),
	].map((match) => ({
		name: match[1],
		required: match[2].trim().endsWith("!") && match[3] !== "=",
	}));
};

export const pickVariant = (name: string | undefined, variables: unknown) => {
	const candidates = name ? variants[name] : undefined;
	if (
		!name ||
		!candidates ||
		typeof variables !== "object" ||
		variables === null
	)
		return undefined;
	const provided = Object.keys(variables).filter(
		(key) =>
			!key.startsWith("_") &&
			(variables as Record<string, unknown>)[key] !== undefined,
	);
	const score = (query: string) => {
		const declared = declaredVariables(query);
		const names = new Set(declared.map((item) => item.name));
		const unknown = provided.filter((key) => !names.has(key)).length;
		const missing = declared.filter(
			(item) => item.required && !provided.includes(item.name),
		).length;
		return -unknown * 2 - missing * 3;
	};
	const current = manifest[name];
	const currentScore = current ? score(current) : Number.NEGATIVE_INFINITY;
	let best: string | undefined;
	let bestScore = currentScore;
	for (const query of candidates) {
		const value = score(query);
		if (value > bestScore) {
			bestScore = value;
			best = query;
		}
	}
	return best;
};
