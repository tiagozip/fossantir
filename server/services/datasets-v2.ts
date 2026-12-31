import { assertAccess, rawReadAllowed, requireWrite } from "../lib/access";
import { conjureErrorResponse, invalidArgument } from "../lib/conjure";
import {
	branchesOf,
	byRid,
	files,
	flush,
	isDataset,
	now,
	scheduleFlush,
	txnsOf,
	type DataFile,
	type Transaction,
} from "../lib/store";
import { type Ctx, json, type Service } from "../router";
import catalog from "./foundry-catalog";

const prefix = "/api/v2/datasets";
const missing = () => conjureErrorResponse("NOT_FOUND", "Default:NotFound", {});
const invalid = (reason: string) => invalidArgument("Default:InvalidArgument", { reason });
const conflict = () => conjureErrorResponse("CONFLICT", "Default:Conflict", {});
const datasetView = (rid: string) => {
	const resource = byRid(rid);
	return resource ? { rid, name: resource.name, parentFolderRid: resource.parent } : undefined;
};
const transactionView = (txn: Transaction) => ({
	rid: txn.rid,
	transactionType: txn.type,
	status: txn.status,
	createdTime: txn.startedAt,
	...(txn.closedAt ? { closedTime: txn.closedAt } : {}),
});
const fileView = (file: DataFile) => ({
	path: file.path,
	transactionRid: file.transactionRid,
	sizeBytes: String(file.sizeBytes),
	updatedTime: txnsOf(file.datasetRid).find((txn) => txn.rid === file.transactionRid)?.startedAt,
});
const catalogCall = (ctx: Ctx, method: string, suffix: string, body: unknown = {}) =>
	catalog.handle({ ...ctx, method, path: `/foundry-catalog/api/catalog/datasets${suffix}`, body: async () => body });

const visibleFiles = (rid: string, url: URL) => {
	const branch = url.searchParams.get("branchName") ?? "master";
	const endRid = url.searchParams.get("endTransactionRid");
	const startRid = url.searchParams.get("startTransactionRid");
	const all = txnsOf(rid);
	const end = endRid ? all.find((txn) => txn.rid === endRid) : undefined;
	if (endRid && !end) return undefined;
	const selectedBranch = end?.branchId ?? branch;
	if (!branchesOf(rid).some((item) => item.id === selectedBranch)) return undefined;
	const history = all.filter((txn) => txn.branchId === selectedBranch && txn.status === "COMMITTED");
	const endIndex = end ? history.indexOf(end) : history.length - 1;
	if (end && endIndex < 0) return undefined;
	const startIndex = startRid ? history.findIndex((txn) => txn.rid === startRid) : 0;
	if (startIndex < 0 || (startRid && startIndex > endIndex)) return undefined;
	const view = new Map<string, DataFile>();
	for (const txn of history.slice(startIndex, endIndex + 1)) {
		if (txn.type === "SNAPSHOT") view.clear();
		for (const file of files.filter((item) => item.datasetRid === rid && item.transactionRid === txn.rid)) {
			if (txn.type === "DELETE") view.delete(file.path);
			else view.set(file.path, file);
		}
	}
	return [...view.values()].sort((a, b) => a.path.localeCompare(b.path));
};

const page = (values: unknown[], url: URL) => {
	const size = Number(url.searchParams.get("pageSize") ?? 1000);
	const offset = Number(url.searchParams.get("pageToken") ?? 0);
	if (!Number.isInteger(size) || size < 1 || size > 10000 || !Number.isInteger(offset) || offset < 0)
		return invalid("invalid pagination");
	return json({ data: values.slice(offset, offset + size), ...(offset + size < values.length ? { nextPageToken: String(offset + size) } : {}) });
};

export default {
	name: "datasets-v2",
	prefix,
	async handle(ctx: Ctx) {
		const { method, url } = ctx;
		const path = ctx.path.slice(prefix.length);
		if (!path && method === "POST") {
			const input = await ctx.body();
			if (typeof input.name !== "string" || !input.name.trim() || typeof input.parentFolderRid !== "string") return invalid("name and parentFolderRid required");
			const parent = byRid(input.parentFolderRid);
			if (!parent || !["compass-folder", "compass-project"].includes(parent.type)) return missing();
			const response = await catalogCall(ctx, "POST", "", { name: input.name, parentFolderRid: input.parentFolderRid });
			if (!response || !response.ok) return response;
			const { rid } = await response.json();
			await flush();
			return json(datasetView(rid));
		}
		const parts = path.slice(1).split("/").map(decodeURIComponent);
		const [rid, section, id, action] = parts;
		if (!isDataset(rid)) return missing();
		await assertAccess(rid);
		if (method !== "GET") await requireWrite(rid);
		if (parts.length === 1 && method === "GET") return json(datasetView(rid));
		if (section === "transactions") {
			if (parts.length === 2 && method === "POST") {
				const input = await ctx.body();
				if (!["APPEND", "UPDATE", "SNAPSHOT", "DELETE"].includes(input.transactionType)) return invalid("invalid transactionType");
				const response = await catalogCall(ctx, "POST", `/${rid}/transactions`, { transactionType: input.transactionType, branchId: url.searchParams.get("branchName") ?? "master" });
				if (!response || !response.ok) return response;
				const result = await response.json();
				await flush();
				const created = txnsOf(rid).find((txn) => txn.rid === result.rid);
				return created ? json(transactionView(created)) : missing();
			}
			if (parts.length === 2 && method === "GET") return page([...txnsOf(rid)].reverse().map(transactionView), url);
			const txn = txnsOf(rid).find((item) => item.rid === id);
			if (!txn) return missing();
			if (parts.length === 3 && method === "GET") return json(transactionView(txn));
			if (parts.length === 4 && method === "POST" && ["commit", "abort"].includes(action)) {
				if (txn.status !== "OPEN") return conflict();
				const response = await catalogCall(ctx, "POST", `/${rid}/transactions/${id}/${action === "abort" ? "abortWithMetadata" : "commit"}`);
				if (!response || !response.ok) return response;
				await flush();
				return json(transactionView(txn));
			}
		}
		if (section === "files") {
			const end = txnsOf(rid).find((txn) => txn.rid === url.searchParams.get("endTransactionRid"));
			const readBranch = end?.branchId ?? url.searchParams.get("branchName") ?? "master";
			if (method === "GET" && !rawReadAllowed(rid, readBranch)) return conjureErrorResponse("PERMISSION_DENIED", "Default:PermissionDenied", {});
			const upload = parts.at(-1) === "upload" && method === "POST";
			const content = parts.at(-1) === "content" && method === "GET";
			const filePath = parts.slice(2, upload || content ? -1 : undefined).join("/");
			if (upload) {
				if (!filePath || filePath.split("/").some((part) => !part || part === "." || part === "..")) return invalid("invalid file path");
				const transactionRid = url.searchParams.get("transactionRid");
				let txn = transactionRid ? txnsOf(rid).find((item) => item.rid === transactionRid) : undefined;
				if (transactionRid && !txn) return missing();
				if (txn && (txn.status !== "OPEN" || txn.type === "DELETE")) return conflict();
				const bytes = new Uint8Array(await ctx.req.arrayBuffer());
				if (!txn) {
					const transactionType = url.searchParams.get("transactionType") ?? "UPDATE";
					if (!["APPEND", "UPDATE", "SNAPSHOT"].includes(transactionType)) return invalid("invalid transactionType");
					const started = await catalogCall(ctx, "POST", `/${rid}/transactions`, { transactionType, branchId: url.searchParams.get("branchName") ?? "master" });
					if (!started || !started.ok) return started;
					const result = await started.json();
					txn = txnsOf(rid).find((item) => item.rid === result.rid);
				}
				if (!txn) return missing();
				if (txn.status !== "OPEN") return conflict();
				const value: DataFile = { datasetRid: rid, transactionRid: txn.rid, path: filePath, bytes, content: new TextDecoder().decode(bytes), sizeBytes: bytes.length };
				const existing = files.find((file) => file.datasetRid === rid && file.transactionRid === txn.rid && file.path === filePath);
				if (existing) Object.assign(existing, value);
				else files.push(value);
				if (!transactionRid) await catalogCall(ctx, "POST", `/${rid}/transactions/${txn.rid}/commit`);
				const resource = byRid(rid);
				if (resource) resource.updatedAt = now();
				scheduleFlush();
				await flush();
				return json(fileView(value));
			}
			if (method === "GET") {
				const view = visibleFiles(rid, url);
				if (!view) return missing();
				if (parts.length === 2) return page(view.map(fileView), url);
				const file = view.find((item) => item.path === filePath);
				if (!file) return missing();
				return content ? new Response(file.bytes ?? file.content, { headers: { "content-type": "application/octet-stream" } }) : json(fileView(file));
			}
		}
		return undefined;
	},
} satisfies Service;
