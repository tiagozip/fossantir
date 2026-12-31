import type { LinkType, Obj } from "./api";
import { matchesExplorerSyntax, parseExplorerSyntax } from "./explorer-search-syntax";

export type Step =
	| { kind: "values"; key: string; values: string[]; exclude?: boolean }
	| ({ kind: "keyword"; op?: "and" | "or"; more?: KeywordTerm[] } & KeywordTerm)
	| { kind: "range"; key: string; min?: number; max?: number; maxExclusive?: boolean }
	| { kind: "link"; link: string; label: string; to: string }
	| { kind: "has"; link: string; label: string; to: string; without?: boolean }
	| { kind: "linkedTo"; link: string; label: string; to: string; keys: string[]; titles: string[]; exclude?: boolean; property?: string; propertyLabel?: string };

export type KeywordTerm = { text: string; not?: boolean; prefix?: boolean; exact?: boolean; property?: string };

export type Loaders = {
	objects: (type: string, signal?: AbortSignal) => Promise<Obj[]>;
	links: (type: string) => Promise<LinkType[]>;
	linked: (type: string, pk: string, link: string, signal?: AbortSignal) => Promise<Obj[]>;
};

export type PathResult = { type: string; objs: Obj[]; counts: [number, number][] };

export const cellText = (value: unknown) => {
	if (value === null || value === undefined || value === "") return "—";
	if (typeof value === "object") return JSON.stringify(value);
	return String(value);
};

export const keywordMatch = (o: Obj, text: string, parsed = parseExplorerSyntax(text)) => {
	if (parsed.empty) return true;
	return matchesExplorerSyntax(
		Object.entries(o).filter(([k]) => !k.startsWith("__")).map(([, v]) => cellText(v)),
		parsed,
	);
};

const termQuery = (term: KeywordTerm) => {
	const text = term.text.trim();
	const body = term.exact
		? `"${text.replaceAll('"', " ").trim()}"`
		: term.prefix
			? text.split(/\s+/).map((word) => (/[*?()"~]/.test(word) || ["AND", "OR", "NOT"].includes(word) ? word : `${word}*`)).join(" ")
			: text;
	return term.not ? `NOT (${body})` : body;
};

export const keywordTerms = (step: Extract<Step, { kind: "keyword" }>): KeywordTerm[] => [{ text: step.text, not: step.not, prefix: step.prefix, exact: step.exact, property: step.property }, ...(step.more ?? [])].filter((term) => term.text.trim());

export const keywordQuery = (step: Extract<Step, { kind: "keyword" }>) => {
	const terms = keywordTerms(step);
	if (terms.length < 2) return terms[0] ? termQuery(terms[0]) : "";
	return terms.map((term) => `(${termQuery(term)})`).join(step.op === "and" ? " AND " : " OR ");
};

export const filterStep = (objs: Obj[], step: Step) => {
	if (step.kind === "keyword") {
		const terms = keywordTerms(step);
		if (!terms.some((term) => term.property)) {
			const query = keywordQuery(step);
			const parsed = parseExplorerSyntax(query);
			return objs.filter((o) => keywordMatch(o, query, parsed));
		}
		const matchers = terms.map((term) => {
			const parsed = parseExplorerSyntax(termQuery(term));
			return (o: Obj) => (term.property ? matchesExplorerSyntax([cellText(o[term.property])], parsed) : keywordMatch(o, "", parsed));
		});
		return objs.filter((o) => (step.op === "and" ? matchers.every((m) => m(o)) : matchers.some((m) => m(o))));
	}
	if (step.kind === "range")
		return objs.filter((o) => {
			const n = typeof o[step.key] === "number" ? (o[step.key] as number) : Number.NaN;
			if (Number.isNaN(n)) return false;
			if (step.min !== undefined && n < step.min) return false;
			if (step.max === undefined) return true;
			return step.maxExclusive ? n < step.max : n <= step.max;
		});
	if (step.kind === "values") return objs.filter((o) => step.values.includes(cellText(o[step.key])) !== !!step.exclude);
	return objs;
};

const pivot = async (from: string, objs: Obj[], step: Extract<Step, { kind: "link" }>, load: Loaders, signal?: AbortSignal) => {
	const def = (await load.links(from)).find((l) => l.apiName === step.link);
	if (!def) return [];
	if (def.foreignKeyPropertyApiName) {
		const targets = await load.objects(def.objectTypeApiName, signal);
		const property = def.foreignKeyPropertyApiName;
		const keys = new Set(objs.flatMap((o) => o[property] == null ? [] : [String(o[property])]));
		return targets.filter((t) => keys.has(String(t.__primaryKey)));
	}
	const candidates = (await load.links(def.objectTypeApiName)).filter((l) => l.objectTypeApiName === from && l.foreignKeyPropertyApiName);
	const back = candidates.find((l) => def.linkTypeRid && l.linkTypeRid === def.linkTypeRid) ?? (candidates.length === 1 ? candidates[0] : undefined);
	if (back?.foreignKeyPropertyApiName) {
		const targets = await load.objects(def.objectTypeApiName, signal);
		const pks = new Set(objs.map((o) => String(o.__primaryKey)));
		const property = back.foreignKeyPropertyApiName;
		return targets.filter((t) => t[property] != null && pks.has(String(t[property])));
	}
	const seen = new Map<string, Obj>();
	const batchSize = 8;
	for (let start = 0; start < objs.length; start += batchSize) {
		signal?.throwIfAborted();
		const found = await Promise.all(objs.slice(start, start + batchSize).map((o) => load.linked(from, String(o.__primaryKey), step.link, signal)));
		for (const group of found) for (const object of group) seen.set(String(object.__primaryKey), object);
	}
	return [...seen.values()];
};

export const linkMap = async (from: string, objs: Obj[], link: string, load: Loaders, signal?: AbortSignal) => {
	const bySource = new Map<string, string[]>();
	const targets = new Map<string, Obj>();
	const add = (source: string, target: Obj) => {
		const key = String(target.__primaryKey);
		targets.set(key, target);
		const list = bySource.get(source) ?? [];
		if (!list.includes(key)) list.push(key);
		bySource.set(source, list);
	};
	const def = (await load.links(from)).find((l) => l.apiName === link);
	if (!def) return { bySource, targets };
	if (def.foreignKeyPropertyApiName) {
		const property = def.foreignKeyPropertyApiName;
		const all = new Map((await load.objects(def.objectTypeApiName, signal)).map((t) => [String(t.__primaryKey), t]));
		for (const o of objs) {
			const target = o[property] == null ? undefined : all.get(String(o[property]));
			if (target) add(String(o.__primaryKey), target);
		}
		return { bySource, targets };
	}
	const candidates = (await load.links(def.objectTypeApiName)).filter((l) => l.objectTypeApiName === from && l.foreignKeyPropertyApiName);
	const back = candidates.find((l) => def.linkTypeRid && l.linkTypeRid === def.linkTypeRid) ?? (candidates.length === 1 ? candidates[0] : undefined);
	if (back?.foreignKeyPropertyApiName) {
		const property = back.foreignKeyPropertyApiName;
		const sources = new Set(objs.map((o) => String(o.__primaryKey)));
		for (const t of await load.objects(def.objectTypeApiName, signal)) if (t[property] != null && sources.has(String(t[property]))) add(String(t[property]), t);
		return { bySource, targets };
	}
	const batchSize = 8;
	for (let start = 0; start < objs.length; start += batchSize) {
		signal?.throwIfAborted();
		const batch = objs.slice(start, start + batchSize);
		const found = await Promise.all(batch.map((o) => load.linked(from, String(o.__primaryKey), link, signal)));
		found.forEach((group, i) => {
			for (const t of group) add(String(batch[i].__primaryKey), t);
		});
	}
	return { bySource, targets };
};

export const runPath = async (start: string, path: Step[], load: Loaders, sourceKeys?: ReadonlySet<string>, signal?: AbortSignal): Promise<PathResult> => {
	let type = start;
	let objs = await load.objects(start, signal);
	if (sourceKeys) objs = objs.filter((o) => sourceKeys.has(String(o.__primaryKey)));
	const counts: [number, number][] = [];
	for (const step of path) {
		signal?.throwIfAborted();
		const before = objs.length;
		if (step.kind === "link") {
			objs = await pivot(type, objs, step, load, signal);
			type = step.to;
		} else if (step.kind === "has") {
			const { bySource } = await linkMap(type, objs, step.link, load, signal);
			objs = objs.filter((o) => (bySource.get(String(o.__primaryKey))?.length ?? 0) > 0 !== !!step.without);
		} else if (step.kind === "linkedTo") {
			const { bySource, targets } = await linkMap(type, objs, step.link, load, signal);
			const wanted = new Set(step.keys);
			const property = step.property;
			const hit = (k: string) => (property ? wanted.has(cellText(targets.get(k)?.[property])) : wanted.has(k));
			objs = objs.filter((o) => (bySource.get(String(o.__primaryKey)) ?? []).some(hit) !== !!step.exclude);
		} else {
			objs = filterStep(objs, step);
		}
		counts.push([before, objs.length]);
	}
	return { type, objs, counts };
};

export const typeAt = (start: string, path: Step[]) => path.reduce((type, step) => (step.kind === "link" ? step.to : type), start);

export const removeStep = (path: Step[], index: number) => {
	if (path[index]?.kind !== "link") return path.filter((_, i) => i !== index);
	return path.slice(0, index);
};

export type Sort = { key: string; dir: "asc" | "desc" } | undefined;

export const nextSort = (sort: Sort, key: string): Sort => {
	if (sort?.key !== key) return { key, dir: "asc" };
	if (sort.dir === "asc") return { key, dir: "desc" };
	return undefined;
};

export const sortRows = (objs: Obj[], sort: Sort, title: (o: Obj) => string) => {
	if (!sort) return objs;
	const value = (o: Obj) => (sort.key === "__title" ? title(o) : o[sort.key]);
	const sign = sort.dir === "asc" ? 1 : -1;
	return [...objs].sort((a, b) => {
		const x = value(a);
		const y = value(b);
		if (x === y) return 0;
		const xMissing = x === undefined || x === null || x === "";
		const yMissing = y === undefined || y === null || y === "";
		if (xMissing && yMissing) return 0;
		if (xMissing) return 1;
		if (yMissing) return -1;
		if (typeof x === "number" && typeof y === "number") return (x - y) * sign;
		return String(x).localeCompare(String(y), undefined, { numeric: true }) * sign;
	});
};

export const updateSorts = (sorts: NonNullable<Sort>[], key: string, dir?: "asc" | "desc") => {
	const next = dir ? { key, dir } : nextSort(sorts.find((sort) => sort.key === key), key);
	const rest = sorts.filter((sort) => sort.key !== key);
	return next ? [next, ...rest] : rest;
};

export const multiSortRows = (objs: Obj[], sorts: NonNullable<Sort>[], title: (o: Obj) => string) => {
	if (!sorts.length) return objs;
	const value = (o: Obj, key: string) => key === "__title" ? title(o) : o[key];
	return [...objs].sort((a, b) => {
		for (const sort of sorts) {
			const x = value(a, sort.key);
			const y = value(b, sort.key);
			if (x === y) continue;
			const xMissing = x === undefined || x === null || x === "";
			const yMissing = y === undefined || y === null || y === "";
			if (xMissing && yMissing) continue;
			if (xMissing) return 1;
			if (yMissing) return -1;
			const sign = sort.dir === "asc" ? 1 : -1;
			const compared = typeof x === "number" && typeof y === "number" ? (x - y) * sign : String(x).localeCompare(String(y), undefined, { numeric: true }) * sign;
			if (compared) return compared;
		}
		return 0;
	});
};

export type Bucket = { from: number; to: number; count: number };

export const numericBuckets = (objs: Obj[], key: string, want = 8): Bucket[] => {
	const nums = objs.map((o) => o[key]).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
	if (nums.length < 2) return [];
	const lo = nums.reduce((min, n) => Math.min(min, n));
	const hi = nums.reduce((max, n) => Math.max(max, n));
	if (lo === hi) return [];
	const raw = (hi - lo) / want;
	const mag = 10 ** Math.floor(Math.log10(raw));
	const width = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((w) => w >= raw) ?? raw;
	const start = Math.min(lo, Math.floor(lo / width) * width);
	if (!Number.isFinite(width) || width <= 0 || start + width === start) return [];
	const out: Bucket[] = [];
	for (let i = 0; i < want * 4; i++) {
		const from = start + i * width;
		const to = start + (i + 1) * width;
		if (!Number.isFinite(to) || to <= from) return [];
		out.push({ from, to, count: 0 });
		if (to > hi) break;
	}
	if (!out.length || out[out.length - 1].to <= hi) return [];
	for (const n of nums) {
		const bucket = out.find((b) => n < b.to);
		if (bucket) bucket.count++;
	}
	return out;
};

export const rangeLabel = (min?: number, max?: number, exclusive?: boolean) => {
	if (min !== undefined && max !== undefined) return exclusive ? `from ${min} up to ${max}` : `between ${min} and ${max}`;
	if (min !== undefined) return `greater than or equal to ${min}`;
	return `less than or equal to ${max}`;
};

export const describeStep = (step: Step, label: (key: string) => string) => {
	if (step.kind === "range") return `Keeping objects with ${label(step.key)} ${rangeLabel(step.min, step.max, step.maxExclusive)}`;
	if (step.kind === "keyword") {
		const terms = keywordTerms(step);
		const mode = (term: KeywordTerm) => `${term.property ? `in ${label(term.property)} ` : ""}${term.exact ? "exactly " : term.prefix ? "starting with " : ""}"${term.text}"`;
		if (terms.length < 2) return `${step.not ? "Removing" : "Keeping"} objects with keywords ${mode(step)}`;
		return `Keeping objects with keywords ${terms.map((term) => `${term.not ? "not " : ""}${mode(term)}`).join(step.op === "and" ? " and " : " or ")}`;
	}
	if (step.kind === "link") return `Linked ${step.label}`;
	if (step.kind === "linkedTo") return `${step.exclude ? "Removing" : "Keeping"} objects with ${step.label}${step.property ? ` ${step.propertyLabel ?? step.property}` : ""} matching any of ${step.titles.join(", ")}`;
	if (step.kind === "has") return `Keeping objects ${step.without ? "without" : "with"} linked ${step.label}`;
	return `${step.exclude ? "Removing" : "Keeping"} objects with ${label(step.key)} property values matching any of ${step.values.join(", ")}`;
};

export const encodePath = (path: Step[]) => (path.length ? JSON.stringify(path) : "");

const isTerm = (t: unknown): t is KeywordTerm => {
	if (!t || typeof t !== "object") return false;
	const term = t as Record<string, unknown>;
	return typeof term.text === "string" && (term.property === undefined || typeof term.property === "string") && ["not", "prefix", "exact"].every((k) => term[k] === undefined || typeof term[k] === "boolean");
};

const isStep = (s: unknown): s is Step => {
	if (!s || typeof s !== "object") return false;
	const step = s as Record<string, unknown>;
	if (step.kind === "values") return typeof step.key === "string" && Array.isArray(step.values) && step.values.every((v) => typeof v === "string");
	if (step.kind === "keyword") return isTerm(step) && (step.op === undefined || step.op === "and" || step.op === "or") && (step.more === undefined || (Array.isArray(step.more) && step.more.every(isTerm)));
	if (step.kind === "link") return typeof step.link === "string" && typeof step.label === "string" && typeof step.to === "string";
	if (step.kind === "linkedTo") return typeof step.link === "string" && typeof step.label === "string" && typeof step.to === "string" && Array.isArray(step.keys) && step.keys.length > 0 && step.keys.every((k) => typeof k === "string") && Array.isArray(step.titles) && step.titles.length === step.keys.length && step.titles.every((t) => typeof t === "string") && (step.exclude === undefined || typeof step.exclude === "boolean") && (step.property === undefined || typeof step.property === "string") && (step.propertyLabel === undefined || typeof step.propertyLabel === "string");
	if (step.kind === "has") return typeof step.link === "string" && typeof step.label === "string" && typeof step.to === "string" && (step.without === undefined || typeof step.without === "boolean");
	if (step.kind === "range") return typeof step.key === "string" && (step.min === undefined || typeof step.min === "number") && (step.max === undefined || typeof step.max === "number") && (step.min !== undefined || step.max !== undefined);
	return false;
};

export const decodePath = (raw: string | null): Step[] => {
	if (!raw) return [];
	try {
		const parsed = JSON.parse(raw);
		return Array.isArray(parsed) ? parsed.filter(isStep) : [];
	} catch {
		return [];
	}
};
