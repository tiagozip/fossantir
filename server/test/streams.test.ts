import { expect, test } from "bun:test";
import { branches, resources, transactions } from "../lib/store";
import catalog from "../services/foundry-stream-catalog";
import proxy, { upgradeStreamProxy } from "../services/foundry-stream-proxy";
import gateway from "../services/graphql-gateway";

const origin = "http://localhost:5322";

const call = async (
	service: typeof catalog | typeof proxy,
	prefix: string,
	method: string,
	path: string,
	data?: unknown,
) => {
	const url = new URL(`${origin}${prefix}${path}`);
	const response = await service.handle({
		url,
		path: url.pathname,
		method,
		req: new Request(url, { method }),
		body: async () => data,
	});
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

const cat = (method: string, path: string, data?: unknown) =>
	call(catalog, "/stream-catalog/api", method, path, data);
const prx = (method: string, path: string, data?: unknown) =>
	call(proxy, "/stream-proxy/api", method, path, data);

const dataset = () => {
	const rid = `ri.foundry.main.dataset.stream-${crypto.randomUUID()}`;
	resources.push({
		rid,
		name: rid,
		type: "dataset",
		parent: "ri.compass.main.folder.datasets",
		createdBy: "test",
		createdAt: new Date().toISOString(),
		updatedAt: new Date().toISOString(),
	} as (typeof resources)[number]);
	branches.push({
		id: "master",
		rid: `ri.foundry.main.branch.${crypto.randomUUID()}`,
		datasetRid: rid,
		parentBranchId: null,
		createdAt: new Date().toISOString(),
	});
	return rid;
};

const create = async (rid: string) =>
	(await (
		await cat("POST", "/catalog/streams3", { datasetRid: rid })
	).json()) as {
		viewRid: string;
	};

const gql = async (query: string, variables: unknown) => {
	const url = new URL("http://localhost/graphql-gateway/api/bulk");
	const response = await gateway.handle({
		url,
		path: url.pathname,
		method: "POST",
		req: new Request(url, { method: "POST" }),
		body: async () => ({
			operations: { op: query },
			requests: [{ hash: "op", variables }],
		}),
	});
	return JSON.parse((await response?.text())?.trim().slice(5) ?? "").data;
};

test("a dataset that is not a stream answers the latest view lookup with 204", async () => {
	const rid = dataset();
	const response = await cat(
		"GET",
		`/catalog/streams/${rid}/branches/master/views/latest`,
	);
	expect(response.status).toBe(204);
	const data = await gql(
		'query($rid: RID!){catalogDataset(rid:$rid){isStreaming branch(branchName:"master"){stream @optional{latestView{rid}}}}}',
		{ rid },
	);
	expect(data.catalogDataset?.isStreaming ?? false).toBe(false);
});

test("the latest view lookup carries the view and stream settings the dataset page reads", async () => {
	const rid = dataset();
	const { viewRid } = await create(rid);
	const found = await (
		await cat("GET", `/catalog/streams/${rid}/branches/master/views/latest`)
	).json();
	expect(found.view.viewRid).toBe(viewRid);
	expect(found.view.isRaw).toBe(false);
	expect(found.view.rawTelemetryContainerRid).toBeUndefined();
	expect(found.streamSettings.partitions).toBe(1);
});

test("storage, read bundle, queue and producer properties describe the local queue", async () => {
	const rid = dataset();
	const stream = await create(rid);
	const base = `/catalog/streams/${rid}/branches/master/views`;
	const latest = await (await cat("GET", `${base}/latest/storage`)).json();
	expect(latest.storageLocation.viewRid).toBe(stream.viewRid);
	const byView = await (
		await cat("GET", `/catalog/streams/views/${stream.viewRid}/storage`)
	).json();
	expect(byView).toEqual(latest);
	const named = await (
		await cat("GET", `${base}/${stream.viewRid}/storage`)
	).json();
	expect(named).toEqual(latest);
	const bundle = await (await cat("GET", `${base}/latest/readBundle`)).json();
	expect(bundle.storageLocation.viewRid).toBe(stream.viewRid);
	expect(bundle.endOffsets).toEqual({ 0: 0 });
	const queue = await (
		await cat(
			"GET",
			`/catalog/streams/views/${stream.viewRid}/queueSystems/connectionProperties`,
		)
	).json();
	expect(queue.topic).toBe(latest.storageLocation.topic);
	const producer = await (
		await cat(
			"GET",
			`/catalog/streams/views/${stream.viewRid}/kakfaProducerProperties`,
		)
	).json();
	expect(producer.properties["fossantir.proxy.api"]).toBe(
		`${origin}/stream-proxy/api`,
	);
	expect(
		(
			await cat(
				"GET",
				`/catalog/streams/views/ri.stream-catalog.main.view.none/storage`,
			)
		).status,
	).toBe(404);
	expect(
		(
			await cat("POST", "/catalog/streams/fastMerge", {
				viewRid: stream.viewRid,
			})
		).status,
	).toBe(204);
	expect(
		(await cat("POST", "/catalog/streams/fastMerge", { viewRid: "none" }))
			.status,
	).toBe(404);
});

test("records written through the proxy move offsets and survive a topic reset boundary", async () => {
	const rid = dataset();
	const { viewRid } = await create(rid);
	const base = `/streams/${rid}/views/${viewRid}`;
	const one = await (
		await prx("POST", `/streams/${rid}/branches/master/jsonRecord`, {
			id: 1,
			timestamp: 10,
		})
	).json();
	expect(one).toEqual({ partitionId: 0, offset: 0 });
	expect(
		(
			await prx("POST", `${base}/jsonRecords`, [
				{ value: { id: 2, timestamp: 20 } },
				{ id: 3, timestamp: 30 },
			])
		).status,
	).toBe(204);
	expect(
		(await prx("POST", `${base}/json`, { records: [{ id: 4, timestamp: 40 }] }))
			.status,
	).toBe(204);
	expect(
		await (await prx("GET", `/transactional${base}/offsets/end`)).json(),
	).toEqual({ 0: 4 });
	const read = await (
		await prx("GET", `${base}/partition/0/records?limit=2&startOffset=1`)
	).json();
	expect(read.map((item: { offset: number }) => item.offset)).toEqual([1, 2]);
	const v2 = await (
		await prx("GET", `${base}/partition/0/recordsV2?startOffset=3`)
	).json();
	expect(v2.records[0]).toEqual({ offset: 3, value: { id: 4, timestamp: 40 } });
	const latest = await (
		await prx("GET", `/streams/${rid}/branches/master/records?limit=2`)
	).json();
	expect(latest.records.map((item: { offset: number }) => item.offset)).toEqual(
		[2, 3],
	);
	const partitions = await (await prx("GET", base)).json();
	expect(partitions.partitions).toEqual([
		{ partitionId: 0, startOffset: 0, endOffset: 4 },
	]);
	const meta = await (
		await prx("GET", `/transactional${base}/metadata/0`)
	).json();
	expect(meta.endOffset).toBe(4);
	expect((await prx("GET", `${base}/partition/9/records`)).status).toBe(400);
	expect((await prx("POST", `${base}/jsonRecords`, "nope")).status).toBe(400);
	expect(
		(await prx("GET", `/streams/${rid}/views/missing/partition/0/records`))
			.status,
	).toBe(404);
	expect(
		await cat("GET", `/catalog/streams/views/${viewRid}/endOffsets`).then((r) =>
			r.json(),
		),
	).toEqual({ 0: 4 });
	await cat("POST", `/catalog/streams/views/${viewRid}/reset/topic`, {});
	expect(
		await (await prx("GET", `/transactional${base}/offsets/end`)).json(),
	).toEqual({ 0: 4 });
	const after = await (await prx("GET", `${base}/partition/0/records`)).json();
	expect(after).toEqual([]);
	await prx("POST", `/streams/${rid}/branches/master/jsonRecord`, { id: 5 });
	const next = await (
		await prx("GET", `${base}/partition/0/records?startOffset=0`)
	).json();
	expect(next[0].offset).toBe(4);
});

test("the dataset graphql branch exposes the stream's latest view once it exists", async () => {
	const rid = dataset();
	const query =
		'query($rid: RID!){catalogDataset(rid:$rid){isStreaming branch(branchName:"master"){stream @optional{latestView{rid numberOfPartitions}}}}}';
	const { viewRid } = await create(rid);
	const data = await gql(query, { rid });
	expect(data.catalogDataset.isStreaming).toBe(true);
	expect(data.catalogDataset.branch.stream.latestView.rid).toBe(viewRid);
	expect(data.catalogDataset.branch.stream.latestView.numberOfPartitions).toBe(
		1,
	);
});

test("live records socket replays the backlog, pushes new records and ignores keepAlive", async () => {
	const rid = dataset();
	const { viewRid } = await create(rid);
	await prx("POST", `/streams/${rid}/views/${viewRid}/jsonRecords`, [
		{ id: 1, timestamp: 1 },
	]);
	const server = Bun.serve({
		port: 0,
		fetch: (req, srv) => upgradeStreamProxy(req, srv, new URL(req.url)),
		websocket: {
			open: (ws) => (ws.data as { open: (w: unknown) => void }).open(ws),
			message: (ws, m) =>
				(ws.data as { message: (w: unknown, m: unknown) => void }).message(
					ws,
					m,
				),
			close: (ws) => (ws.data as { close: (w: unknown) => void }).close(ws),
		},
	});
	try {
		const url = `ws://localhost:${server.port}/stream-proxy/ws/${viewRid}/liveRecords?pollLimit=10&startOffset=0&deflationConfig=true`;
		const socket = new WebSocket(url, ["Bearer-token"]);
		const messages: {
			type: string;
			records: { records: { offset: number }[] };
		}[] = [];
		socket.onmessage = (event) => messages.push(JSON.parse(String(event.data)));
		await new Promise((resolve, reject) => {
			socket.onopen = resolve;
			socket.onerror = reject;
		});
		expect(socket.protocol).toBe("Bearer-token");
		for (let i = 0; i < 50 && !messages.length; i++) await Bun.sleep(20);
		expect(messages[0].type).toBe("records");
		expect(messages[0].records.records.map((r) => r.offset)).toEqual([0]);
		socket.send(JSON.stringify({ type: "keepAlive", keepAlive: {} }));
		await prx("POST", `/streams/${rid}/views/${viewRid}/jsonRecords`, [
			{ id: 2, timestamp: 2 },
		]);
		for (let i = 0; i < 50 && messages.length < 2; i++) await Bun.sleep(20);
		expect(messages[1].records.records.map((r) => r.offset)).toEqual([1]);
		expect(messages).toHaveLength(2);
		socket.close();
		const missing = await fetch(
			`http://localhost:${server.port}/stream-proxy/ws/ri.none/liveRecords`,
		);
		expect(missing.status).toBe(404);
	} finally {
		server.stop(true);
	}
});

test("hanging transactions metadata and queue/view transaction abort remediate open transactions", async () => {
	const rid = dataset();
	const { viewRid } = await create(rid);

	const initial = await (
		await cat("GET", `/catalog/streams/views/${viewRid}/transactions/hanging`)
	).json();
	expect(initial.hangingTransactions).toEqual([]);
	expect(initial.values).toEqual([]);

	const writeRes = await prx(
		"POST",
		`/transactional/streams/${rid}/views/${viewRid}/jsonRecords`,
		{
			transactionId: "queue-txn-1",
			checkpointId: 7,
			records: [{ id: 10, timestamp: 100 }],
		},
	);
	expect(writeRes.status).toBe(204);

	const openCatalogTxn = {
		rid: `ri.foundry.main.transaction.${crypto.randomUUID()}`,
		datasetRid: rid,
		branchId: "master",
		status: "OPEN" as const,
		type: "APPEND" as const,
		startedAt: "2026-03-01T12:00:00.000Z",
		closedAt: null,
	};
	transactions.push(openCatalogTxn);

	const hanging = await (
		await cat("GET", `/catalog/streams/views/${viewRid}/transactions/hanging`)
	).json();
	expect(hanging.hangingTransactions).toHaveLength(2);
	expect(
		hanging.hangingTransactions.find(
			(item: { transactionalId: { id: string } }) =>
				item.transactionalId.id === "queue-txn-1",
		),
	).toMatchObject({
		transactionalId: { id: "queue-txn-1", checkpointId: 7 },
		transactionId: "queue-txn-1",
		checkpointId: 7,
	});
	expect(
		hanging.hangingTransactions.find(
			(item: { transactionalId: { id: string } }) =>
				item.transactionalId.id === openCatalogTxn.rid,
		),
	).toMatchObject({
		transactionalId: { id: openCatalogTxn.rid, checkpointId: 1 },
		transactionId: openCatalogTxn.rid,
		checkpointId: 1,
		lastTimestamp: "2026-03-01T12:00:00.000Z",
	});

	expect(
		(
			await cat(
				"PUT",
				`/catalog/streams/views/${viewRid}/transactional/abort`,
				{},
			)
		).status,
	).toBe(400);
	expect(
		(
			await cat(
				"PUT",
				`/catalog/streams/views/${viewRid}/transactional/abort`,
				{ transactionId: "missing-txn" },
			)
		).status,
	).toBe(404);

	const abortQueueRes = await cat(
		"PUT",
		`/catalog/streams/views/${viewRid}/transactional/abort`,
		{ transactionId: "queue-txn-1" },
	);
	expect(abortQueueRes.status).toBe(204);

	const afterQueueAbort = await (
		await cat("GET", `/catalog/streams/views/${viewRid}/transactions/hanging`)
	).json();
	expect(afterQueueAbort.hangingTransactions).toHaveLength(1);
	expect(afterQueueAbort.hangingTransactions[0].transactionalId.id).toBe(
		openCatalogTxn.rid,
	);

	const abortViewRes = await cat(
		"POST",
		`/catalog/streams/views/${viewRid}/transactions/abort`,
		{},
	);
	expect(abortViewRes.status).toBe(204);
	expect(openCatalogTxn.status).toBe("ABORTED");
	expect(openCatalogTxn.closedAt).not.toBeNull();

	const afterViewAbort = await (
		await cat("GET", `/catalog/streams/views/${viewRid}/transactions/hanging`)
	).json();
	expect(afterViewAbort.hangingTransactions).toEqual([]);
});

test("an ontology direct source answers the latest view lookup with 204", async () => {
	const response = await cat(
		"GET",
		"/catalog/streams/ri.ontology.main.direct-source.flights/branches/master/views/latest",
	);
	expect(response.status).toBe(204);
});
