export type MatchKind = "text" | "exact" | "email" | "phone";

export type MatchRecord = {
	type: string;
	pk: string;
	values: Record<string, string | undefined>;
};

export type MatchAttribute = {
	name: string;
	kind: MatchKind;
	weight: number;
	fields: Record<string, string>;
};

export type MatchPair = {
	left: MatchRecord;
	right: MatchRecord;
	score: number;
	attributes: { name: string; score: number }[];
};

const maxBlock = 200;

export const normalize = (kind: MatchKind, raw: string | undefined) => {
	if (raw === undefined || raw === null) return "";
	const text = String(raw).trim();
	if (kind === "phone") return text.replace(/\D/g, "").slice(-9);
	if (kind === "email") return text.toLowerCase();
	return text
		.normalize("NFKD")
		.replace(/[̀-ͯ]/g, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, " ")
		.trim();
};

export const jaroWinkler = (a: string, b: string) => {
	if (a === b) return a ? 1 : 0;
	if (!a || !b) return 0;
	const range = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
	const aHit = new Uint8Array(a.length);
	const bHit = new Uint8Array(b.length);
	let matches = 0;
	for (let i = 0; i < a.length; i++) {
		const end = Math.min(i + range + 1, b.length);
		for (let j = Math.max(0, i - range); j < end; j++) {
			if (bHit[j] || a[i] !== b[j]) continue;
			aHit[i] = 1;
			bHit[j] = 1;
			matches++;
			break;
		}
	}
	if (!matches) return 0;
	let k = 0;
	let transpositions = 0;
	for (let i = 0; i < a.length; i++) {
		if (!aHit[i]) continue;
		while (!bHit[k]) k++;
		if (a[i] !== b[k]) transpositions++;
		k++;
	}
	const m = matches;
	const jaro = (m / a.length + m / b.length + (m - transpositions / 2) / m) / 3;
	let prefix = 0;
	while (prefix < 4 && a[prefix] === b[prefix]) prefix++;
	return jaro + prefix * 0.1 * (1 - jaro);
};

const tokenScore = (a: string, b: string) => {
	const left = a.split(" ").filter(Boolean);
	const right = b.split(" ").filter(Boolean);
	if (!left.length || !right.length) return 0;
	const [short, long] = left.length <= right.length ? [left, right] : [right, left];
	const total = short.reduce(
		(sum, token) =>
			sum +
			Math.max(
				...long.map((other) => {
					const score = jaroWinkler(token, other);
					return score < 0.8 ? 0 : score;
				}),
			),
		0,
	);
	return (total / short.length) * (short.length / long.length) ** 0.25;
};

export const similarity = (kind: MatchKind, a: string, b: string) => {
	if (!a || !b) return 0;
	if (kind !== "text") return a === b ? 1 : 0;
	if (!a.includes(" ") && !b.includes(" ")) return jaroWinkler(a, b);
	return tokenScore(a, b);
};

const blockKeys = (record: MatchRecord, attributes: MatchAttribute[]) =>
	attributes.flatMap((attribute) => {
		const field = attribute.fields[record.type];
		const value = normalize(attribute.kind, field && record.values[field]);
		if (!value) return [];
		if (attribute.kind !== "text") return [`${attribute.name}=${value}`];
		return value
			.split(" ")
			.filter((token) => token.length > 1)
			.map((token) => `${attribute.name}~${token.slice(0, 2)}`);
	});

export const scorePair = (
	left: MatchRecord,
	right: MatchRecord,
	attributes: MatchAttribute[],
) => {
	const scored = attributes.flatMap((attribute) => {
		const leftField = attribute.fields[left.type];
		const rightField = attribute.fields[right.type];
		const a = normalize(attribute.kind, leftField && left.values[leftField]);
		const b = normalize(attribute.kind, rightField && right.values[rightField]);
		if (!a || !b) return [];
		return [
			{
				name: attribute.name,
				weight: attribute.weight,
				score: similarity(attribute.kind, a, b),
			},
		];
	});
	const weight = scored.reduce((sum, entry) => sum + entry.weight, 0);
	if (!weight) return undefined;
	const score =
		scored.reduce((sum, entry) => sum + entry.weight * entry.score, 0) / weight;
	return {
		score: Math.round(score * 1000) / 1000,
		attributes: scored.map(({ name, score: value }) => ({
			name,
			score: Math.round(value * 1000) / 1000,
		})),
	};
};

export const findDuplicates = (
	records: MatchRecord[],
	attributes: MatchAttribute[],
	threshold = 0.85,
) => {
	const blocks = new Map<string, number[]>();
	records.forEach((record, index) => {
		for (const key of new Set(blockKeys(record, attributes))) {
			const members = blocks.get(key) ?? [];
			if (members.length < maxBlock) members.push(index);
			blocks.set(key, members);
		}
	});
	const seen = new Set<string>();
	const pairs: MatchPair[] = [];
	for (const members of blocks.values()) {
		for (let i = 0; i < members.length; i++) {
			for (let j = i + 1; j < members.length; j++) {
				const key = `${members[i]}:${members[j]}`;
				if (seen.has(key)) continue;
				seen.add(key);
				const left = records[members[i]];
				const right = records[members[j]];
				if (left.type === right.type && left.pk === right.pk) continue;
				const result = scorePair(left, right, attributes);
				if (!result || result.score < threshold) continue;
				pairs.push({ left, right, ...result });
			}
		}
	}
	return pairs.sort((a, b) => b.score - a.score);
};

export const clusters = (edges: [string, string][]) => {
	const parent = new Map<string, string>();
	const find = (node: string): string => {
		const up = parent.get(node) ?? node;
		if (up === node) return node;
		const root = find(up);
		parent.set(node, root);
		return root;
	};
	for (const [a, b] of edges) {
		const rootA = find(a);
		const rootB = find(b);
		if (rootA !== rootB) parent.set(rootB < rootA ? rootA : rootB, rootB < rootA ? rootB : rootA);
	}
	const groups = new Map<string, string[]>();
	for (const node of new Set(edges.flat())) {
		const root = find(node);
		groups.set(root, [...(groups.get(root) ?? []), node]);
	}
	return [...groups.values()].map((group) => group.sort());
};

const kindFor = (name: string): MatchKind => {
	if (/mail/.test(name)) return "email";
	if (/phone|mobile|tel/.test(name)) return "phone";
	if (/(^|_)(id|code|number|vat|ssn|tax)/.test(name)) return "exact";
	return "text";
};

const canonicalField = (name: string) =>
	name
		.toLowerCase()
		.replace(/[^a-z0-9]/g, "")
		.replace(/^(full|display|legal|company|customer|person)name$/, "name");

export const autoAttributes = (
	types: { id: string; primaryKey: string; fields: string[] }[],
) => {
	const byCanonical = new Map<string, Record<string, string>>();
	for (const type of types) {
		for (const field of type.fields) {
			if (field === type.primaryKey) continue;
			const key = canonicalField(field);
			byCanonical.set(key, { ...(byCanonical.get(key) ?? {}), [type.id]: field });
		}
	}
	const minTypes = types.length > 1 ? 2 : 1;
	return [...byCanonical.entries()]
		.filter(([, fields]) => Object.keys(fields).length >= minTypes)
		.filter(([key]) => /name|mail|phone|tel|address|city|vat|tax|ssn/.test(key))
		.map(([name, fields]): MatchAttribute => {
			const kind = kindFor(name);
			return { name, kind, weight: kind === "text" ? 1 : 2, fields };
		});
};
