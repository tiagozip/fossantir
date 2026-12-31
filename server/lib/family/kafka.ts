import type { Row } from "../connectors";
import { kvGet, kvSet } from "../../db";
import {
	type Column,
	ConfigError,
	columnsOfRows,
	defineFamily,
	type Entry,
	type FamilyKind,
	flatten,
	intOf,
	plain,
	text,
	withTimeout,
} from "./core";
import { KafkaClient, type KafkaMessage } from "./kafka-wire";

const clientOf = (config: Record<string, unknown>) => {
	const raw = text(config, "brokers");
	const brokers = raw
		.split(",")
		.map((b) => b.trim())
		.filter(Boolean);
	if (brokers.length === 0) throw new ConfigError("config.brokers is required, e.g. host:9092");
	return new KafkaClient({
		brokers,
		tls: config.tls === true || config.tls === "true",
		verify: config.verifyCertificate !== false && config.verifyCertificate !== "false",
		username: text(config, "username"),
		password: typeof config.password === "string" ? config.password : "",
		timeoutMs: 15000,
	});
};

const withClient = <T>(config: Record<string, unknown>, run: (client: KafkaClient) => Promise<T>) =>
	withTimeout(
		(async () => {
			const client = clientOf(config);
			try {
				return await run(client);
			} finally {
				client.close();
			}
		})(),
		intOf(config, "timeoutMs", 120000),
		"kafka",
	);

const topicOf = (config: Record<string, unknown>, fallback?: string) => {
	const topic = fallback || text(config, "topic");
	if (!topic) throw new ConfigError("config.topic is required");
	if (!/^[A-Za-z0-9._-]{1,249}$/.test(topic))
		throw new ConfigError("config.topic contains characters that are not allowed");
	return topic;
};

export const messageRow = (m: KafkaMessage, format: string): Row => {
	const base: Record<string, unknown> = {
		partition: m.partition,
		offset: m.offset,
		timestamp: new Date(m.timestamp),
		key: m.key === null ? null : m.key.toString("utf8"),
	};
	const raw = m.value === null ? null : m.value.toString("utf8");
	if (format === "json" && raw !== null) {
		try {
			const parsed = JSON.parse(raw);
			if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed))
				Object.assign(base, flatten(parsed));
			else base.value = parsed === null ? null : plain(parsed);
		} catch {
			base.value = raw;
		}
	} else base.value = raw;
	return Object.fromEntries(Object.entries(base).map(([k, v]) => [k, plain(v)])) as Row;
};

export type Offsets = Record<string, number>;

export const readTopic = async (
	client: KafkaClient,
	config: Record<string, unknown>,
	from: Offsets | null,
	limit: number,
) => {
	const topic = topicOf(config);
	const format = text(config, "format") || "json";
	const startAt = (text(config, "startFrom") || "earliest") as "earliest" | "latest";
	const partitions = await client.partitions(topic);
	const next: Offsets = {};
	const messages: KafkaMessage[] = [];
	for (const partition of partitions) {
		const earliest = await client.offsets(topic, partition, "earliest");
		const latest = await client.offsets(topic, partition, "latest");
		const known = from?.[String(partition)];
		let offset = known ?? (startAt === "latest" ? latest : earliest);
		if (offset < earliest) offset = earliest;
		next[String(partition)] = offset;
		while (offset < latest && messages.length < limit) {
			const batch = await client.fetch(topic, partition, offset, 1048576, 500);
			if (batch.messages.length === 0) break;
			for (const m of batch.messages) {
				if (messages.length >= limit) break;
				messages.push(m);
				offset = m.offset + 1;
			}
			next[String(partition)] = offset;
		}
	}
	return { rows: messages.map((m) => messageRow(m, format)), offsets: next };
};

type KafkaState = { offsets: Offsets; rows: Row[] };

const baseColumns: Column[] = [
	{ name: "partition", nativeType: "int", type: "INTEGER", nullable: false },
	{ name: "offset", nativeType: "long", type: "LONG", nullable: false },
	{ name: "timestamp", nativeType: "timestamp", type: "TIMESTAMP", nullable: false },
	{ name: "key", nativeType: "string", type: "STRING", nullable: true },
];

export const kafkaKind: FamilyKind = {
	id: "kafka",
	name: "Apache Kafka",
	description:
		"read messages from a kafka topic by partition offset, parsing json values into columns, optionally only messages past the last sync",
	category: "database",
	configFields: [
		{ key: "brokers", label: "Brokers", required: true, help: "Comma separated host:port list" },
		{ key: "topic", label: "Topic", required: false },
		{ key: "tls", label: "Use TLS", required: false, type: "boolean" },
		{ key: "verifyCertificate", label: "Verify certificate", required: false, type: "boolean", default: true },
		{ key: "username", label: "Username", required: false, help: "SASL PLAIN user. Use TLS with it." },
		{ key: "password", label: "Password", required: false, secret: true },
		{ key: "format", label: "Value format", required: false, type: "select", options: ["json", "text"], default: "json" },
		{ key: "startFrom", label: "Start from", required: false, type: "select", options: ["earliest", "latest"], default: "earliest" },
		{ key: "incremental", label: "Only new messages", required: false, type: "boolean", default: true },
		{ key: "rowLimit", label: "Row limit", required: false, type: "number", default: 100000 },
	],
	incremental: (config) => config.incremental !== false && config.incremental !== "false",
	test: (config) =>
		withClient(config, async (client) => {
			const topics = await client.topics();
			const topic = text(config, "topic");
			if (topic && !topics.includes(topic)) throw new ConfigError(`topic not found: ${topic}`);
			return "connected";
		}),
	explore: (config) =>
		withClient(config, async (client) =>
			(await client.topics()).map(
				(t): Entry => ({ name: t, path: t, kind: "collection" }),
			),
		),
	infer: (config, target) =>
		withClient(config, async (client) => {
			const topic = topicOf(config, target.collection ?? target.table);
			const { rows } = await readTopic(client, { ...config, topic, startFrom: "earliest" }, null, 20);
			const sampled = columnsOfRows(rows);
			const known = new Set(baseColumns.map((c) => c.name));
			return [...baseColumns, ...sampled.filter((c) => !known.has(c.name))];
		}),
	read: (config, input) =>
		withClient(config, async (client) => {
			if (!input.incremental) {
				const { rows } = await readTopic(client, config, null, input.limit);
				return { rows, cursor: null };
			}
			const state = (input.cursor as KafkaState | null) ?? { offsets: null as unknown as Offsets, rows: [] };
			const room = input.limit - state.rows.length;
			if (room <= 0) return { rows: state.rows, cursor: state };
			const { rows, offsets } = await readTopic(client, config, state.offsets, room);
			const all = [...state.rows, ...rows];
			return { rows: all, cursor: { offsets, rows: all } satisfies KafkaState };
		}),
};

defineFamily(kafkaKind);

const pumpNamespace = "connector-family-pump";
const pumping = new Map<string, Promise<unknown>>();

export const pumpKey = (viewRid: string, config: Record<string, unknown>) =>
	`${viewRid}:${text(config, "brokers")}:${text(config, "topic")}`;

export const pumpToStream = async (
	config: Record<string, unknown>,
	viewRid: string,
	append: (values: Array<Record<string, unknown>>) => void | Promise<void>,
	limit = 10000,
) => {
	const key = pumpKey(viewRid, config);
	const run = (pumping.get(key) ?? Promise.resolve()).catch(() => undefined).then(async () => {
		const saved = await kvGet<{ offsets: Offsets }>(pumpNamespace, key);
		const { rows, offsets } = await withClient(config, (client) =>
			readTopic(client, config, saved?.offsets ?? null, limit),
		);
		if (rows.length > 0) await append(rows);
		await kvSet(pumpNamespace, key, { offsets });
		return { appended: rows.length, offsets };
	});
	pumping.set(key, run);
	try {
		return await run;
	} finally {
		if (pumping.get(key) === run) pumping.delete(key);
	}
};
