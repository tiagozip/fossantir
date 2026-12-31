import type { Branch, DataFile, Transaction } from "../lib/store";
import { kvGet, kvSet, pg } from "../db";
import { assertAccess, rawReadAllowed, requireWrite, visibilityFor, writableSet } from "../lib/access";
import {
	branches,
	branchesOf,
	byRid,
	files,
	filesOf,
	isDataset,
	me,
	notifyTransactionCommit,
	now,
	resources,
	scheduleFlush,
	transactions,
	txnsOf,
} from "../lib/store";
import { json, type Service } from "../router";
import { driverLogFiles } from "./job-tracker";

const PREFIX = "/foundry-catalog/api";
const fileSystemId = "ri.foundry.main.filesystem.0000-fossantir";

const datasetView = (rid: string) => ({ rid, fileSystemId });

const backingKey = "catalog-backing-filesystems";
const backingOf = async (rid: string) =>
	(await kvGet<{ fileSystemId: string }>(backingKey, rid))?.fileSystemId ?? fileSystemId;

export const rewindBranch = (datasetRid: string, branchId: string, targetRid?: string) => {
	const history = txnsOf(datasetRid).filter((t) => t.branchId === branchId && t.status === "COMMITTED");
	const index = history.findIndex((t) => t.rid === targetRid);
	if (targetRid !== undefined && index < 0) return false;
	for (const transaction of history.slice(index + 1)) transaction.status = "ABORTED";
	scheduleFlush();
	return true;
};

const updateBranch = (datasetRid: string, branchId: string, input: Record<string, unknown> | string) => {
	const branch = branchesOf(datasetRid).find((item) => item.id === branchId);
	if (!branch) return branchNotFound(datasetRid, branchId);
	if (typeof input === "string") {
		const target = resolveTxn(datasetRid, input);
		if (!target || !rewindBranch(datasetRid, branchId, target.rid)) return transactionNotFound(datasetRid, input);
		return json(branchView(branch));
	}
	const parent = textValue(input.parentBranchId ?? input.parentBranch);
	if (parent && parent !== branchId && branchesOf(datasetRid).some((b) => b.id === parent)) {
		branch.parentBranchId = parent;
		scheduleFlush();
	}
	return json(branchView(branch));
};

const conjureError = (status: number, errorName: string, parameters: object) =>
	json(
		{
			errorCode: status === 404 ? "NOT_FOUND" : status === 403 ? "PERMISSION_DENIED" : "INVALID_ARGUMENT",
			errorName,
			errorInstanceId: crypto.randomUUID(),
			parameters,
		},
		{ status },
	);

const datasetNotFound = (datasetRid: string) =>
	conjureError(404, "Catalog:DatasetsNotFound", { datasetRid });

const branchNotFound = (datasetRid: string, branchId: string) =>
	conjureError(404, "Catalog:BranchesNotFound", { datasetRid, branchId });

const transactionNotFound = (datasetRid: string, transactionRid: string) =>
	conjureError(404, "Default:NotFound", {
		datasetRid,
		transactionRid,
	});

const textValue = (value: unknown) =>
	typeof value === "string" && value.trim() ? value.trim() : undefined;

const latestTxn = (datasetRid: string, branchId = "master") => {
	const list = txnsOf(datasetRid).filter(
		(t) => t.branchId === branchId && t.status === "COMMITTED",
	);
	return list.at(-1);
};

const resolveTxn = (datasetRid: string, ref: string) => {
	const byExact = txnsOf(datasetRid).find((t) => t.rid === ref);
	if (byExact) return byExact;
	return latestTxn(datasetRid, ref);
};

const viewTransactions = (
	datasetRid: string,
	ref: string,
	startTransactionRid: string | null = null,
) => {
	const end = resolveTxn(datasetRid, ref);
	if (end?.status !== "COMMITTED") return [];
	const committed = txnsOf(datasetRid).filter(
		(transaction) =>
			transaction.branchId === end.branchId &&
			transaction.status === "COMMITTED",
	);
	const endIndex = committed.findIndex(
		(transaction) => transaction.rid === end.rid,
	);
	const startIndex = startTransactionRid
		? committed.findIndex(
				(transaction) => transaction.rid === startTransactionRid,
			)
		: 0;
	if (startIndex < 0 || startIndex > endIndex) return [];
	const selected = committed.slice(startIndex, endIndex + 1);
	const snapshot = startTransactionRid
		? -1
		: selected.findLastIndex((transaction) => transaction.type === "SNAPSHOT");
	return snapshot < 0 ? selected : selected.slice(snapshot);
};

const viewFiles = (
	datasetRid: string,
	ref: string,
	startTransactionRid: string | null,
) => {
	const visible = viewTransactions(datasetRid, ref, startTransactionRid);
	const files = filesOf(datasetRid);
	const result = new Map<string, DataFile>();
	for (const transaction of visible) {
		for (const file of files.filter((f) => f.transactionRid === transaction.rid)) {
			if (transaction.type === "DELETE") result.delete(file.path);
			else result.set(file.path, file);
		}
	}
	return [...result.values()];
};

const branchView = (b: Branch) => {
	const first = txnsOf(b.datasetRid).find((t) => t.branchId === b.id);
	const latest = latestTxn(b.datasetRid, b.id);
	return {
		id: b.id,
		branchId: b.id,
		rid: b.rid,
		datasetRid: b.datasetRid,
		ancestorBranchIds: b.parentBranchId ? [b.parentBranchId] : [],
		creationTransactionRid: first?.rid ?? null,
		transactionRid: latest?.rid ?? null,
	};
};

const txnView = (t: Transaction) => ({
	rid: t.rid,
	datasetRid: t.datasetRid,
	branchId: t.branchId,
	type: t.type,
	transactionType: t.type,
	status: t.status,
	startTime: t.startedAt,
	closeTime: t.closedAt,
	attribution: { userId: me.id, time: t.startedAt },
	isDataDeleted: false,
});

const fileView = (f: DataFile) => ({
	logicalPath: f.path,
	path: f.path,
	pathType: "FILE",
	transactionRid: f.transactionRid,
	fileImportType: null,
	timeModified: byRid(f.datasetRid)?.updatedAt ?? null,
	sizeBytes: f.sizeBytes,
	size: f.sizeBytes,
	fileMetadata: {
		length: f.sizeBytes,
		lastModified:
			txnsOf(f.datasetRid).find((t) => t.rid === f.transactionRid)?.closedAt ??
			byRid(f.datasetRid)?.updatedAt,
	},
});

const downloadUri = (url: URL, file: DataFile) =>
	`${url.origin}/foundry-data-proxy/api/dataproxy/datasets/${encodeURIComponent(file.datasetRid)}/transactions/${encodeURIComponent(file.transactionRid)}/${file.path.split("/").map(encodeURIComponent).join("/")}`;

const fileWithCredentials = (url: URL, file: DataFile) => ({
	...fileView(file),
	fileResource: fileView(file),
	uri: downloadUri(url, file),
});

const writeResponse = (value: unknown) =>
	value === undefined ? new Response(null, { status: 204 }) : json(value);

const parseDatasetInput = (input: Record<string, unknown>) => ({
	name:
		textValue(input.name) ??
		textValue(input.displayName) ??
		textValue(input.datasetName) ??
		"Untitled dataset",
	parent:
		textValue(input.parentFolderRid) ??
		textValue(input.parentRid) ??
		textValue(input.parent) ??
		"ri.compass.main.folder.datasets",
});

const createDataset = (input: Record<string, unknown>) => {
	const parsed = parseDatasetInput(input);
	const requestedRid = textValue(input.datasetRid) ?? textValue(input.rid);
	const rid = requestedRid ?? `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	if (isDataset(rid)) return datasetView(rid);
	if (byRid(rid)) return undefined;
	const timestamp = now();
	resources.push({
		rid,
		name: parsed.name,
		type: "dataset",
		parent: parsed.parent,
		createdBy: me.id,
		createdAt: timestamp,
		updatedAt: timestamp,
		description: textValue(input.description),
		markings: Array.isArray(input.markings) ? input.markings.filter((value): value is string => typeof value === "string") : undefined,
	});
	branches.push({
		id: "master",
		rid: `ri.foundry.main.branch.${crypto.randomUUID()}`,
		datasetRid: rid,
		parentBranchId: null,
		createdAt: timestamp,
	});
	scheduleFlush();
	return datasetView(rid);
};

const created = (view: ReturnType<typeof createDataset>) =>
	view
		? json(view)
		: conjureError(400, "Default:InvalidArgument", { reason: "rid is already used by another resource" });

const transactionType = (value: unknown): Transaction["type"] => {
	if (value === "SNAPSHOT" || value === "UPDATE" || value === "DELETE")
		return value;
	return "APPEND";
};

const startTransaction = (
	datasetRid: string,
	input: Record<string, unknown>,
) => {
	const branchId =
		textValue(input.branchId) ?? textValue(input.branch) ?? "master";
	if (!branchesOf(datasetRid).some((branch) => branch.id === branchId))
		return branchNotFound(datasetRid, branchId);
	const timestamp = now();
	const transaction: Transaction = {
		rid:
			textValue(input.transactionRid) ??
			textValue(input.rid) ??
			`ri.foundry.main.transaction.${crypto.randomUUID()}`,
		datasetRid,
		branchId,
		status: "OPEN",
		type: transactionType(input.transactionType ?? input.type),
		startedAt: timestamp,
		closedAt: null,
	};
	transactions.push(transaction);
	scheduleFlush();
	return pg`insert into catalog_events (event_type, dataset_rid, transaction_rid) values ('TRANSACTION_STARTED', ${datasetRid}, ${transaction.rid})`.then(() => json(txnView(transaction)));
};

const branchInput = (input: Record<string, unknown>) =>
	textValue(input.parentBranchId) ??
	textValue(input.parentBranch) ??
	textValue(input.parent) ??
	"master";

const createBranch = (
	datasetRid: string,
	branchId: string,
	input: Record<string, unknown>,
) => {
	const existing = branchesOf(datasetRid).find(
		(branch) => branch.id === branchId,
	);
	if (existing) return json(branchView(existing));
	const parentBranchId = branchInput(input);
	if (
		parentBranchId &&
		!branchesOf(datasetRid).some((branch) => branch.id === parentBranchId)
	)
		return branchNotFound(datasetRid, parentBranchId);
	const branch: Branch = {
		id: branchId,
		rid: `ri.foundry.main.branch.${crypto.randomUUID()}`,
		datasetRid,
		parentBranchId,
		createdAt: now(),
	};
	branches.push(branch);
	scheduleFlush();
	return json(branchView(branch));
};

const latestEntry = (key: Record<string, unknown>) => {
	const nested = key.datasetAndBranchId as Record<string, unknown> | undefined;
	const datasetRid = textValue(key.datasetRid) ?? textValue(nested?.datasetRid);
	const branchId =
		textValue(key.branchId) ?? textValue(nested?.branchId) ?? "master";
	if (!datasetRid) return undefined;
	const transaction = latestTxn(datasetRid, branchId);
	return transaction
		? { key, value: latestTransactionView(transaction) }
		: undefined;
};

const filePage = (files: DataFile[], url: URL, withCredentials = false) => {
	const logicalPath = url.searchParams.get("logicalPath") ?? "";
	const pageStart = url.searchParams.get("pageStartLogicalPath");
	const requestedSize = Number(url.searchParams.get("pageSize") ?? 1000);
	const pageSize =
		Number.isInteger(requestedSize) && requestedSize > 0 ? requestedSize : 1000;
	const matching = files
		.filter(
			(file) =>
				file.path.startsWith(logicalPath) &&
				(pageStart === null || file.path >= pageStart) &&
				(url.searchParams.get("excludeHiddenFiles") !== "true" ||
					!file.path
						.split("/")
						.some((part) => part.startsWith(".") || part.startsWith("_"))),
		)
		.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
	return {
		values: matching.slice(0, pageSize).map((file) => withCredentials ? fileWithCredentials(url, file) : fileView(file)),
		nextPageToken: matching[pageSize]?.path ?? null,
	};
};

const latestTransactionView = (transaction: Transaction) => ({
	rid: transaction.rid,
	transaction: txnView(transaction),
	securedTransaction: {
		rid: transaction.rid,
		transaction: txnView(transaction),
	},
});

const upsertFile = (
	datasetRid: string,
	transactionRid: string,
	logicalPath: string,
	input: Record<string, unknown>,
) => {
	const index = files.findIndex(
		(item) =>
			item.datasetRid === datasetRid &&
			item.transactionRid === transactionRid &&
			item.path === logicalPath,
	);
	const existing = index >= 0 ? files[index] : undefined;
	const body =
		typeof input.content === "string"
			? { content: input.content, bytes: undefined }
			: { content: existing?.content ?? "", bytes: existing?.bytes };
	const size = Number(input.sizeBytes ?? input.size ?? input.length);
	const file: DataFile = {
		datasetRid,
		transactionRid,
		path: logicalPath,
		sizeBytes: Number.isFinite(size)
			? size
			: (body.bytes?.byteLength ?? Buffer.byteLength(body.content)),
		...body,
	};
	if (index >= 0) files[index] = file;
	else files.push(file);
	scheduleFlush();
	return file;
};

const parentsOf = (input: Record<string, unknown>) =>
	[input.parentFolderRid, input.parentRid, input.parent, input.folderRid].filter(
		(value): value is string => typeof value === "string",
	);

const svc: Service = {
	name: "foundry-catalog",
	prefix: PREFIX,
	handle: async ({ path, method, url, body }) => {
		const rest = path.slice(PREFIX.length);
		if (method === "GET" && rest === "/catalog/events/offset") {
			const [latest] = await pg`select coalesce(max(id), 0)::bigint as offset from catalog_events`;
			return json(Number(latest.offset));
		}
		if (method === "GET" && rest === "/catalog/events") {
			const offset = Math.max(0, Number(url.searchParams.get("pageToken") ?? 0) || 0);
			const limit = Math.max(1, Math.min(1000, Number(url.searchParams.get("limit") ?? 100) || 100));
			const types = url.searchParams.getAll("types").flatMap((value) => value.split(",")).filter(Boolean);
			const rows = types.length
				? await pg`select id, event_type, dataset_rid, transaction_rid from catalog_events where id > ${offset} and event_type in ${pg(types)} order by id limit ${limit + 1}`
				: await pg`select id, event_type, dataset_rid, transaction_rid from catalog_events where id > ${offset} order by id limit ${limit + 1}`;
			const visible = await visibilityFor();
			const page = rows.slice(0, limit);
			const values = page.filter((row) => visible(row.dataset_rid)).map((row) => ({ offset: Number(row.id), type: row.event_type, datasetRid: row.dataset_rid, transactionRid: row.transaction_rid }));
			return json({ values, nextPageToken: rows.length > limit ? String(page.at(-1)?.id) : null });
		}
		if (method === "POST" && rest === "/catalog/updateDatasetBackingFileSystem") {
			const input = (await body()) as Record<string, unknown>;
			const rid = textValue(input.datasetRid);
			const filesystem = textValue(input.fileSystemId ?? input.backingFileSystemId);
			if (!rid || !isDataset(rid)) return datasetNotFound(rid ?? "");
			if (!filesystem) return conjureError(400, "Default:InvalidArgument", { reason: "fileSystemId required" });
			await requireWrite(rid);
			await kvSet(backingKey, rid, { fileSystemId: filesystem });
			return json({ rid, fileSystemId: filesystem });
		}
		if (method === "POST" && rest === "/catalog/batch/branches2") {
			const keys = await body();
			return json({ entries: (Array.isArray(keys) ? keys : []).flatMap((key) => {
				const rid = textValue(key.datasetRid);
				const branchId = textValue(key.branchId);
				const branch = rid && branchesOf(rid).find((item) => item.id === branchId);
				return branch ? [{ key, value: branchView(branch) }] : [];
			}) });
		}
		if (method === "POST" && rest === "/catalog/batch/view-start-transactions2") {
			const keys = await body();
			return json({ entries: (Array.isArray(keys) ? keys : []).flatMap((key) => {
				const rid = textValue(key.datasetRid);
				const ref = textValue(key.ref ?? key.endRef ?? key.transactionRid ?? key.branchId);
				const first = rid && ref ? viewTransactions(rid, ref)[0] : undefined;
				return first ? [{ key, value: txnView(first) }] : [];
			}) });
		}
		if (method === "GET" && rest === "/catalog/batch/getDatasetsWithUnexpectedFileSystems") {
			const start = url.searchParams.get("startDatasetRid") ?? "";
			const size = Math.max(1, Number(url.searchParams.get("pageSize") ?? 100) || 100);
			const candidates = resources.filter((item) => item.type === "dataset" && item.rid > start).sort((a, b) => a.rid.localeCompare(b.rid));
			const values = [];
			for (const item of candidates) {
				const fs = await backingOf(item.rid);
				if (fs !== fileSystemId) values.push({ datasetRid: item.rid, fileSystemId: fs });
			}
			return json({ values: values.slice(0, size), nextPageToken: values.length > size ? values[size - 1].datasetRid : null });
		}
		if (method === "POST" && rest === "/catalog/batch/transactions2") {
			const keys = await body();
			return json({
				entries: (Array.isArray(keys) ? keys : []).flatMap((key) => {
					const transaction = resolveTxn(key.datasetRid, key.ref ?? key.transactionRid);
					return transaction ? [{ key, value: txnView(transaction) }] : [];
				}),
			});
		}
		if (method === "POST" && rest === "/catalog/batch/latest-transactions2") {
			const keys = await body();
			if (!Array.isArray(keys))
				return conjureError(400, "Default:InvalidArgument", {
					reason: "array body required",
				});
			const entries = keys.flatMap((key) => {
				const entry = latestEntry(key);
				return entry ? [entry] : [];
			});
			return json({ entries });
		}

		if (method === "POST" && rest === "/catalog/datasets") {
			const input = (await body()) as Record<string, unknown>;
			await requireWrite(...parentsOf(input));
			return created(createDataset(input));
		}

		if (
			method === "POST" &&
			(rest === "/catalog/createDataset2" ||
				rest === "/catalog/createDatasetWithParent")
		) {
			const input = (await body()) as Record<string, unknown>;
			const request = input.type === "requestWithName" && input.requestWithName && typeof input.requestWithName === "object"
				? input.requestWithName as Record<string, unknown>
				: input;
			await requireWrite(...parentsOf(request));
			return created(createDataset(request));
		}

		if (method === "POST" && rest === "/catalog/batch/datasets2") {
			const keys = await body();
			const entries = [];
			for (const key of Array.isArray(keys) ? keys : []) {
				const datasetRid = textValue(key.datasetRid ?? key.rid ?? key);
				if (datasetRid && isDataset(datasetRid)) entries.push({ key, value: { rid: datasetRid, fileSystemId: await backingOf(datasetRid) } });
			}
			return json({ entries });
		}

		if (method === "POST" && rest === "/catalog/datasets/branches") {
			const keys = await body();
			return json({
				entries: (Array.isArray(keys) ? keys : []).flatMap((key) => {
					const datasetRid = textValue(key.datasetRid ?? key.rid ?? key);
					return datasetRid && isDataset(datasetRid)
						? [
								{
									key,
									value: branchesOf(datasetRid).map(branchView),
								},
							]
						: [];
				}),
			});
		}

		if (
			method === "POST" &&
			rest === "/catalog/batch/branches/branchesCreate2"
		) {
			const values = await body();
			const writable = await writableSet(
				(Array.isArray(values) ? values : []).map((item) => textValue(item.datasetRid) ?? ""),
			);
			return json({
				entries: (Array.isArray(values) ? values : []).flatMap((item) => {
					const datasetRid = textValue(item.datasetRid);
					const branchId = textValue(item.branchId);
					if (!datasetRid || !branchId || !isDataset(datasetRid)) return [];
					if (!writable.has(datasetRid)) return [];
					const response = createBranch(datasetRid, branchId, item);
					return response.status === 200 ? [{ key: item, value: true }] : [];
				}),
			});
		}

		if (method === "POST" && rest === "/catalog/datasets/branchesUpdate2") {
			const values = await body();
			await requireWrite(...(Array.isArray(values) ? values : []).map((key) => key.datasetRid));
			return json({ entries: (Array.isArray(values) ? values : []).flatMap((key) => {
				const rid = textValue(key.datasetRid);
				const branchId = textValue(key.branchId);
				if (!rid || !branchId) return [];
				const branch = branchesOf(rid).find((b) => b.id === branchId);
				if (!branch) return [];
				const parent = textValue(key.parentBranchId ?? key.parentBranch);
				if (parent && parent !== branchId && branchesOf(rid).some((b) => b.id === parent)) branch.parentBranchId = parent;
				scheduleFlush();
				return [{ key, value: branchView(branch) }];
			}) });
		}

		if (method === "DELETE" && rest === "/catalog/batch/branches") {
			const values = await body();
			await requireWrite(...(Array.isArray(values) ? values : []).map((item) => item.datasetRid));
			const deleted = (Array.isArray(values) ? values : []).flatMap((item) => {
				const datasetRid = textValue(item.datasetRid);
				const branchId = textValue(item.branchId);
				const index = branches.findIndex(
					(branch) =>
						branch.datasetRid === datasetRid && branch.id === branchId,
				);
				if (index < 0) return [];
				branches.splice(index, 1);
				return [{ key: item, value: true }];
			});
			if (deleted.length > 0) scheduleFlush();
			return json({ entries: deleted });
		}

		if (method === "DELETE" && rest === "/catalog/datasets") {
			const input = await body();
			const datasetRid = textValue(input.datasetRid ?? input.rid ?? input);
			if (!datasetRid || !isDataset(datasetRid))
				return datasetNotFound(datasetRid ?? "");
			await requireWrite(datasetRid);
			for (let index = files.length - 1; index >= 0; index--) {
				if (files[index].datasetRid === datasetRid) files.splice(index, 1);
			}
			for (let index = transactions.length - 1; index >= 0; index--) {
				if (transactions[index].datasetRid === datasetRid)
					transactions.splice(index, 1);
			}
			for (let index = branches.length - 1; index >= 0; index--) {
				if (branches[index].datasetRid === datasetRid)
					branches.splice(index, 1);
			}
			const resourceIndex = resources.findIndex(
				(resource) => resource.rid === datasetRid,
			);
			if (resourceIndex >= 0) resources.splice(resourceIndex, 1);
			scheduleFlush();
			return new Response(null, { status: 204 });
		}

		const datasetRoute = rest.startsWith("/catalog/datasets/")
			? rest
					.slice("/catalog/datasets/".length)
					.split("/")
					.map((s) => decodeURIComponent(s))
			: undefined;
		if (datasetRoute) {
			const datasetRid = datasetRoute[0];
			if (!isDataset(datasetRid)) return datasetNotFound(datasetRid);
			if (method !== "GET" && method !== "HEAD" && datasetRoute[1] !== "views" && datasetRoute[1] !== "views2") await requireWrite(datasetRid);

			if (
				method === "POST" &&
				datasetRoute.length === 2 &&
				datasetRoute[1] === "transactions"
			)
				return startTransaction(
					datasetRid,
					(await body()) as Record<string, unknown>,
				);

			if (
				method === "POST" &&
				datasetRoute[1] === "branchesUnrestricted2" &&
				datasetRoute[2]
			)
				return createBranch(
					datasetRid,
					datasetRoute[2],
					(await body()) as Record<string, unknown>,
				);

			if (
				method === "POST" &&
				datasetRoute[1] === "branchesUpdate2" &&
				datasetRoute[2]
			) {
				const branch = branchesOf(datasetRid).find(
					(item) => item.id === datasetRoute[2],
				);
				if (!branch) return branchNotFound(datasetRid, datasetRoute[2]);
				return updateBranch(datasetRid, datasetRoute[2], (await body()) as Record<string, unknown> | string);
			}

			if (
				method === "DELETE" &&
				datasetRoute[1] === "branches" &&
				datasetRoute[2]
			) {
				const index = branches.findIndex(
					(branch) =>
						branch.datasetRid === datasetRid && branch.id === datasetRoute[2],
				);
				if (index < 0) return branchNotFound(datasetRid, datasetRoute[2]);
				branches.splice(index, 1);
				scheduleFlush();
				return new Response(null, { status: 204 });
			}

			if (method !== "GET" && datasetRoute[1] === "transactions" && datasetRoute[2]) {
				const transaction = txnsOf(datasetRid).find(
					(item) => item.rid === datasetRoute[2],
				);
				if (!transaction)
					return transactionNotFound(datasetRid, datasetRoute[2]);

				if (method === "POST" && datasetRoute.length === 3) {
					const input = (await body()) as Record<string, unknown>;
					transaction.type = transactionType(
						typeof input === "string" ? input : input.transactionType ?? input.type,
					);
					scheduleFlush();
					return json(txnView(transaction));
				}

				if (method === "POST" && datasetRoute[3] === "provenance") {
					const input = await body();
					await kvSet("catalog-provenance", transaction.rid, input);
					return new Response(null, { status: 204 });
				}

				if (method === "POST" && datasetRoute[3] === "commit") {
					transaction.status = "COMMITTED";
					transaction.closedAt = now();
					await pg`insert into catalog_events (event_type, dataset_rid, transaction_rid) values ('TRANSACTION_COMMITTED', ${datasetRid}, ${transaction.rid})`;
					notifyTransactionCommit(datasetRid, {
						branch: transaction.branchId,
						transactionType: transaction.type,
					});
					scheduleFlush();
					return json(txnView(transaction));
				}

				if (method === "POST" && datasetRoute[3] === "abortWithMetadata") {
					transaction.status = "ABORTED";
					transaction.closedAt = now();
					await kvSet("catalog-abort-metadata", transaction.rid, await body());
					scheduleFlush();
					return json(txnView(transaction));
				}

				if (method === "POST" && datasetRoute[3] === "unmark") {
					await kvSet("catalog-deleted-data", transaction.rid, { deleted: false });
					scheduleFlush();
					return json(txnView(transaction));
				}

				if (method === "DELETE" && datasetRoute[3] === "void") {
					for (let i = files.length - 1; i >= 0; i--) if (files[i].transactionRid === transaction.rid) files.splice(i, 1);
					await kvSet("catalog-deleted-data", transaction.rid, { deleted: true });
					scheduleFlush();
					return new Response(null, { status: 204 });
				}

				if (method === "POST" && datasetRoute[3] === "completeDeletion") {
					transaction.type = "DELETE";
					transaction.status = "COMMITTED";
					transaction.closedAt = now();
					await pg`insert into catalog_events (event_type, dataset_rid, transaction_rid) values ('TRANSACTION_COMMITTED', ${datasetRid}, ${transaction.rid})`;
					notifyTransactionCommit(datasetRid, { branch: transaction.branchId, transactionType: transaction.type });
					scheduleFlush();
					return json(txnView(transaction));
				}

				if (method === "POST" && datasetRoute[3] === "files") {
					if (
						datasetRoute[4] === "open" ||
						datasetRoute[4] === "openTempCreds"
					) {
						const logicalPath = datasetRoute.slice(5).join("/");
						if (transaction.status !== "OPEN" || !logicalPath) return conjureError(400, "Default:InvalidArgument", { reason: "open transaction and logical path required" });
						await kvSet("catalog-open-files", `${transaction.rid}:${logicalPath}`, { datasetRid, transactionRid: transaction.rid, logicalPath, openedAt: now() });
						return json({
							logicalPath,
							path: logicalPath,
							transactionRid: transaction.rid,
							uri: `${url.origin}/foundry-data-proxy/api/dataproxy/datasets/${encodeURIComponent(datasetRid)}/transactions/${encodeURIComponent(transaction.rid)}/putFile?logicalPath=${encodeURIComponent(logicalPath)}`,
						});
					}
					if (datasetRoute[4] === "close") {
						const logicalPath = datasetRoute.slice(5).join("/");
						const file = upsertFile(
							datasetRid,
							transaction.rid,
							logicalPath,
							(await body()) as Record<string, unknown>,
						);
						return json(fileView(file));
					}
					if (datasetRoute[4] === "register") {
						const input = await body();
						const registered = (
							Array.isArray(input) ? input : (input?.files ?? [])
						).map((item: Record<string, unknown>) =>
							upsertFile(
								datasetRid,
								transaction.rid,
								textValue(item.logicalPath ?? item.path) ??
									`file-${crypto.randomUUID()}`,
								item,
							),
						);
						return json({
							files: registered.map(fileView),
							values: registered.map(fileView),
						});
					}
					if (datasetRoute[4] === "addToDeleteTransaction") {
						const input = await body();
						const paths = Array.isArray(input) ? input : (input?.logicalPaths ?? input?.files ?? [input]);
						for (const item of paths) {
							const path = textValue(typeof item === "string" ? item : item.logicalPath ?? item.path);
							if (path) upsertFile(datasetRid, transaction.rid, path, {});
						}
						return writeResponse(undefined);
					}
					if (datasetRoute[4] === "rename2" || datasetRoute[4] === "pathReplace2") {
						const input = (await body()) as Record<string, unknown>;
						const from = textValue(input.from ?? input.sourceLogicalPath ?? input.oldLogicalPath);
						const to = textValue(input.to ?? input.destinationLogicalPath ?? input.newLogicalPath);
						if (!from || !to) return conjureError(400, "Default:InvalidArgument", { reason: "source and destination required" });
						for (const file of filesOf(datasetRid).filter((f) => f.transactionRid === transaction.rid && (datasetRoute[4] === "rename2" ? f.path === from : f.path.startsWith(from)))) file.path = to + file.path.slice(from.length);
						scheduleFlush();
						return writeResponse(undefined);
					}
					if (datasetRoute[4] === "remove") {
						const logicalPath = url.searchParams.get("logicalPath");
						if (!logicalPath) return conjureError(400, "Default:InvalidArgument", { reason: "logicalPath required" });
						const recursive = url.searchParams.get("recursive") === "true";
						for (let i = files.length - 1; i >= 0; i--) if (files[i].transactionRid === transaction.rid && (files[i].path === logicalPath || (recursive && files[i].path.startsWith(`${logicalPath}/`)))) files.splice(i, 1);
						scheduleFlush();
						return writeResponse(undefined);
					}
				}
			}
		}

		if (method === "POST" && datasetRoute && (
			(datasetRoute[1] === "views" && datasetRoute[3] === "fileTempCreds" && datasetRoute[4] === "batch") ||
			(datasetRoute[1] === "views2" && datasetRoute[3] === "credentials")
		)) {
			const [datasetRid, , ref] = datasetRoute;
			await assertAccess(datasetRid);
			if (!rawReadAllowed(datasetRid, resolveTxn(datasetRid, ref)?.branchId ?? "master")) return conjureError(403, "Default:PermissionDenied", { datasetRid });
			const visible = viewFiles(datasetRid, ref, url.searchParams.get("startTransactionRid"));
			if (datasetRoute[3] === "credentials") {
				const file = visible.find((f) => f.path === datasetRoute.slice(4).join("/"));
				if (!file) return conjureError(404, "Default:NotFound", { logicalPath: datasetRoute.slice(4).join("/") });
				return json(fileWithCredentials(url, file));
			}
			const input = await body();
			const paths = Array.isArray(input) ? input : input.logicalPaths ?? [];
			return json({ entries: paths.flatMap((key: string) => {
				const file = visible.find((f) => f.path === key);
				return file ? [{ key, value: fileWithCredentials(url, file) }] : [];
			}) });
		}

		if (method !== "GET") return undefined;

		if (rest === "/catalog/fileSystems") {
			const ids = new Set([fileSystemId]);
			for (const resource of resources.filter((r) => r.type === "dataset")) ids.add(await backingOf(resource.rid));
			return json([...ids].map((rid) => ({ rid, type: rid === fileSystemId ? "DEFAULT" : "EXTERNAL", mountPath: "/" })));
		}

		if (rest === "/registry/default-branch-name-json") return json("master");

		if (rest === "/catalog/datasets") {
			const requested = url.searchParams.getAll("datasetRid");
			const visible = await visibilityFor();
			const rids = (requested.length ? requested : resources.filter((resource) => resource.type === "dataset").map((resource) => resource.rid)).filter((rid) => isDataset(rid) && visible(rid));
			const views = await Promise.all(rids.map(async (rid) => ({ rid, fileSystemId: await backingOf(rid) })));
			return json(requested.length ? Object.fromEntries(views.map((view) => [view.rid, view])) : views);
		}

		if (!rest.startsWith("/catalog/datasets/")) return undefined;

		const tail = rest.slice("/catalog/datasets/".length);
		const seg = tail.split("/").map((s) => decodeURIComponent(s));
		const datasetRid = seg[0];
		if (!isDataset(datasetRid))
			return datasetNotFound(datasetRid);

		if (seg.length === 1) return json({ rid: datasetRid, fileSystemId: await backingOf(datasetRid) });

		if (
			(seg[3] === "fileTempCreds" || seg[3] === "filesTempCreds" || seg[4] === "pagedTempCreds") &&
			!rawReadAllowed(datasetRid, seg[1] === "transactions" ? txnsOf(datasetRid).find((t) => t.rid === seg[2])?.branchId ?? "master" : resolveTxn(datasetRid, seg[2])?.branchId ?? "master")
		)
			return conjureError(403, "Default:PermissionDenied", { datasetRid });

		if (seg[1] === "views" && seg[3] === "read-files-permission")
			return json({ hasPermission: Boolean(resolveTxn(datasetRid, seg[2])) && rawReadAllowed(datasetRid, resolveTxn(datasetRid, seg[2])?.branchId ?? "master") });

		if (seg[1] === "branches" && seg.length === 2)
			return json(branchesOf(datasetRid).map((b) => b.id));

		if (seg[1] === "branches2" && seg[2]) {
			const b = branchesOf(datasetRid).find((x) => x.id === seg[2]);
			return b ? json(branchView(b)) : branchNotFound(datasetRid, seg[2]);
		}

		if (seg[1] === "transactions" && seg[2] && seg.length === 3) {
			const t = resolveTxn(datasetRid, seg[2]);
			return t ? json({ ...txnView(t), isDataDeleted: (await kvGet<{ deleted: boolean }>("catalog-deleted-data", t.rid))?.deleted ?? false }) : transactionNotFound(datasetRid, seg[2]);
		}

		if (
			seg[1] === "transactions" &&
			seg[3] === "files" &&
			seg[4]?.startsWith("paged")
		) {
			const stored = filesOf(datasetRid).filter(
				(f) => f.transactionRid === seg[2],
			);
			const hasLog = stored.some((f) => f.path.startsWith("_/_logs/"));
			const files = hasLog
				? stored
				: [...stored, ...driverLogFiles(datasetRid, seg[2])];
			return json(filePage(files, url, seg[4] === "pagedTempCreds"));
		}

		if (
			seg[1] === "reverse-transactions2" ||
			seg[1] === "reverse-transactions-in-view"
		) {
			const inView = seg[1] === "reverse-transactions-in-view";
			const view = resolveTxn(datasetRid, seg[2]);
			if (!view) return json({ values: [], nextPageToken: null });
			const all = inView
				? viewTransactions(datasetRid, seg[2])
				: txnsOf(datasetRid).filter(
						(transaction) =>
							transaction.branchId === view.branchId &&
							(transaction.status !== "OPEN" ||
								url.searchParams.get("includeOpenExclusiveTransaction") ===
									"true"),
					);
			const startRid = inView ? seg[4] : view.rid;
			const endIndex = all.findIndex(
				(transaction) => transaction.rid === startRid,
			);
			const oldestRid = url.searchParams.get(
				inView ? "oldestTransactionRid" : "endTransactionRid",
			);
			const oldestIndex = oldestRid
				? all.findIndex((transaction) => transaction.rid === oldestRid)
				: 0;
			const requestedSize = Number(url.searchParams.get("pageSize") ?? 1000);
			const pageSize =
				Number.isInteger(requestedSize) && requestedSize > 0
					? requestedSize
					: 1000;
			const txns =
				oldestIndex < 0 || endIndex < oldestIndex
					? []
					: all.slice(oldestIndex, endIndex + 1).reverse();
			return json({
				values: txns.slice(0, pageSize).map((transaction) => ({
					...txnView(transaction),
					transaction: txnView(transaction),
				})),
				nextPageToken: txns[pageSize]?.rid ?? null,
			});
		}

		if (
			(seg[1] === "views2" || seg[1] === "views") &&
			(seg[3] === "files" || seg[3] === "filesTempCreds")
		) {
			return json(
				filePage(
					viewFiles(
						datasetRid,
						seg[2],
						url.searchParams.get("startTransactionRid"),
					),
					url,
					seg[3] === "filesTempCreds",
				),
			);
		}

		if ((seg[1] === "views2" || seg[1] === "views") && seg[3] === "range") {
			const transactions = viewTransactions(
				datasetRid,
				seg[2],
				url.searchParams.get("startTransactionRid"),
			);
			if (transactions.length === 0) return json(null);
			return json({
				startTransactionRid: transactions[0].rid,
				endTransactionRid: transactions.at(-1)?.rid,
			});
		}

		if (seg[1] === "views" && seg[3] === "diff" && seg[4]) {
			const before = new Map(viewFiles(datasetRid, seg[4], null).map((f) => [f.path, f]));
			const after = new Map(viewFiles(datasetRid, seg[2], null).map((f) => [f.path, f]));
			const types = url.searchParams.getAll("modificationTypes");
			const changes = [...new Set([...before.keys(), ...after.keys()])].sort().filter((path) => path >= (url.searchParams.get("pageStartLogicalPath") ?? "")).flatMap((logicalPath) => {
				const old = before.get(logicalPath);
				const current = after.get(logicalPath);
				const modificationType = !old ? "ADDED" : !current ? "REMOVED" : old.transactionRid !== current.transactionRid ? "MODIFIED" : undefined;
				return modificationType && (!types.length || types.includes(modificationType)) ? [{ logicalPath, modificationType, file: current ? fileView(current) : fileView(old as DataFile) }] : [];
			});
			const size = Math.max(1, Number(url.searchParams.get("pageSize") ?? 1000) || 1000);
			return json({ values: changes.slice(0, size), nextPageToken: changes[size]?.logicalPath ?? null });
		}

		if (seg[1] === "views" && seg[3] === "stats") {
			const files = viewFiles(
				datasetRid,
				seg[2],
				url.searchParams.get("startTransactionRid"),
			);
			return json({
				sizeInBytes: files.reduce((a, f) => a + f.sizeBytes, 0),
				numFiles: files.length,
				numTransactions: viewTransactions(
					datasetRid,
					seg[2],
					url.searchParams.get("startTransactionRid"),
				).length,
			});
		}

		if (
			seg[1] === "views" &&
			(seg[3] === "file2" || seg[3] === "fileTempCreds")
		) {
			const logicalPath = seg.slice(4).join("/");
			const f = viewFiles(
				datasetRid,
				seg[2],
				url.searchParams.get("startTransactionRid"),
			).find((x) => x.path === logicalPath);
			return f
				? json(seg[3] === "fileTempCreds" ? fileWithCredentials(url, f) : { ...fileView(f), fileResource: fileView(f) })
				: json(null);
		}

		return undefined;
	},
};

export default svc;
