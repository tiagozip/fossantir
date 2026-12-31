import { expect, test } from "bun:test";
import { branches, resources, schemas } from "../lib/store";
import catalog from "../services/foundry-stream-catalog";
import proxy, {
	MAX_RECORD_BYTES,
	SLOW_CONSUMER_CLOSE_CODE,
	streamProxyLiveData,
	upgradeStreamProxy,
} from "../services/foundry-stream-proxy";

const origin = "http://localhost:5322";

const call = async (
	service: typeof catalog | typeof proxy,
	prefix: string,
	method: string,
	path: string,
	data?: unknown,
	headers?: Record<string, string>,
	signal?: AbortSignal,
) => {
	const url = new URL(`${origin}${prefix}${path}`);
	const response = await service.handle({
		url,
		path: url.pathname,
		method,
		req: new Request(url, { method, headers, signal }),
		body: async () => data,
	});
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

const prx = (
	method: string,
	path: string,
	data?: unknown,
	headers?: Record<string, string>,
	signal?: AbortSignal,
) => call(proxy, "/stream-proxy/api", method, path, data, headers, signal);

const setup = async (withSchema = true) => {
	const rid = `ri.foundry.main.dataset.ingest-${crypto.randomUUID()}`;
	const now = new Date().toISOString();
	resources.push({
		rid,
		name: rid,
		type: "dataset",
		parent: "ri.compass.main.folder.datasets",
		createdBy: "test",
		createdAt: now,
		updatedAt: now,
	} as (typeof resources)[number]);
	branches.push({
		id: "master",
		rid: `ri.foundry.main.branch.${crypto.randomUUID()}`,
		datasetRid: rid,
		parentBranchId: null,
		createdAt: now,
	});
	if (withSchema)
		schemas.push({
			datasetRid: rid,
			branchId: "master",
			fields: [
				{ name: "id", type: "INTEGER", nullable: false },
				{ name: "label", type: "STRING", nullable: true },
				{ name: "at", type: "TIMESTAMP", nullable: true },
				{ name: "ok", type: "BOOLEAN", nullable: true },
			],
		});
	const created = (await (
		await call(catalog, "/stream-catalog/api", "POST", "/catalog/streams3", {
			datasetRid: rid,
		})
	).json()) as { viewRid: string };
	return { rid, viewRid: created.viewRid, base: `/streams/${rid}/views/${created.viewRid}` };
};

test("valid batches are coerced against the schema and acked with offsets", async () => {
	const { base } = await setup();
	const response = await prx("POST", `${base}/publish`, [
		{ id: "7", label: 12, ok: "true", at: 1700000000000 },
		{ id: 8 },
	]);
	expect(response.status).toBe(200);
	const ack = await response.json();
	expect(ack).toMatchObject({
		partitionId: 0,
		firstOffset: 0,
		lastOffset: 1,
		count: 2,
		nextOffset: 2,
		duplicate: false,
	});
	const read = await (
		await prx("GET", `${base}/partition/0/recordsV2?startOffset=0`)
	).json();
	expect(read.records[0].value).toEqual({
		id: 7,
		label: "12",
		ok: true,
		at: "2023-11-14T22:13:20.000Z",
	});
	expect(read.records[1].value.label).toBeNull();
	expect(read.nextOffset).toBe(2);
});

test("invalid records are rejected with a conjure 400 naming the field and nothing is written", async () => {
	const { base } = await setup();
	const bad = await prx("POST", `${base}/publish`, [
		{ id: 1 },
		{ id: "abc" },
	]);
	expect(bad.status).toBe(400);
	const body = await bad.json();
	expect(body.errorCode).toBe("INVALID_ARGUMENT");
	expect(body.errorName).toBe("StreamProxyService:InvalidRecords");
	expect(body.parameters).toMatchObject({ index: 1, field: "id" });
	const missing = await prx("POST", `${base}/jsonRecords`, [{ label: "x" }]);
	expect(missing.status).toBe(400);
	expect((await missing.json()).parameters).toMatchObject({
		index: 0,
		field: "id",
		reason: "required",
	});
	const notRecords = await prx("POST", `${base}/jsonRecords`, [1, 2]);
	expect(notRecords.status).toBe(400);
	const read = await (await prx("GET", `${base}/partition/0/recordsV2`)).json();
	expect(read.records).toEqual([]);
});

test("oversized records and batches answer 413", async () => {
	const { base } = await setup(false);
	const big = await prx("POST", `${base}/publish`, [
		{ blob: "x".repeat(MAX_RECORD_BYTES + 1) },
	]);
	expect(big.status).toBe(413);
	expect((await big.json()).errorCode).toBe("REQUEST_ENTITY_TOO_LARGE");
	const many = await prx(
		"POST",
		`${base}/publish`,
		Array.from({ length: 5001 }, (_, id) => ({ id })),
	);
	expect(many.status).toBe(413);
});

test("a repeated idempotency key replays the ack without writing and a changed payload conflicts", async () => {
	const { base } = await setup();
	const headers = { "idempotency-key": "batch-1" };
	const first = await (
		await prx("POST", `${base}/publish`, [{ id: 1 }, { id: 2 }], headers)
	).json();
	expect(first.duplicate).toBe(false);
	const second = await (
		await prx("POST", `${base}/publish`, [{ id: 1 }, { id: 2 }], headers)
	).json();
	expect(second).toMatchObject({
		firstOffset: 0,
		lastOffset: 1,
		count: 2,
		duplicate: true,
	});
	const read = await (await prx("GET", `${base}/partition/0/recordsV2`)).json();
	expect(read.records).toHaveLength(2);
	const conflict = await prx("POST", `${base}/publish`, [{ id: 3 }], headers);
	expect(conflict.status).toBe(409);
	const legacy = await prx("POST", `${base}/jsonRecords`, [{ id: 4 }]);
	expect(legacy.status).toBe(204);
	expect(legacy.headers.get("x-first-offset")).toBe("2");
});

test("reads start at an offset and long polls wake on append or time out", async () => {
	const { base } = await setup(false);
	await prx("POST", `${base}/jsonRecords`, [{ n: 0 }, { n: 1 }, { n: 2 }]);
	const tail = await (
		await prx("GET", `${base}/partition/0/recordsV2?offset=1&limit=1`)
	).json();
	expect(tail.records.map((r: { offset: number }) => r.offset)).toEqual([1]);
	expect(tail.nextOffset).toBe(2);
	const latest = await prx(
		"GET",
		`${base}/partition/0/records?startOffset=latest`,
	);
	expect(await latest.json()).toEqual([]);
	expect(latest.headers.get("x-next-offset")).toBe("3");

	const started = Date.now();
	const empty = await (
		await prx("GET", `${base}/partition/0/recordsV2?startOffset=3&timeoutMs=150`)
	).json();
	expect(empty.records).toEqual([]);
	expect(Date.now() - started).toBeGreaterThanOrEqual(120);

	const waiting = prx(
		"GET",
		`${base}/partition/0/recordsV2?startOffset=3&timeoutMs=5000`,
	);
	await Bun.sleep(50);
	await prx("POST", `${base}/jsonRecords`, [{ n: 3 }]);
	const woke = await (await waiting).json();
	expect(woke.records.map((r: { offset: number }) => r.offset)).toEqual([3]);
	expect(Date.now() - started).toBeLessThan(3000);

	const controller = new AbortController();
	const aborted = prx(
		"GET",
		`${base}/partition/0/recordsV2?startOffset=4&timeoutMs=5000`,
		undefined,
		undefined,
		controller.signal,
	);
	await Bun.sleep(30);
	controller.abort();
	expect((await (await aborted).json()).records).toEqual([]);
});

test("consumer groups commit offsets, resume from them and validate bounds", async () => {
	const { base } = await setup(false);
	await prx(
		"POST",
		`${base}/jsonRecords`,
		Array.from({ length: 5 }, (_, n) => ({ n })),
	);
	const fresh = await (await prx("GET", `${base}/groups/g1/offsets`)).json();
	expect(fresh.offsets).toEqual({ 0: 0 });
	expect(fresh.lag).toEqual({ 0: 5 });
	const first = await (
		await prx("GET", `${base}/groups/g1/records?limit=2`)
	).json();
	expect(first.records.map((r: { offset: number }) => r.offset)).toEqual([0, 1]);
	const committed = await (
		await prx("POST", `${base}/groups/g1/offsets`, { offsets: { 0: 2 } })
	).json();
	expect(committed.offsets).toEqual({ 0: 2 });
	expect(committed.lag).toEqual({ 0: 3 });
	const resumed = await (
		await prx("GET", `${base}/groups/g1/records?limit=10&autoCommit=true`)
	).json();
	expect(resumed.records.map((r: { offset: number }) => r.offset)).toEqual([2, 3, 4]);
	expect(resumed.nextOffset).toBe(5);
	expect((await (await prx("GET", `${base}/groups/g1/offsets`)).json()).offsets).toEqual({ 0: 5 });
	const other = await (await prx("GET", `${base}/groups/g2/offsets`)).json();
	expect(other.offsets).toEqual({ 0: 0 });
	const past = await prx("POST", `${base}/groups/g1/offsets`, {
		partitionId: 0,
		offset: 99,
	});
	expect(past.status).toBe(400);
	expect((await past.json()).errorName).toBe("StreamProxyService:InvalidOffset");
	const badName = await prx("GET", `${base}/groups/${encodeURIComponent("a b")}/offsets`);
	expect(badName.status).toBe(400);
	const polled = prx("GET", `${base}/groups/g1/records?timeoutMs=5000`);
	await Bun.sleep(40);
	await prx("POST", `${base}/jsonRecords`, [{ n: 5 }]);
	expect(
		(await (await polled).json()).records.map((r: { offset: number }) => r.offset),
	).toEqual([5]);
});

test("two websocket subscribers both receive pushes and a slow consumer is closed with 4429", async () => {
	const { base, viewRid } = await setup(false);
	await prx("POST", `${base}/jsonRecords`, [{ n: 0 }]);
	const server = Bun.serve({
		port: 0,
		fetch: (req, srv) => upgradeStreamProxy(req, srv, new URL(req.url)),
		websocket: {
			open: (ws) => (ws.data as { open: (w: unknown) => void }).open(ws),
			message: (ws, m) =>
				(ws.data as { message: (w: unknown, m: unknown) => void }).message(ws, m),
			close: (ws) => (ws.data as { close: (w: unknown) => void }).close(ws),
		},
	});
	try {
		const connect = async () => {
			const socket = new WebSocket(
				`ws://localhost:${server.port}/stream-proxy/ws/${viewRid}/liveRecords?pollLimit=10&startOffset=0`,
			);
			const offsets: number[] = [];
			socket.onmessage = (event) => {
				for (const r of JSON.parse(String(event.data)).records.records)
					offsets.push(r.offset);
			};
			await new Promise((resolve, reject) => {
				socket.onopen = resolve;
				socket.onerror = reject;
			});
			return { socket, offsets };
		};
		const a = await connect();
		const b = await connect();
		for (let i = 0; i < 50 && (!a.offsets.length || !b.offsets.length); i++)
			await Bun.sleep(20);
		await prx("POST", `${base}/jsonRecords`, [{ n: 1 }, { n: 2 }]);
		for (let i = 0; i < 50 && (a.offsets.length < 3 || b.offsets.length < 3); i++)
			await Bun.sleep(20);
		expect(a.offsets).toEqual([0, 1, 2]);
		expect(b.offsets).toEqual([0, 1, 2]);
		a.socket.close();
		b.socket.close();
	} finally {
		server.stop(true);
	}

	let closed: [number, string] | undefined;
	let buffered = 0;
	const slow = {
		data: streamProxyLiveData(viewRid, 10, 0, 10),
		send: () => 1,
		getBufferedAmount: () => buffered,
		close: (code: number, reason: string) => {
			closed = [code, reason];
		},
	};
	slow.data.open(slow as never);
	expect(closed).toBeUndefined();
	buffered = 1000;
	await prx("POST", `${base}/jsonRecords`, [{ n: 3 }]);
	expect(closed?.[0]).toBe(SLOW_CONSUMER_CLOSE_CODE);
	expect(slow.data.unsubscribe).toBeUndefined();
	await prx("POST", `${base}/jsonRecords`, [{ n: 4 }]);
});
