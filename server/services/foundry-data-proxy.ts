import { currentUser } from "../lib/current-user";
import { permissionDenied } from "../lib/conjure";
import { isVirtual, previewRows } from "../lib/dataset-rows";
import { assertAccess, rawReadAllowed, requireWrite } from "../lib/access";
import { missingMarkings } from "../lib/markings-enforce";
import { hasStream } from "../lib/streams";
import {
	branchesOf,
	byRid,
	type DataFile,
	type Field,
	fileBody,
	fileData,
	files,
	filesOf,
	isDataset,
	now,
	resources,
	schemaOf,
	txnsOf,
} from "../lib/store";
import { json, type Service } from "../router";
import { executeSqlQuery } from "./foundry-sql-server";

const prefix = "/foundry-data-proxy/api";
const attachmentHeader = (fileName: string) =>
	`attachment; filename="${fileName.replace(/"/g, "")}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
const csv = (body: string, fileName?: string) =>
	new Response(body, {
		headers: {
			"content-type": "text/csv; charset=utf-8",
			...(fileName ? { "content-disposition": attachmentHeader(fileName) } : {}),
		},
	});
const notFound = (message: string) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "Default:NotFound",
			errorInstanceId: crypto.randomUUID(),
			parameters: { message },
		},
		{ status: 404 },
	);
const alreadyExists = (logicalPath: string) =>
	json(
		{
			errorCode: "INVALID_ARGUMENT",
			errorName: "Default:InvalidArgument",
			errorInstanceId: crypto.randomUUID(),
			parameters: { logicalPath },
		},
		{ status: 400 },
	);

const upsertFile = (
	datasetRid: string,
	transactionRid: string,
	rawPath: string,
	data: Uint8Array,
	overwrite: boolean,
) => {
	const logicalPath = rawPath.replace(/^\/+/, "");
	const idx = files.findIndex(
		(f) =>
			f.datasetRid === datasetRid &&
			f.transactionRid === transactionRid &&
			f.path === logicalPath,
	);
	if (idx >= 0 && !overwrite) return false;
	const next: DataFile = {
		path: logicalPath,
		datasetRid,
		transactionRid,
		sizeBytes: data.byteLength,
		...fileBody(data),
	};
	if (idx >= 0) files[idx] = next;
	else files.push(next);
	return true;
};

const multipartPath = (fieldName: string, value: FormDataEntryValue) => {
	const fileName =
		typeof value === "object" &&
		value !== null &&
		"name" in value &&
		typeof value.name === "string"
			? value.name
			: "";
	if (["file", "files", "files[]", "data", ""].includes(fieldName))
		return (fileName || fieldName).replace(/^\/+/, "");
	if (fieldName.includes("/") || fieldName.includes("."))
		return fieldName.replace(/^\/+/, "");
	if (fileName && fileName !== "blob") return fileName.replace(/^\/+/, "");
	return fieldName.replace(/^\/+/, "");
};

const isInternalLog = (file: DataFile) => file.path.startsWith("_/_logs/");

const splitCsv = (line: string) => line.split(",");

const readerClass = "com.palantir.foundry.spark.input.ParquetDataFrameReader";

const toFoundrySchema = (fields: Field[]) => ({
	fieldSchemaList: fields.map((f) => ({
		name: f.name,
		type: f.type.toUpperCase(),
		nullable: f.nullable,
		customMetadata: {},
	})),
	primaryKey: null,
	dataFrameReaderClass: readerClass,
	customMetadata: { format: "parquet", options: {} },
});

const compassPath = (rid: string) => {
	const names: string[] = [];
	for (let at = byRid(rid); at; at = at.parent ? byRid(at.parent) : undefined)
		names.unshift(at.name);
	return `/${names.join("/")}`;
};

const matchesTablePattern = (candidate: string, pattern: string) => {
	const lowerCandidate = candidate.toLowerCase();
	const lowerPattern = pattern.toLowerCase();
	if (lowerCandidate.includes(lowerPattern)) return true;
	let c = 0;
	let p = 0;
	let star = -1;
	let mark = 0;
	while (c < lowerCandidate.length) {
		const token = lowerPattern[p];
		if (p < lowerPattern.length && (token === "_" || token === lowerCandidate[c])) {
			c++;
			p++;
		} else if (p < lowerPattern.length && (token === "%" || token === "*")) {
			star = p++;
			mark = c;
		} else if (star >= 0) {
			p = star + 1;
			c = ++mark;
		} else return false;
	}
	while (lowerPattern[p] === "%" || lowerPattern[p] === "*") p++;
	return p === lowerPattern.length;
};

const resolveFiles = (
	datasetRid: string,
	ref: string,
	startTransactionRid?: string | null,
	branchId?: string,
) => {
	const allTransactions = txnsOf(datasetRid);
	const endTransaction = ref.startsWith("ri.")
		? allTransactions.find((transaction) => transaction.rid === ref)
		: undefined;
	if (ref.startsWith("ri.") && !endTransaction) return [];
	if (endTransaction && branchId && endTransaction.branchId !== branchId)
		return [];
	const branch = branchId ?? endTransaction?.branchId ?? ref;
	const committed = allTransactions.filter(
		(transaction) =>
			transaction.branchId === branch && transaction.status === "COMMITTED",
	);
	const end = endTransaction
		? committed.findIndex((transaction) => transaction.rid === ref)
		: committed.length - 1;
	if (end < 0) return [];
	const start = startTransactionRid
		? committed.findIndex(
				(transaction) => transaction.rid === startTransactionRid,
			)
		: 0;
	if (start < 0 || start > end) return [];
	const selected = committed.slice(start, end + 1);
	const snapshot = startTransactionRid
		? -1
		: selected.findLastIndex((transaction) => transaction.type === "SNAPSHOT");
	const visible = snapshot < 0 ? selected : selected.slice(snapshot);
	const allFiles = filesOf(datasetRid);
	return visible.flatMap((transaction) =>
		allFiles.filter((file) => file.transactionRid === transaction.rid),
	);
};

const latestByPath = (list: DataFile[]) => [
	...new Map(list.map((f) => [f.path, f])).values(),
];

const concat = (list: DataFile[], includeColumnNames: boolean) => {
	const out: string[] = [];
	list
		.filter((f) => !isInternalLog(f))
		.forEach((f, i) => {
			const lines = f.content.split("\n").filter((l) => l.length > 0);
			out.push(...(i === 0 && includeColumnNames ? lines : lines.slice(1)));
		});
	return out.length > 0 ? `${out.join("\n")}\n` : "";
};

const markingsDenied = async (datasetRid: string) => {
	const missing = await missingMarkings(currentUser(), datasetRid);
	if (missing.length === 0) return undefined;
	return permissionDenied("Default:PermissionDenied", {
		resourceRid: datasetRid,
		missingMarkingIds: missing,
		markingIds: missing,
	});
};

const policyDenied = (datasetRid: string) =>
	rawReadAllowed(datasetRid)
		? undefined
		: permissionDenied("Default:PermissionDenied", {
				resourceRid: datasetRid,
				reason: "row or column policies apply; read through a query instead",
			});

const svc: Service = {
	name: "foundry-data-proxy",
	prefix,
	handle: async ({ req, url, path, method, body }) => {
		const rawRest = path.slice(prefix.length);
		const isWeb = rawRest.startsWith("/web/dataproxy/");
		const rest = rawRest.replace(/^\/web(?=\/dataproxy)/, "");
		const q = url.searchParams;

		if (rest === "/dataproxy/ping")
			return new Response("pong", {
				headers: { "content-type": "text/plain" },
			});
		if (rest === "/dataproxy/tables" && method === "GET") {
			const requestedBranch = q.get("branchId");
			const includeSchema = q.get("includeSchema") !== "false";
			const pattern = q.get("tableNamePattern")?.trim();
			const datasets = resources.filter((r) => r.type === "dataset");
			const tables = datasets.flatMap((ds) => {
				const branches = branchesOf(ds.rid);
				if (
					requestedBranch &&
					branches.length > 0 &&
					!branches.some((b) => b.id === requestedBranch) &&
					!schemaOf(ds.rid, requestedBranch)
				)
					return [];
				const branchId = requestedBranch || branches[0]?.id || "master";
				const resourcePath = compassPath(ds.rid);
				if (
					pattern &&
					!matchesTablePattern(ds.name, pattern) &&
					!matchesTablePattern(resourcePath, pattern) &&
					!matchesTablePattern(ds.rid, pattern)
				)
					return [];
				if (!includeSchema)
					return [
						{
							rid: ds.rid,
							datasetRid: ds.rid,
							name: ds.name,
							tableName: ds.name,
							path: resourcePath,
							branchId,
						},
					];
				const list = latestByPath(
					resolveFiles(ds.rid, branchId, undefined, branchId),
				);
				const fields =
					schemaOf(ds.rid, branchId)?.fields ??
					splitCsv(list[0]?.content.split("\n")[0] ?? "")
						.filter(Boolean)
						.map((name) => ({ name, type: "STRING", nullable: true }));
				const foundrySchema = toFoundrySchema(fields);
				return [
					{
						rid: ds.rid,
						datasetRid: ds.rid,
						name: ds.name,
						tableName: ds.name,
						path: resourcePath,
						branchId,
						foundrySchema,
						schema: foundrySchema,
					},
				];
			});
			return json(tables);
		}

		if (
			(rest === "/dataproxy/query" ||
				rest === "/dataproxy/queryWithFallbacks") &&
			method === "POST"
		) {
			const b = (await body()) as
				| string
				| {
						query?: string;
						sql?: string;
						datasetRid?: string;
						branchId?: string;
				  }
				| null;
			const sqlText =
				typeof b === "string"
					? b.trim()
					: (b?.query ?? b?.sql ?? "").trim();
			if (sqlText) {
				try {
					const result = await executeSqlQuery(sqlText);
					const fields: Field[] = result.columns.map((c) => ({
						name: c.name,
						type: c.type.toUpperCase(),
						nullable: true,
					}));
					const foundrySchema = toFoundrySchema(fields);
					return json({
						foundrySchema,
						isTruncated: false,
						columns: fields,
						rows: result.rows,
					});
				} catch (e) {
					return json(
						{
							message: (e as Error).message,
							stackTrace: (e as Error).message,
						},
						{ status: 400 },
					);
				}
			}
			const datasetRid = typeof b === "object" ? b?.datasetRid : undefined;
			if (datasetRid) {
				if (!isDataset(datasetRid))
					return notFound(`dataset ${datasetRid} not found`);
				await assertAccess(datasetRid);
				const denied =
					(await markingsDenied(datasetRid)) ??
					(isVirtual(datasetRid) ? undefined : policyDenied(datasetRid));
				if (denied) return denied;
			}
			const branchId =
				(typeof b === "object" ? b?.branchId : undefined) ??
				q.get("defaultBranchId") ??
				q.getAll("fallbackBranchIds")[0] ??
				"master";
			const list = datasetRid
				? latestByPath(
						resolveFiles(datasetRid, branchId, undefined, branchId),
					).filter((f) => !isInternalLog(f))
				: [];
			const schema = datasetRid ? schemaOf(datasetRid, branchId) : undefined;
			if (datasetRid && isVirtual(datasetRid)) {
				const shown = await previewRows(datasetRid);
				const fields =
					schema?.fields ??
					shown.columns.map((name) => ({
						name,
						type: "STRING",
						nullable: true,
					}));
				return json({
					foundrySchema: toFoundrySchema(fields),
					isTruncated: false,
					columns: fields,
					rows: shown.rows,
				});
			}
			const rows = list.flatMap((f) =>
				f.content.split("\n").filter(Boolean).slice(1).map(splitCsv),
			);
			const fields =
				schema?.fields ??
				splitCsv(list[0]?.content.split("\n")[0] ?? "")
					.filter(Boolean)
					.map((name) => ({ name, type: "STRING", nullable: true }));
			return json({
				foundrySchema: toFoundrySchema(fields),
				isTruncated: false,
				columns: fields,
				rows,
			});
		}

		const concatStart = rest.match(
			/^\/concatenation-tasks\/datasets\/([^/]+)\/transactions\/([^/]+)\/start$/,
		);
		if (concatStart && method === "POST") {
			const datasetRid = decodeURIComponent(concatStart[1]);
			const transactionRid = decodeURIComponent(concatStart[2]);
			await requireWrite(datasetRid);
			if (!isDataset(datasetRid))
				return notFound(`dataset ${datasetRid} not found`);
			const b = (await body()) as {
				sourcePaths?: string[];
				destinationPath?: string;
			};
			const sourcePaths = (b?.sourcePaths ?? []).map((p) =>
				p.replace(/^\/+/, ""),
			);
			const destinationPath = (b?.destinationPath ?? "").replace(/^\/+/, "");
			if (!destinationPath)
				return json(
					{
						errorCode: "INVALID_ARGUMENT",
						errorName: "Default:InvalidArgument",
					},
					{ status: 400 },
				);
			const chunks = sourcePaths.map((sourcePath) =>
				files.find(
					(f) =>
						f.datasetRid === datasetRid &&
						f.transactionRid === transactionRid &&
						f.path === sourcePath,
				),
			);
			if (chunks.some((c) => !c))
				return notFound("one or more concatenation source chunks not found");
			const combined = new Uint8Array(
				await new Blob(chunks.map((c) => (c ? fileData(c) : ""))).arrayBuffer(),
			);
			for (const sourcePath of sourcePaths) {
				const idx = files.findIndex(
					(f) =>
						f.datasetRid === datasetRid &&
						f.transactionRid === transactionRid &&
						f.path === sourcePath,
				);
				if (idx >= 0) files.splice(idx, 1);
			}
			upsertFile(datasetRid, transactionRid, destinationPath, combined, true);
			return json({
				concatenationTaskId: `ri.foundry-data-proxy.main.concatenation-task.${crypto.randomUUID()}`,
			});
		}

		const concatStatus = rest.match(
			/^\/concatenation-tasks\/tasks\/([^/]+)\/status-report$/,
		);
		if (concatStatus && method === "GET") {
			return json({
				reportedAt: now(),
				status: { type: "success", success: {} },
			});
		}

		const m = rest.match(/^\/dataproxy\/datasets\/([^/]+)\/(.*)$/);
		if (!m) return undefined;
		const datasetRid = decodeURIComponent(m[1]);
		const tail = m[2];
		if (!isDataset(datasetRid))
			return notFound(`dataset ${datasetRid} not found`);

		if (method === "POST" && !tail.endsWith("/html")) await requireWrite(datasetRid);
		if (method === "POST") {
			const overwrite = q.get("overwrite") !== "false";
			const put = tail.match(/^transactions\/([^/]+)\/putFile$/);
			const logicalPath = q.get("logicalPath");
			if (put && logicalPath) {
				const transactionRid = decodeURIComponent(put[1]);
				if (!txnsOf(datasetRid).some((t) => t.rid === transactionRid))
					return notFound(`transaction ${transactionRid} not found`);
				const content = new Uint8Array(await req.arrayBuffer());
				if (
					!upsertFile(
						datasetRid,
						transactionRid,
						logicalPath,
						content,
						overwrite,
					)
				)
					return alreadyExists(logicalPath);
				return new Response(null, { status: 204 });
			}
			const putFilesMatch = tail.match(/^transactions\/([^/]+)$/);
			if (putFilesMatch) {
				const transactionRid = decodeURIComponent(putFilesMatch[1]);
				if (!txnsOf(datasetRid).some((t) => t.rid === transactionRid))
					return notFound(`transaction ${transactionRid} not found`);
				const form = await req.formData();
				const entries: Array<{ path: string; content: Uint8Array }> = [];
				for (const [fieldName, value] of form.entries()) {
					const path = multipartPath(fieldName, value);
					if (!path) continue;
					const content =
						typeof value === "string"
							? new TextEncoder().encode(value)
							: new Uint8Array(await value.arrayBuffer());
					if (
						!overwrite &&
						files.some(
							(f) =>
								f.datasetRid === datasetRid &&
								f.transactionRid === transactionRid &&
								f.path === path,
						)
					)
						return alreadyExists(path);
					entries.push({ path, content });
				}
				for (const entry of entries) {
					upsertFile(
						datasetRid,
						transactionRid,
						entry.path,
						entry.content,
						overwrite,
					);
				}
				return new Response(null, { status: 204 });
			}
			const html = tail.match(/^branches\/([^/]+)\/html$/);
			if (html) {
				const denied = (await markingsDenied(datasetRid)) ?? policyDenied(datasetRid);
				if (denied) return denied;
				const text = concat(
					latestByPath(resolveFiles(datasetRid, decodeURIComponent(html[1]))),
					q.get("includeColumnNames") !== "false",
				);
				const rows = text
					.split("\n")
					.filter(Boolean)
					.map(
						(l) =>
							`<tr>${splitCsv(l)
								.map((c) => `<td>${Bun.escapeHTML(c)}</td>`)
								.join("")}</tr>`,
					);
				return new Response(`<table>${rows.join("")}</table>`, {
					headers: { "content-type": "text/html; charset=utf-8" },
				});
			}
			return undefined;
		}

		if (method !== "GET" && method !== "HEAD") return undefined;

		const denied = (await markingsDenied(datasetRid)) ?? policyDenied(datasetRid);
		if (denied) return denied;

		const dump = tail.match(/^branches\/([^/]+)\/(csv|csvs)$/);
		if (dump) {
			const branchId = decodeURIComponent(dump[1]);
			const includeColumnNames = q.get("includeColumnNames") !== "false";
			const includeBom = q.get("includeBom") === "true";
			const list = latestByPath(
				resolveFiles(
					datasetRid,
					q.get("endTransactionRid") ?? branchId,
					q.get("startTransactionRid"),
					branchId,
				),
			);
			let csvBody = concat(list, includeColumnNames);
			if (
				hasStream(datasetRid, branchId) ||
				(!csvBody && isVirtual(datasetRid, branchId))
			) {
				const shown = await previewRows(datasetRid, 1000, branchId);
				const lines = [
					...(includeColumnNames && shown.columns.length > 0
						? [shown.columns.join(",")]
						: []),
					...shown.rows.map((r) => r.map((v) => String(v ?? "")).join(",")),
				];
				csvBody = lines.length > 0 ? `${lines.join("\n")}\n` : "";
			}
			const payload = includeBom ? `\uFEFF${csvBody}` : csvBody;
			const shouldDownload =
				isWeb || dump[2] === "csvs" || q.get("download") === "true";
			const datasetName =
				byRid(datasetRid)?.name ?? datasetRid.split(".").pop() ?? "dataset";
			return csv(
				payload,
				shouldDownload ? `${datasetName}.csv` : undefined,
			);
		}

		const iqy = tail.match(/^branches\/([^/]+)\/iqy$/);
		if (iqy) {
			return new Response(
				`WEB\n1\n${url.origin}${prefix}/dataproxy/datasets/${datasetRid}/branches/${iqy[1]}/csv\n`,
				{ headers: { "content-type": "text/plain" } },
			);
		}

		const preview = tail.match(/^branches\/([^/]+)\/preview$/);
		if (preview) {
			const branchId = decodeURIComponent(preview[1]);
			const list = latestByPath(
				resolveFiles(
					datasetRid,
					q.get("endTransactionRid") ?? branchId,
					undefined,
					branchId,
				),
			).filter((f) => !isInternalLog(f));
			if (isVirtual(datasetRid, branchId) || hasStream(datasetRid, branchId)) {
				const shown = await previewRows(datasetRid, 1000, branchId);
				const fields =
					schemaOf(datasetRid, branchId)?.fields ??
					shown.columns.map((name) => ({
						name,
						type: "STRING",
						nullable: true,
					}));
				return json({
					foundrySchema: toFoundrySchema(fields),
					isTruncated: false,
					columns: shown.columns,
					rows: shown.rows,
					schema: fields,
				});
			}
			const columns =
				schemaOf(datasetRid, branchId)?.fields.map((f) => f.name) ??
				splitCsv(list[0]?.content.split("\n")[0] ?? "");
			const fields =
				schemaOf(datasetRid, branchId)?.fields ??
				columns
					.filter(Boolean)
					.map((name) => ({ name, type: "STRING", nullable: true }));
			const rows = list.flatMap((f) =>
				f.content.split("\n").filter(Boolean).slice(1).map(splitCsv),
			);
			return json({
				foundrySchema: toFoundrySchema(fields),
				isTruncated: false,
				columns,
				rows,
				schema: fields,
			});
		}

		const listing = tail.match(/^(?:branches|views)\/([^/]+)\/files$/);
		if (listing) {
			const list = latestByPath(
				resolveFiles(
					datasetRid,
					decodeURIComponent(listing[1]),
					q.get("startTransactionRid"),
				),
			);
			return json(
				list.map((f) => ({
					logicalPath: f.path,
					physicalPath: f.path,
					fileMetadata: { length: f.sizeBytes },
					transactionRid: f.transactionRid,
					sizeBytes: f.sizeBytes,
				})),
			);
		}

		const file = tail.match(/^(transactions|views|branches)\/([^/]+)\/(.+)$/);
		if (!file) return undefined;
		const ref = decodeURIComponent(file[2]);
		const logicalPath = decodeURIComponent(file[3]);
		const candidates =
			file[1] === "transactions"
				? filesOf(datasetRid).filter((entry) => entry.transactionRid === ref)
				: resolveFiles(datasetRid, ref, q.get("startTransactionRid"));
		const found = latestByPath(candidates).find(
			(entry) => entry.path === logicalPath,
		);
		if (!found)
			return notFound(`file ${logicalPath} not found in ${datasetRid}`);
		const type = logicalPath.endsWith(".csv")
			? "text/csv; charset=utf-8"
			: "application/octet-stream";
		const disposition =
			isWeb || q.get("download") === "true"
				? {
						"content-disposition": attachmentHeader(
							logicalPath.split("/").pop() ?? "download",
						),
					}
				: {};
		return new Response(method === "HEAD" ? null : fileData(found), {
			headers: {
				"content-type": type,
				"content-length": String(found.sizeBytes),
				"last-modified": new Date(now()).toUTCString(),
				...disposition,
			},
		});
	},
};

export default svc;
