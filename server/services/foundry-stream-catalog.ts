import { authorize, READ, requireWrite, WRITE } from "../lib/access";
import { conflict, invalidArgument, permissionDenied } from "../lib/conjure";
import { createDatasetIn } from "../lib/dataset-write";
import {
	byRid,
	childrenOf,
	type Field,
	isDataset,
	me,
	now,
	scheduleFlush,
	schemas,
	transactions,
	txnsOf,
} from "../lib/store";
import {
	allStreams,
	clearQueueTransactions,
	endOffsets,
	hangingTransactions,
	hasStream,
	latestStream,
	latestViewRid,
	partitionIds,
	registerStream,
	removeStream,
	resetStream,
	type Stream,
	startOffsets,
	streamByView,
	updateStream,
} from "../lib/streams";
import { type Ctx, json, type Service } from "../router";

const queueSystem = "FOSSANTIR_LOCAL";
const prefix = "/stream-catalog/api";
const missing = (thing: string) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: `StreamCatalogService:${thing}NotFound`,
		},
		{ status: 404 },
	);

const isDirectSource = (rid: string) =>
	rid.startsWith("ri.ontology.main.direct-source.");

const topicOf = (stream: Stream) => `fossantir.${stream.viewRid}`;

const storageLocation = (stream: Stream) => ({
	datasetRid: stream.datasetRid,
	branch: stream.branch,
	viewRid: stream.viewRid,
	queueSystem,
	topic: topicOf(stream),
	partitions: partitionIds(stream.viewRid).length,
});

const present = (stream: Stream) => ({
	...stream,
	view: {
		viewRid: stream.viewRid,
		datasetRid: stream.datasetRid,
		branch: stream.branch,
		branchId: stream.branch,
		isRaw: stream.isRaw ?? false,
		isActive: stream.isActive,
		createdAt: stream.createdAt,
	},
	streamSettings: {
		partitions: partitionIds(stream.viewRid).length,
		streamTypes: [],
		...stream.settings,
	},
});

const logicalMapping = (stream: Stream) =>
	Object.fromEntries(partitionIds(stream.viewRid).map((id) => [id, topicOf(stream)]));

const connectionProperties = (ctx: Ctx, stream: Stream) => ({
	queueSystem,
	topic: topicOf(stream),
	properties: {
		"fossantir.proxy.api": `${ctx.url.origin}/stream-proxy/api`,
		"fossantir.proxy.ws": `${ctx.url.origin.replace(/^http/, "ws")}/stream-proxy/ws`,
	},
});

const producerProperties = (ctx: Ctx, stream: Stream) => ({
	...connectionProperties(ctx, stream).properties,
	"client.id": `fossantir-${stream.viewRid}`,
	acks: "all",
});

export default {
	name: "foundry-stream-catalog",
	prefix,
	async handle(ctx: Ctx) {
		const path = ctx.path.slice(prefix.length);
		const method = ctx.method;
		if (path === "/catalog/streams/bulk/views/latest" && method === "POST") {
			const body = await ctx.body();
			const requested = Array.isArray(body)
				? body
				: (body?.streams ?? body?.requests ?? []);
			const values: Stream[] = [];
			for (const item of requested) {
				const stream = latestStream(item.datasetRid, item.branch ?? "master");
				if (stream && (await authorize(stream.datasetRid, READ)).allowed) values.push(stream);
			}
			return json({ values: values.map(present), nextPageToken: null });
		}
		if (path === "/catalog/streams/fastMerge" && method === "POST") {
			const body = await ctx.body();
			const target =
				typeof body?.viewRid === "string"
					? streamByView(body.viewRid)
					: typeof body?.datasetRid === "string"
						? latestStream(body.datasetRid, body.branch ?? "master")
						: undefined;
			if (!target || !(await authorize(target.datasetRid, WRITE)).allowed) return missing("Stream");
			return new Response(null, { status: 204 });
		}
		const create = /^\/catalog\/streams[23]?$/.test(path);
		const branchPath = path.match(
			/^\/catalog\/streams3?\/([^/]+)\/branches\/([^/]+)(?:\/(.*))?$/,
		);
		if (
			method === "POST" &&
			(create || (branchPath && (!branchPath[3] || branchPath[3] === "views")))
		) {
			const body = await ctx.body();
			let datasetRid = branchPath
				? decodeURIComponent(branchPath[1])
				: body?.datasetRid;
			const branch = branchPath
				? decodeURIComponent(branchPath[2])
				: (body?.branch ?? "master");
			const makesDataset = create && datasetRid === undefined && typeof body?.parentRid === "string";
			if (!makesDataset) {
				if (typeof datasetRid !== "string" || !isDataset(datasetRid)) return missing("Dataset");
				await requireWrite(datasetRid);
			}
			if (typeof branch !== "string" || !branch) {
				return json(
					{
						errorCode: "INVALID_ARGUMENT",
						errorName: "StreamCatalogService:InvalidBranch",
					},
					{ status: 400 },
				);
			}
			if (makesDataset) {
				const parent = byRid(body.parentRid);
				if (parent?.type !== "compass-folder" && parent?.type !== "compass-project") return missing("Parent");
				if (!(await authorize(parent.rid, WRITE)).allowed) return permissionDenied("StreamCatalog:CannotCreateStream2", { parentRid: parent.rid });
				const name = typeof body.name === "string" ? body.name.trim() : "";
				if (!name || name.includes("/")) return invalidArgument("StreamCatalogService:InvalidName", { name });
				if (childrenOf(parent.rid).some((child) => child.name === name)) return conflict("StreamCatalogService:NameAlreadyExists", { name });
				datasetRid = createDatasetIn(parent.rid, name, branch);
				const dataset = byRid(datasetRid);
				if (dataset && Array.isArray(body.markings) && body.markings.length)
					dataset.markings = body.markings.filter((id: unknown) => typeof id === "string");
			}
			if (hasStream(datasetRid, branch) && !branchPath?.[3]) {
				return json(
					{
						errorCode: "CONFLICT",
						errorName: "StreamCatalogService:StreamAlreadyExists",
					},
					{ status: 409 },
				);
			}
			const stream: Stream = {
				datasetRid,
				branch,
				viewRid: `ri.stream-catalog.main.view.${crypto.randomUUID()}`,
				createdBy: me.id,
				createdAt: now(),
				isActive: true,
				isRaw: body?.isRaw ?? latestStream(datasetRid, branch)?.isRaw ?? false,
				settings: body?.settings ?? {},
				archivingSchedule: body?.archivingSchedule,
			};
			registerStream(stream);
			if (Array.isArray(body?.schema?.fieldSchemaList)) {
				const fields: Field[] = body.schema.fieldSchemaList.map((field: Partial<Field>) => ({
					name: String(field.name ?? ""),
					type: String(field.type ?? "STRING"),
					nullable: field.nullable ?? true,
				}));
				const existing = schemas.find((item) => item.datasetRid === datasetRid && item.branchId === branch);
				if (existing) existing.fields = fields;
				else schemas.push({ datasetRid, branchId: branch, fields });
				scheduleFlush();
			}
			if (
				!txnsOf(datasetRid).some(
					(item) => item.branchId === branch && item.status === "COMMITTED",
				)
			) {
				transactions.push({
					rid: `ri.foundry.main.transaction.${crypto.randomUUID()}`,
					datasetRid,
					branchId: branch,
					type: "APPEND",
					status: "COMMITTED",
					startedAt: stream.createdAt,
					closedAt: stream.createdAt,
				});
				scheduleFlush();
			}
			return json(present(stream));
		}
		const deletion = path.match(/^\/catalog\/streams\/([^/]+)$/);
		if (deletion && method === "DELETE") {
			const datasetRid = decodeURIComponent(deletion[1]);
			const viewRid = ctx.url.searchParams.get("viewRid");
			const matches = allStreams().filter(
				(stream) =>
					stream.datasetRid === datasetRid &&
					(!viewRid || stream.viewRid === viewRid),
			);
			if (!matches.length) return missing("Stream");
			await requireWrite(datasetRid);
			for (const stream of matches) removeStream(stream.viewRid);
			return new Response(null, { status: 204 });
		}
		const byView = path.match(
			/^\/catalog\/streams?\/views\/([^/]+)(?:\/(.*))?$/,
		);
		const branchView = branchPath?.[3]?.match(/^views\/([^/]+)(?:\/(.*))?$/);
		if (!byView && !branchPath) return undefined;
		const datasetRid = branchPath
			? decodeURIComponent(branchPath[1])
			: undefined;
		const branch = branchPath ? decodeURIComponent(branchPath[2]) : undefined;
		const viewRid = byView
			? decodeURIComponent(byView[1])
			: branchView && branchView[1] !== "latest"
				? decodeURIComponent(branchView[1])
				: datasetRid && branch
					? latestViewRid(datasetRid, branch)
					: undefined;
		const stream = viewRid ? streamByView(viewRid) : undefined;
		if (
			!stream &&
			method === "GET" &&
			datasetRid &&
			branchView?.[1] === "latest" &&
			!branchView[2] &&
			(isDataset(datasetRid) || isDirectSource(datasetRid))
		)
			return new Response(null, { status: 204 });
		if (
			!stream ||
			(datasetRid &&
				(stream.datasetRid !== datasetRid || stream.branch !== branch))
		)
			return missing("Stream");
		const decision = await authorize(
			stream.datasetRid,
			method === "GET" ? READ : WRITE,
		);
		if (!decision.allowed) return missing("Stream");
		const suffix =
			byView?.[2] ??
			branchView?.[2] ??
			(branchPath?.[3] === "archive" ? "archive" : "");
		if (method === "GET") {
			if (!suffix) return json(present(stream));
			if (suffix === "endOffsets") return json(endOffsets(stream.viewRid));
			if (suffix === "logicalMapping") return json(logicalMapping(stream));
			if (suffix === "transactions/hanging") {
				const openTxns = txnsOf(stream.datasetRid).filter(
					(txn) => txn.branchId === stream.branch && txn.status === "OPEN",
				);
				const items = hangingTransactions(stream.viewRid, openTxns);
				return json({
					hangingTransactions: items,
					values: items,
					nextPageToken: null,
				});
			}
			if (suffix === "storage")
				return json({ storageLocation: storageLocation(stream) });
			if (suffix === "readBundle")
				return json({
					storageLocation: storageLocation(stream),
					startOffsets: startOffsets(stream.viewRid),
					endOffsets: endOffsets(stream.viewRid),
				});
			if (suffix === "queueSystems/connectionProperties")
				return json(connectionProperties(ctx, stream));
			if (suffix === "kakfaProducerProperties")
				return json({ properties: producerProperties(ctx, stream) });
		}
		if (method === "PUT" && !suffix) {
			const body = await ctx.body();
			const { latencyTrackingSamplingRate: _, ...kept } = stream.settings;
			stream.settings = body?.streamSettings ? { ...kept, ...body.streamSettings } : { ...stream.settings, ...body };
			updateStream(stream);
			return new Response(null, { status: 204 });
		}
		if ((method === "POST" || method === "PUT") && suffix === "archive") {
			stream.archivingSchedule = await ctx.body();
			updateStream(stream);
			return new Response(null, { status: 204 });
		}
		if (method === "POST" && suffix === "provenance/v2") {
			stream.provenance = await ctx.body();
			updateStream(stream);
			return new Response(null, { status: 204 });
		}
		if (method === "POST" && /^active\/(true|false)$/.test(suffix)) {
			stream.isActive = suffix === "active/true";
			updateStream(stream);
			return new Response(null, { status: 204 });
		}
		if (method === "POST" && suffix === "reset/topic") {
			resetStream(stream.viewRid);
			return new Response(null, { status: 204 });
		}
		if (method === "POST" && suffix === "transactions/abort") {
			clearQueueTransactions(stream.viewRid);
			let changed = false;
			for (const txn of txnsOf(stream.datasetRid)) {
				if (txn.branchId === stream.branch && txn.status === "OPEN") {
					txn.status = "ABORTED";
					txn.closedAt = now();
					changed = true;
				}
			}
			if (changed) scheduleFlush();
			return new Response(null, { status: 204 });
		}
		if (method === "PUT" && suffix === "transactional/abort") {
			const body = await ctx.body();
			const transactionId =
				typeof body?.transactionId === "string"
					? body.transactionId.trim()
					: typeof body?.transactionalId?.id === "string"
						? body.transactionalId.id.trim()
						: undefined;
			if (!transactionId) {
				return json(
					{
						errorCode: "INVALID_ARGUMENT",
						errorName: "StreamCatalogService:InvalidTransactionId",
					},
					{ status: 400 },
				);
			}
			const cleared = clearQueueTransactions(stream.viewRid, transactionId);
			let aborted = false;
			for (const txn of txnsOf(stream.datasetRid)) {
				if (
					txn.branchId === stream.branch &&
					txn.status === "OPEN" &&
					txn.rid === transactionId
				) {
					txn.status = "ABORTED";
					txn.closedAt = now();
					aborted = true;
				}
			}
			if (aborted) scheduleFlush();
			if (!cleared && !aborted) return missing("Transaction");
			return new Response(null, { status: 204 });
		}
		return undefined;
	},
} satisfies Service;
