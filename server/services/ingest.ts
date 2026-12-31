import { requireWrite } from "../lib/access";
import {
	branches,
	byRid,
	type Field,
	files,
	me,
	notifyTransactionCommit,
	now,
	resources,
	schemas,
	transactions,
	scheduleFlush,
} from "../lib/store";
import { json, type Service } from "../router";

const prefix = "/fossantir/api/ingest";
const defaultParent = "ri.compass.main.folder.datasets";
const maxBytes = 20 * 1024 * 1024;

const parseCsv = (text: string) => {
	const rows: string[][] = [];
	let field = "";
	let row: string[] = [];
	let quoted = false;
	const flush = () => {
		row.push(field);
		field = "";
		if (row.length > 1 || row[0] !== "") rows.push(row);
		row = [];
	};
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if (quoted) {
			if (c !== '"') {
				field += c;
				continue;
			}
			if (text[i + 1] === '"') {
				field += '"';
				i++;
				continue;
			}
			quoted = false;
			continue;
		}
		if (c === '"') quoted = true;
		else if (c === ",") {
			row.push(field);
			field = "";
		} else if (c === "\n" || c === "\r") {
			if (c === "\r" && text[i + 1] === "\n") i++;
			flush();
		} else field += c;
	}
	if (field !== "" || row.length) flush();
	return rows;
};

const raw = (v: unknown) => {
	if (v === null || v === undefined) return "";
	return typeof v === "object" ? JSON.stringify(v) : String(v);
};

const cell = (s: string) =>
	/[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;

const toCsv = (header: string[], rows: string[][]) =>
	`${[header, ...rows].map((r) => r.map(cell).join(",")).join("\n")}\n`;

const sniff = (values: string[]): Field["type"] => {
	const filled = values.filter((v) => v.trim() !== "");
	if (!filled.length) return "STRING";
	if (filled.every((v) => /^(true|false)$/i.test(v.trim()))) return "BOOLEAN";
	if (filled.every((v) => /^\d{4}-\d{2}-\d{2}$/.test(v.trim()))) return "DATE";
	if (
		filled.every((v) =>
			/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d+)?Z?$/.test(
				v.trim(),
			),
		)
	)
		return "TIMESTAMP";
	if (filled.every((v) => /^[-+]?\d+$/.test(v.trim())))
		return filled.some((v) => Math.abs(Number(v)) > 2147483647)
			? "LONG"
			: "INTEGER";
	if (
		filled.every((v) =>
			/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(v.trim()),
		)
	)
		return "DOUBLE";
	return "STRING";
};

const fromJson = (content: string) => {
	const data = JSON.parse(content);
	const list = Array.isArray(data)
		? data
		: Array.isArray(data?.rows)
			? data.rows
			: undefined;
	if (!list) throw new Error("json content must be an array of objects");
	const objects = list.filter(
		(x) => x && typeof x === "object" && !Array.isArray(x),
	);
	if (objects.length !== list.length)
		throw new Error("json content must be an array of objects");
	const header = [...new Set(objects.flatMap((o) => Object.keys(o)))];
	const rows = objects.map((o) => header.map((h) => raw(o[h])));
	return { header, rows };
};

const summary = (rid: string) => {
	const res = byRid(rid);
	if (!res || res.type !== "dataset") return undefined;
	const datasetFiles = files.filter((f) => f.datasetRid === rid);
	const csvFile = datasetFiles.find((f) => f.path === "data.csv");
	const hasJson = datasetFiles.some((f) => f.path === "data.json");
	const rowCount = csvFile
		? Math.max(0, csvFile.content.split("\n").length - 2)
		: 0;
	return {
		rid,
		name: res.name,
		parentRid: res.parent,
		format: hasJson ? "json" : "csv",
		rowCount,
		createdAt: res.createdAt,
		schema: schemas.find((s) => s.datasetRid === rid)?.fields ?? [],
	};
};

const remove = <T>(arr: T[], pred: (x: T) => boolean) => {
	for (let i = arr.length - 1; i >= 0; i--) if (pred(arr[i])) arr.splice(i, 1);
};

const svc: Service = {
	name: "ingest",
	prefix,
	handle: async ({ path, method, body }) => {
		const rest = path.slice(prefix.length);

		if (rest === "/datasets" && method === "GET") {
			const datasets = resources
				.filter((r) => r.type === "dataset")
				.map((r) => summary(r.rid))
				.filter(Boolean);
			return json({ datasets });
		}

		if (rest === "/datasets" && method === "POST") {
			const req = (await body()) as {
				name?: unknown;
				parentRid?: unknown;
				format?: unknown;
				content?: unknown;
			};
			const name = typeof req?.name === "string" ? req.name.trim() : "";
			if (!name) return json({ error: "name is required" }, { status: 400 });
			if (req.format !== "csv" && req.format !== "json")
				return json({ error: "format must be csv or json" }, { status: 400 });
			if (typeof req.content !== "string" || !req.content.length)
				return json(
					{ error: "content must be a non-empty string" },
					{ status: 400 },
				);
			if (Buffer.byteLength(req.content) > maxBytes)
				return json({ error: "content exceeds 20MB" }, { status: 413 });

			const parentRid =
				typeof req.parentRid === "string" && req.parentRid
					? req.parentRid
					: defaultParent;
			const parent = byRid(parentRid);
			if (
				parent?.type !== "compass-folder" &&
				parent?.type !== "compass-project"
			)
				return json(
					{ error: "parentRid is not a folder or project" },
					{ status: 400 },
				);
			await requireWrite(parentRid);
			if (
				resources.some(
					(x) =>
						x.type === "dataset" && x.parent === parentRid && x.name === name,
				)
			)
				return json(
					{ error: "a dataset with that name already exists in the parent" },
					{ status: 409 },
				);

			let header: string[];
			let rows: string[][];
			try {
				if (req.format === "json") ({ header, rows } = fromJson(req.content));
				else [header = [], ...rows] = parseCsv(req.content);
			} catch (e) {
				return json({ error: (e as Error).message }, { status: 400 });
			}
			if (!header.length)
				return json({ error: "no columns found" }, { status: 400 });
			if (new Set(header).size !== header.length)
				return json({ error: "duplicate column names" }, { status: 400 });

			const fields: Field[] = header.map((col, i) => {
				const values = rows.map((r) => r[i] ?? "");
				return {
					name: col,
					type: sniff(values),
					nullable: values.some((v) => v.trim() === ""),
				};
			});

			const id = crypto.randomUUID();
			const rid = `ri.foundry.main.dataset.${id}`;
			const txnRid = `ri.foundry-catalog.main.transaction.${id}-1`;
			const ts = now();
			const csv = toCsv(header, rows);

			resources.push({
				rid,
				name,
				type: "dataset",
				parent: parentRid,
				createdBy: me.id,
				createdAt: ts,
				updatedAt: ts,
				description: `ingested from ${req.format}`,
			});
			branches.push({
				id: "master",
				rid: `ri.foundry-catalog.main.branch.${id}-master`,
				datasetRid: rid,
				parentBranchId: null,
				createdAt: ts,
			});
			transactions.push({
				rid: txnRid,
				datasetRid: rid,
				branchId: "master",
				status: "COMMITTED",
				type: "SNAPSHOT",
				startedAt: ts,
				closedAt: ts,
			});
			notifyTransactionCommit(rid);
			files.push({
				path: "data.csv",
				datasetRid: rid,
				transactionRid: txnRid,
				sizeBytes: Buffer.byteLength(csv),
				content: csv,
			});
			if (req.format === "json")
				files.push({
					path: "data.json",
					datasetRid: rid,
					transactionRid: txnRid,
					sizeBytes: Buffer.byteLength(req.content),
					content: req.content,
				});
			schemas.push({ datasetRid: rid, branchId: "master", fields });
			scheduleFlush();

			return json({ rid, ...summary(rid) }, { status: 201 });
		}

		const match = rest.match(/^\/datasets\/([^/]+)$/);
		if (!match) return undefined;
		const rid = decodeURIComponent(match[1]);

		if (method === "GET") {
			const s = summary(rid);
			return s ? json(s) : json({ error: "not a dataset" }, { status: 404 });
		}

		if (method === "DELETE") {
			const res = byRid(rid);
			if (!res || res.type !== "dataset")
				return json({ error: "not a dataset" }, { status: 404 });
			remove(resources, (x) => x.rid === rid);
			remove(branches, (x) => x.datasetRid === rid);
			remove(transactions, (x) => x.datasetRid === rid);
			remove(files, (x) => x.datasetRid === rid);
			remove(schemas, (x) => x.datasetRid === rid);
			scheduleFlush();
			return json({ deleted: rid });
		}

		return undefined;
	},
};

export default svc;
