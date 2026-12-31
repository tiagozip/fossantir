import { createHash } from "node:crypto";
import { kvGet, kvSet } from "../../db";
import { isSecretRef, resolveSecret } from "../../query/connections";
import {
	type ConnectorKind,
	type ConnectorKindId,
	registerKind,
	type Row,
} from "../connectors";
import type { Field } from "../store";

export type FieldSpec = ConnectorKind["configFields"][number];

export type Category =
	| "database"
	| "warehouse"
	| "document"
	| "object-store"
	| "file-transfer"
	| "files";

export type Capability =
	| "test"
	| "explore"
	| "infer"
	| "preview"
	| "full"
	| "incremental";

export type Target = {
	table?: string;
	query?: string;
	path?: string;
	collection?: string;
};

export type Entry = {
	name: string;
	path: string;
	schema?: string;
	kind: "table" | "view" | "collection" | "file" | "directory";
	size?: number;
	modifiedAt?: string;
};

export type Column = {
	name: string;
	nativeType: string;
	type: string;
	nullable: boolean;
};

export type TestResult = { ok: boolean; detail?: string; ms: number };

export type ReadInput = {
	limit: number;
	cursor: unknown;
	incremental: boolean;
};

export type ReadOutput = { rows: Row[]; cursor: unknown };

export type FamilyKind = {
	id: string;
	name: string;
	description: string;
	category: Category;
	configFields: FieldSpec[];
	incremental: (config: Record<string, unknown>) => boolean;
	test: (config: Record<string, unknown>) => Promise<string | undefined>;
	explore: (
		config: Record<string, unknown>,
		path: string,
	) => Promise<Entry[]>;
	infer: (config: Record<string, unknown>, target: Target) => Promise<Column[]>;
	read: (
		config: Record<string, unknown>,
		input: ReadInput,
	) => Promise<ReadOutput>;
};

export class ConfigError extends Error {}

const namespace = "connector-family";
export const defaultRowLimit = 100000;
export const hardRowLimit = 1000000;

const families = new Map<string, FamilyKind>();

export const familyKinds = () => [...families.values()];
export const familyKind = (id: string) => families.get(id);

export const text = (config: Record<string, unknown>, key: string) => {
	const value = config[key];
	if (typeof value === "string") return value.trim();
	if (typeof value === "number") return String(value);
	return "";
};

export const flag = (config: Record<string, unknown>, key: string) => {
	const value = config[key];
	if (typeof value === "boolean") return value;
	return typeof value === "string" && /^(1|true|yes|on)$/i.test(value.trim());
};

export const intOf = (
	config: Record<string, unknown>,
	key: string,
	fallback: number,
) => {
	const raw = config[key];
	if (raw === undefined || raw === null || raw === "") return fallback;
	const value = Number(raw);
	if (!Number.isInteger(value) || value < 0)
		throw new ConfigError(`config.${key} must be a non-negative integer`);
	return value;
};

export const rowLimitOf = (config: Record<string, unknown>) => {
	const value = Number(config.rowLimit ?? defaultRowLimit);
	if (!Number.isInteger(value) || value < 1)
		throw new ConfigError("config.rowLimit must be a positive integer");
	return Math.min(value, hardRowLimit);
};

export const targetOf = (config: Record<string, unknown>): Target => ({
	table: text(config, "table") || undefined,
	query: text(config, "query") || undefined,
	path: text(config, "path") || text(config, "prefix") || undefined,
	collection: text(config, "collection") || undefined,
});

export const plain = (value: unknown): Row[string] => {
	if (value === null || value === undefined) return null;
	if (value instanceof Date)
		return Number.isNaN(value.getTime())
			? null
			: value
					.toISOString()
					.replace("T", " ")
					.replace(/\.000Z$|Z$/, "");
	if (typeof value === "bigint")
		return Number.isSafeInteger(Number(value)) ? Number(value) : String(value);
	if (value instanceof Uint8Array) return Buffer.from(value).toString("hex");
	if (typeof value === "number")
		return Number.isFinite(value) ? value : String(value);
	if (typeof value === "string" || typeof value === "boolean") return value;
	if (typeof value === "object") return JSON.stringify(value);
	return String(value);
};

export const toRows = (records: Record<string, unknown>[]): Row[] =>
	records.map(
		(record) =>
			Object.fromEntries(
				Object.entries(record).map(([key, value]) => [key, plain(value)]),
			) as Row,
	);

export const flatten = (
	value: unknown,
	prefix = "",
	out: Record<string, unknown> = {},
): Record<string, unknown> => {
	if (
		value !== null &&
		typeof value === "object" &&
		!Array.isArray(value) &&
		!(value instanceof Date) &&
		!(value instanceof Uint8Array)
	) {
		const entries = Object.entries(value as Record<string, unknown>);
		if (entries.length === 0 && prefix) out[prefix] = null;
		for (const [key, inner] of entries)
			flatten(inner, prefix ? `${prefix}_${key}` : key, out);
		return out;
	}
	out[prefix || "value"] = value;
	return out;
};

export const guessType = (
	values: Array<string | number | boolean | null>,
): string => {
	let seen = false;
	let allInt = true;
	let allNum = true;
	let allBool = true;
	for (const v of values) {
		if (v === null || v === "") continue;
		seen = true;
		if (typeof v === "boolean") {
			allInt = false;
			allNum = false;
			continue;
		}
		if (typeof v === "number") {
			if (!Number.isInteger(v)) allInt = false;
			allBool = false;
			continue;
		}
		const s = v.trim();
		allBool = allBool && (s === "true" || s === "false");
		if (!/^-?\d+$/.test(s)) allInt = false;
		if (s === "" || Number.isNaN(Number(s))) allNum = false;
	}
	if (!seen) return "STRING";
	if (allBool) return "BOOLEAN";
	if (allInt) return "LONG";
	if (allNum) return "DOUBLE";
	return "STRING";
};

export const columnsOfRows = (rows: Row[]): Column[] => {
	const names: string[] = [];
	const seen = new Set<string>();
	for (const row of rows)
		for (const key of Object.keys(row))
			if (!seen.has(key)) {
				seen.add(key);
				names.push(key);
			}
	return names.map((name) => {
		const values = rows.map((r) => r[name] ?? null);
		const type = guessType(values);
		return {
			name,
			nativeType: type.toLowerCase(),
			type,
			nullable: values.some((v) => v === null || v === ""),
		};
	});
};

const secretKeysOf = (kind: { configFields: FieldSpec[] }) =>
	kind.configFields.filter((f) => f.secret).map((f) => f.key);

export const resolveConfig = (
	kind: { configFields: FieldSpec[] },
	config: Record<string, unknown>,
) => {
	const resolved = { ...config };
	for (const key of secretKeysOf(kind)) {
		const value = config[key];
		if (value === undefined || value === null || value === "") continue;
		if (!isSecretRef(value))
			throw new ConfigError(
				`${key} is a credential, so it must be a secret reference: env:NAME, file:name, pass://vault/item/field or cred:scope/id`,
			);
		resolved[key] = resolveSecret(value);
	}
	return resolved;
};

export const checkConfig = (
	kind: FamilyKind,
	config: Record<string, unknown>,
) => {
	const missing = kind.configFields
		.filter((f) => f.required)
		.filter((f) => {
			const value = config[f.key];
			return value === undefined || value === null || value === "";
		})
		.map((f) => f.key);
	if (missing.length)
		throw new ConfigError(`missing required config: ${missing.join(", ")}`);
	for (const f of kind.configFields) {
		const value = config[f.key];
		if (value === undefined || value === null || value === "") continue;
		if (f.type === "select" && f.options && !f.options.includes(String(value)))
			throw new ConfigError(
				`config.${f.key} must be one of ${f.options.join(", ")}`,
			);
		if (f.type === "number" && Number.isNaN(Number(value)))
			throw new ConfigError(`config.${f.key} must be a number`);
	}
};

export const redact = (message: string, config: Record<string, unknown>) => {
	let out = message;
	for (const value of Object.values(config))
		if (typeof value === "string" && value.length >= 4)
			out = out.split(value).join("[redacted]");
	return out;
};

export const stateKey = (kind: FamilyKind, config: Record<string, unknown>) => {
	const secret = new Set(secretKeysOf(kind));
	const stable = Object.keys(config)
		.filter((k) => !secret.has(k))
		.sort()
		.map((k) => [k, config[k] ?? null]);
	return createHash("sha256")
		.update(JSON.stringify([kind.id, stable]))
		.digest("hex");
};

export const readState = async (
	kind: FamilyKind,
	config: Record<string, unknown>,
) =>
	(await kvGet<{ cursor: unknown }>(namespace, stateKey(kind, config)))
		?.cursor ?? null;

export const resetState = (kind: FamilyKind, config: Record<string, unknown>) =>
	kvSet(namespace, stateKey(kind, config), { cursor: null });

export const pull = async (
	kind: FamilyKind,
	config: Record<string, unknown>,
) => {
	checkConfig(kind, config);
	const incremental = kind.incremental(config);
	const cursor = incremental ? await readState(kind, config) : null;
	const out = await kind.read(config, {
		limit: rowLimitOf(config),
		cursor,
		incremental,
	});
	if (incremental)
		await kvSet(namespace, stateKey(kind, config), { cursor: out.cursor });
	return out.rows;
};

export const preview = async (
	kind: FamilyKind,
	config: Record<string, unknown>,
	limit: number,
) => {
	checkConfig(kind, config);
	const out = await kind.read(config, {
		limit: Math.max(1, Math.min(limit, 1000)),
		cursor: null,
		incremental: false,
	});
	return { rows: out.rows, columns: columnsOfRows(out.rows) };
};

export const runTest = async (
	kind: FamilyKind,
	config: Record<string, unknown>,
): Promise<TestResult> => {
	const started = performance.now();
	try {
		checkConfig(kind, config);
		const detail = await kind.test(config);
		return { ok: true, detail, ms: Math.round(performance.now() - started) };
	} catch (e) {
		return {
			ok: false,
			detail: redact((e as Error).message, config).slice(0, 500),
			ms: Math.round(performance.now() - started),
		};
	}
};

export const capabilitiesOf = (kind: FamilyKind): Capability[] => [
	"test",
	"explore",
	"infer",
	"preview",
	"full",
	...(kind.configFields.some(
		(f) => f.key === "incrementalColumn" || f.key === "incremental",
	)
		? (["incremental"] as Capability[])
		: []),
];

export const toFields = (columns: Column[]): Field[] =>
	columns.map((c) => ({ name: c.name, type: c.type, nullable: c.nullable }));

export const asConnectorKind = (kind: FamilyKind): ConnectorKind => ({
	id: kind.id as ConnectorKindId,
	name: kind.name,
	description: kind.description,
	category: kind.category,
	capabilities: capabilitiesOf(kind),
	configFields: kind.configFields,
	pull: (config) => pull(kind, config),
	fieldsOf: async (config, rows) => {
		const sampled = columnsOfRows(rows);
		const target = targetOf(config);
		if (!target.table && !target.collection) return toFields(sampled);
		const declared = await kind.infer(config, target).catch(() => []);
		const known = new Map(declared.map((c) => [c.name, c]));
		return toFields(
			sampled.map((c) => {
				const d = known.get(c.name);
				if (!d || (d.type === "STRING" && kind.id !== "mongodb")) return c;
				return { ...c, type: d.type, nullable: d.nullable || c.nullable };
			}),
		);
	},
});

export const defineFamily = (kind: FamilyKind, register = true) => {
	families.set(kind.id, kind);
	if (register) registerKind(asConnectorKind(kind));
	return kind;
};

export const withTimeout = async <T>(
	promise: Promise<T>,
	ms: number,
	what: string,
) => {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			promise,
			new Promise<never>((_, reject) => {
				timer = setTimeout(
					() => reject(new Error(`${what} timed out after ${ms}ms`)),
					ms,
				);
			}),
		]);
	} finally {
		clearTimeout(timer);
	}
};
