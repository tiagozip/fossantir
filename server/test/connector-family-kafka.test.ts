import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { createConnector, sync } from "../lib/connectors";
import { familyKind, resetState } from "../lib/family/core";
import "../lib/family/kinds";
import { pumpToStream } from "../lib/family/kafka";
import { KafkaClient, parseRecordBatches } from "../lib/family/kafka-wire";
import { appendKeyed, readRecords, registerStream } from "../lib/streams";
import familyService from "../services/connector-family";

const zig = (value: number) => {
	let z = BigInt(value) << 1n;
	if (value < 0) z = ~z;
	const out: number[] = [];
	while (z >= 0x80n) {
		out.push(Number(z & 0x7fn) | 0x80);
		z >>= 7n;
	}
	out.push(Number(z));
	return Buffer.from(out);
};

const record = (offsetDelta: number, key: string | null, value: string | null) => {
	const body = Buffer.concat([
		Buffer.from([0]),
		zig(0),
		zig(offsetDelta),
		key === null ? zig(-1) : Buffer.concat([zig(Buffer.byteLength(key)), Buffer.from(key)]),
		value === null ? zig(-1) : Buffer.concat([zig(Buffer.byteLength(value)), Buffer.from(value)]),
		zig(1),
		zig(1),
		Buffer.from("h"),
		zig(1),
		Buffer.from("v"),
	]);
	return Buffer.concat([zig(body.length), body]);
};

const batch = (
	base: number,
	records: Buffer[],
	opts: { gzip?: boolean; control?: boolean; codec?: number } = {},
) => {
	const raw = Buffer.concat(records);
	const body = opts.gzip ? gzipSync(raw) : raw;
	const header = Buffer.alloc(49);
	header.writeInt32BE(0, 0);
	header.writeInt8(2, 4);
	header.writeInt32BE(0, 5);
	header.writeInt16BE((opts.codec ?? (opts.gzip ? 1 : 0)) | (opts.control ? 0x20 : 0), 9);
	header.writeInt32BE(records.length - 1, 11);
	header.writeBigInt64BE(1_700_000_000_000n, 15);
	header.writeBigInt64BE(1_700_000_000_000n, 23);
	header.writeBigInt64BE(-1n, 31);
	header.writeInt16BE(-1, 39);
	header.writeInt32BE(-1, 41);
	header.writeInt32BE(records.length, 45);
	const content = Buffer.concat([header, body]);
	const frame = Buffer.alloc(12);
	frame.writeBigInt64BE(BigInt(base), 0);
	frame.writeInt32BE(content.length, 8);
	return Buffer.concat([frame, content]);
};

describe("kafka record batch parsing", () => {
	test("reads keys, values, null values and headers", () => {
		const data = batch(10, [record(0, "k1", '{"a":1}'), record(1, null, null)]);
		const out = parseRecordBatches(data, 3);
		expect(out.map((m) => [m.partition, m.offset, m.key?.toString(), m.value?.toString()])).toEqual([
			[3, 10, "k1", '{"a":1}'],
			[3, 11, undefined, undefined],
		]);
		expect(out[0].headers).toEqual([["h", "v"]]);
		expect(out[0].timestamp).toBe(1_700_000_000_000);
	});

	test("reads gzip compressed batches and several batches in a row", () => {
		const data = Buffer.concat([
			batch(0, [record(0, null, "a"), record(1, null, "b")], { gzip: true }),
			batch(2, [record(0, null, "c")]),
		]);
		expect(parseRecordBatches(data, 0).map((m) => [m.offset, m.value?.toString()])).toEqual([
			[0, "a"],
			[1, "b"],
			[2, "c"],
		]);
	});

	test("skips control batches and a truncated trailing batch", () => {
		const whole = batch(5, [record(0, null, "x")]);
		const data = Buffer.concat([
			batch(0, [record(0, null, "commit")], { control: true }),
			whole,
			whole.subarray(0, whole.length - 4),
		]);
		expect(parseRecordBatches(data, 0).map((m) => m.value?.toString())).toEqual(["x"]);
	});

	test("an unsupported codec is reported by name", () => {
		const data = batch(0, [record(0, null, "x")], { codec: 3 });
		expect(() => parseRecordBatches(data, 0)).toThrow("lz4 compression");
	});
});

const kafkaHome = process.env.FOSSANTIR_TEST_KAFKA_HOME ?? join(homedir(), ".cache/fossantir/runtimes/kafka_2.13-3.9.1");
let brokers = process.env.FOSSANTIR_TEST_KAFKA_BROKERS;
let privateDir = "";
let brokerProcess: ReturnType<typeof Bun.spawn> | undefined;
if (!brokers && existsSync(join(kafkaHome, "bin/kafka-server-start.sh"))) {
	privateDir = mkdtempSync(join(tmpdir(), "fossantir-kafka-"));
	const socket = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
	const port = socket.port;
	socket.stop(true);
	const controller = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
	const controllerPort = controller.port;
	controller.stop(true);
	const properties = join(privateDir, "server.properties");
	writeFileSync(properties, [
		"process.roles=broker,controller", "node.id=1", `controller.quorum.voters=1@127.0.0.1:${controllerPort}`,
		`listeners=PLAINTEXT://127.0.0.1:${port},CONTROLLER://127.0.0.1:${controllerPort}`,
		`advertised.listeners=PLAINTEXT://127.0.0.1:${port}`, "inter.broker.listener.name=PLAINTEXT",
		"controller.listener.names=CONTROLLER", "listener.security.protocol.map=CONTROLLER:PLAINTEXT,PLAINTEXT:PLAINTEXT",
		`log.dirs=${join(privateDir, "logs")}`, "offsets.topic.replication.factor=1",
		"transaction.state.log.replication.factor=1", "transaction.state.log.min.isr=1",
		"num.partitions=1", "auto.create.topics.enable=true",
	].join("\n"));
	const format = Bun.spawnSync([join(kafkaHome, "bin/kafka-storage.sh"), "format", "-t", crypto.randomUUID(), "-c", properties], { env: { ...process.env, KAFKA_HEAP_OPTS: "-Xmx256m" } });
	if (format.exitCode !== 0) throw new Error(format.stderr.toString());
	brokerProcess = Bun.spawn([join(kafkaHome, "bin/kafka-server-start.sh"), properties], {
		stdout: Bun.file(join(privateDir, "broker.log")), stderr: Bun.file(join(privateDir, "broker-error.log")),
		env: { ...process.env, KAFKA_HEAP_OPTS: "-Xms256m -Xmx512m" },
	});
	brokers = `127.0.0.1:${port}`;
	for (let attempt = 0; attempt < 100; attempt++) {
		const client = new KafkaClient({ brokers: [brokers], tls: false, verify: true, username: "", password: "", timeoutMs: 1000 });
		try { await client.topics(); client.close(); break; }
		catch (error) { client.close(); if (attempt === 99) throw error; await Bun.sleep(200); }
	}
	const create = Bun.spawnSync([join(kafkaHome, "bin/kafka-topics.sh"), "--bootstrap-server", brokers, "--create", "--if-not-exists", "--topic", "family-events", "--partitions", "1"]);
	if (create.exitCode !== 0) throw new Error(create.stderr.toString());
	const producer = Bun.spawn([join(kafkaHome, "bin/kafka-console-producer.sh"), "--bootstrap-server", brokers, "--topic", "family-events"], { stdin: new Blob(['{"id":1,"name":"a"}\n{"id":2,"name":"b"}\nnot json\n']), stdout: "ignore", stderr: "pipe" });
	const error = await new Response(producer.stderr).text();
	if (await producer.exited) throw new Error(error);
}
const container = process.env.FOSSANTIR_TEST_KAFKA_CONTAINER ?? "";
afterAll(async () => {
	if (brokerProcess) { brokerProcess.kill(); await brokerProcess.exited; }
	if (privateDir) rmSync(privateDir, { recursive: true, force: true });
});
const gzTopic = `family-gz-${Date.now()}`;
const live = brokers ? describe : describe.skip;

const kafkaBin = process.env.FOSSANTIR_TEST_KAFKA_BIN ?? (privateDir ? join(kafkaHome, "bin") : undefined);
const kafkaCommand = (script: string, input = false) =>
	kafkaBin
		? [`${kafkaBin}/${script}`]
		: ["docker", "exec", ...(input ? ["-i"] : []), container, `/opt/kafka/bin/${script}`];
const bootstrap = kafkaBin ? String(brokers) : "localhost:9094";

const produce = async (topic: string, lines: string[], extra: string[] = []) => {
	const proc = Bun.spawn(
		[...kafkaCommand("kafka-console-producer.sh", true), "--bootstrap-server", bootstrap, "--topic", topic, ...extra],
		{ stdin: new Blob([`${lines.join("\n")}\n`]), stdout: "ignore", stderr: "pipe" },
	);
	const error = await new Response(proc.stderr).text();
	if ((await proc.exited) !== 0) throw new Error(`kafka producer failed: ${error}`);
};

live("kafka against a real broker", () => {
	const kind = () => {
		const k = familyKind("kafka");
		if (!k) throw new Error("kafka family kind missing");
		return k;
	};
	const config = (extra: Record<string, unknown> = {}) => ({
		brokers,
		topic: "family-events",
		...extra,
	});

	test("tests the connection and lists topics", async () => {
		expect(await kind().test(config())).toBe("connected");
		const topics = await kind().explore(config(), "");
		expect(topics.map((t) => t.name)).toContain("family-events");
		await expect(kind().test(config({ topic: "no-such-topic" }))).rejects.toThrow("topic not found");
	});

	test("infers columns from json messages", async () => {
		const columns = await kind().infer(config(), {});
		const names = columns.map((c) => c.name);
		expect(names.slice(0, 4)).toEqual(["partition", "offset", "timestamp", "key"]);
		expect(names).toContain("id");
		expect(names).toContain("name");
	});

	test("reads every partition and keeps non json values as text", async () => {
		const out = await kind().read(config(), { limit: 100, cursor: null, incremental: false });
		expect(out.rows).toHaveLength(3);
		const values = out.rows.map((r) => r.name ?? r.value).sort();
		expect(values).toEqual(["a", "b", "not json"]);
		expect(typeof out.rows[0].timestamp).toBe("string");
	});

	test("incremental sync reads only new messages and survives gzip batches", async () => {
		const cfg = config({ topic: gzTopic });
		const create = Bun.spawn(
			[...kafkaCommand("kafka-topics.sh"), "--bootstrap-server", bootstrap, "--create", "--if-not-exists", "--topic", gzTopic, "--partitions", "1"],
			{ stdout: "ignore", stderr: "pipe" },
		);
		const error = await new Response(create.stderr).text();
		if ((await create.exited) !== 0) throw new Error(`kafka topic creation failed: ${error}`);
		await resetState(kind(), cfg);
		await produce(gzTopic, ['{"n":1}', '{"n":2}'], ["--producer-property", "compression.type=gzip"]);
		const connector = createConnector({ name: "kafka gz", kind: "kafka", config: cfg });
		if (!connector) throw new Error("connector missing");
		expect((await sync(connector)).rowCount).toBe(2);
		expect((await sync(connector)).rowCount).toBe(2);
		await produce(gzTopic, ['{"n":3}']);
		expect((await sync(connector)).rowCount).toBe(3);
		await resetState(kind(), cfg);
	});

	test("startFrom latest skips existing messages", async () => {
		const out = await kind().read(config({ startFrom: "latest" }), {
			limit: 100,
			cursor: null,
			incremental: true,
		});
		expect(out.rows).toHaveLength(0);
	});

	test("pump appends new messages to a stream once", async () => {
		const seen: Array<Record<string, unknown>> = [];
		const viewRid = `ri.stream.main.view.${crypto.randomUUID()}`;
		registerStream({ datasetRid: `ri.foundry.main.dataset.${crypto.randomUUID()}`, branch: "master", viewRid, createdBy: "test", createdAt: new Date().toISOString(), isActive: true, settings: { partitions: 1 } });
		const append = (values: Array<Record<string, unknown>>) => { seen.push(...values); appendKeyed(viewRid, values); };
		const first = await pumpToStream(config({ topic: gzTopic }), viewRid, append);
		expect(first.appended).toBe(3);
		const second = await pumpToStream(config({ topic: gzTopic }), viewRid, append);
		expect(second.appended).toBe(0);
		expect(seen).toHaveLength(3);
		await produce(gzTopic, ['{"n":4}']);
		const [third, overlap] = await Promise.all([
			pumpToStream(config({ topic: gzTopic }), viewRid, append),
			pumpToStream(config({ topic: gzTopic }), viewRid, append),
		]);
		expect(third.appended).toBe(1);
		expect(overlap.appended).toBe(0);
		expect(seen.at(-1)?.n).toBe(4);
		expect(readRecords(viewRid, 0, 0, 10).map((record) => record.value.n)).toEqual([1, 2, 3, 4]);
		await produce(gzTopic, ['{"n":5}']);
		const path = "/fossantir/api/connectors/family/kafka/pump";
		const url = new URL(`http://localhost${path}`);
		const response = await familyService.handle({ path, url, method: "POST", req: new Request(url, { method: "POST" }), body: async () => ({ config: config({ topic: gzTopic }), viewRid }) }) as Response;
		expect(response.status).toBe(200);
		expect((await response.json()).appended).toBe(1);
		expect(readRecords(viewRid, 0, 0, 10).map((record) => record.value.n)).toEqual([1, 2, 3, 4, 5]);
	});
});

test("kafka requires brokers and a safe topic name", async () => {
	await expect(familyKind("kafka")?.test({})).rejects.toThrow("brokers");
	await expect(
		familyKind("kafka")?.read(
			{ brokers: "127.0.0.1:1", topic: "../x" },
			{ limit: 1, cursor: null, incremental: false },
		),
	).rejects.toThrow("not allowed");
});
