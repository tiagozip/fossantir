import { assertAccess, readabilityFor, WRITE } from "../lib/access";
import { checkRateLimit } from "../lib/rate-limit";
import {
	branches,
	byRid,
	type Field,
	files,
	filesOf,
	isDataset,
	me,
	notifyTransactionCommit,
	now,
	resources,
	schemas,
	transactions,
	scheduleFlush,
} from "../lib/store";
import { json, type Service } from "../router";

const prefix = "/fossantir/api/data";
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

const cell = (s: string) =>
	/[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;

const toCsv = (header: string[], rows: string[][]) =>
	`${[header, ...rows].map((r) => r.map(cell).join(",")).join("\n")}\n`;

const raw = (v: unknown) => {
	if (v === null || v === undefined) return "";
	return typeof v === "object" ? JSON.stringify(v) : String(v);
};

const sniff = (values: string[]): Field["type"] => {
	const filled = values.filter((v) => v.trim() !== "");
	if (!filled.length) return "STRING";
	if (filled.every((v) => /^(true|false)$/i.test(v.trim()))) return "BOOLEAN";
	if (filled.every((v) => /^\d{4}-\d{2}-\d{2}$/.test(v.trim()))) return "DATE";
	if (
		filled.every((v) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(v.trim()))
	)
		return "TIMESTAMP";
	if (filled.every((v) => /^[-+]?\d+$/.test(v.trim()))) return "INTEGER";
	if (
		filled.every((v) =>
			/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(v.trim()),
		)
	)
		return "DOUBLE";
	return "STRING";
};

const fieldsFor = (header: string[], rows: string[][]): Field[] =>
	header.map((col, i) => {
		const values = rows.map((r) => r[i] ?? "");
		return {
			name: col,
			type: sniff(values),
			nullable: values.some((v) => v.trim() === ""),
		};
	});

const rowsFromJson = (data: unknown) => {
	const list = Array.isArray(data) ? data : [data];
	const objects = list.filter(
		(x) => x && typeof x === "object" && !Array.isArray(x),
	) as Record<string, unknown>[];
	if (objects.length !== list.length)
		throw new Error("json body must be an object or an array of objects");
	const header = [...new Set(objects.flatMap((o) => Object.keys(o)))];
	const rows = objects.map((o) => header.map((h) => raw(o[h])));
	return { header, rows };
};

const rowsFromCsv = (text: string) => {
	const [header = [], ...rows] = parseCsv(text);
	return { header, rows };
};

const dataFileOf = (rid: string) =>
	filesOf(rid).find((f) => f.path === "data.csv");

const currentTable = (rid: string) => {
	const file = dataFileOf(rid);
	if (!file) return { header: [] as string[], rows: [] as string[][] };
	const [header = [], ...rows] = parseCsv(file.content);
	return { header, rows };
};

const summary = (rid: string) => {
	const res = byRid(rid);
	if (!res || res.type !== "dataset") return undefined;
	const file = dataFileOf(rid);
	const rowCount = file ? Math.max(0, file.content.split("\n").length - 2) : 0;
	return {
		rid,
		name: res.name,
		parentRid: res.parent,
		rowCount,
		createdAt: res.createdAt,
		schema: schemas.find((s) => s.datasetRid === rid)?.fields ?? [],
	};
};

const createDataset = (name: string, parentRid: string) => {
	const id = crypto.randomUUID();
	const rid = `ri.foundry.main.dataset.${id}`;
	const ts = now();
	resources.push({
		rid,
		name,
		type: "dataset",
		parent: parentRid,
		createdBy: me.id,
		createdAt: ts,
		updatedAt: ts,
		description: "created via fossantir data api",
	});
	branches.push({
		id: "master",
		rid: `ri.foundry-catalog.main.branch.${id}-master`,
		datasetRid: rid,
		parentBranchId: null,
		createdAt: ts,
	});
	transactions.push({
		rid: `ri.foundry-catalog.main.transaction.${id}-1`,
		datasetRid: rid,
		branchId: "master",
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: ts,
		closedAt: ts,
	});
	schemas.push({ datasetRid: rid, branchId: "master", fields: [] });
	scheduleFlush();
	return rid;
};

const appendRows = (rid: string, newHeader: string[], newRows: string[][]) => {
	const current = currentTable(rid);
	const mergedHeader = [...current.header];
	for (const col of newHeader)
		if (!mergedHeader.includes(col)) mergedHeader.push(col);

	const existing = current.rows.map((r) =>
		mergedHeader.map((_, i) => (i < current.header.length ? (r[i] ?? "") : "")),
	);
	const incoming = newRows.map((r) =>
		mergedHeader.map((col) => {
			const idx = newHeader.indexOf(col);
			return idx >= 0 ? (r[idx] ?? "") : "";
		}),
	);
	const allRows = [...existing, ...incoming];
	const seen = new Set<string>();
	const uniqueRows = [];
	for (const r of allRows) {
		const key = r.join("\0");
		if (!seen.has(key)) {
			seen.add(key);
			uniqueRows.push(r);
		}
	}

	const content = toCsv(mergedHeader, uniqueRows);
	const ts = now();
	const txnId = crypto.randomUUID();
	const txnRid = `ri.foundry-catalog.main.transaction.${txnId}`;
	transactions.push({
		rid: txnRid,
		datasetRid: rid,
		branchId: "master",
		status: "COMMITTED",
		type: dataFileOf(rid) ? "APPEND" : "SNAPSHOT",
		startedAt: ts,
		closedAt: ts,
	});
	notifyTransactionCommit(rid);

	const file = dataFileOf(rid);
	if (file) {
		file.content = content;
		file.sizeBytes = Buffer.byteLength(content);
		file.transactionRid = txnRid;
	} else {
		files.push({
			path: "data.csv",
			datasetRid: rid,
			transactionRid: txnRid,
			sizeBytes: Buffer.byteLength(content),
			content,
		});
	}

	const fields = fieldsFor(mergedHeader, uniqueRows);
	const schema = schemas.find(
		(s) => s.datasetRid === rid && s.branchId === "master",
	);
	if (schema) schema.fields = fields;
	else schemas.push({ datasetRid: rid, branchId: "master", fields });

	const res = byRid(rid);
	if (res) res.updatedAt = ts;
	scheduleFlush();

	return {
		rowCount: uniqueRows.length,
		appended: uniqueRows.length - existing.length,
		schema: fields,
	};
};

const svc: Service = {
	name: "fossantir-data",
	prefix,
	handle: async ({ req, path, method, body }) => {
		const rest = path.slice(prefix.length);
		const limited = checkRateLimit(
			"data",
			req,
			"rate limit exceeded on /fossantir/api/data",
		);
		if (limited) return limited;

		if (rest === "/datasets" && method === "GET") {
			const readable = await readabilityFor();
			const datasets = resources
				.filter((r) => r.type === "dataset" && readable(r.rid))
				.map((r) => summary(r.rid))
				.filter(Boolean);
			return json({ datasets });
		}

		if (rest === "/datasets" && method === "POST") {
			const input = (await body()) as { name?: unknown; folderRid?: unknown };
			const name = typeof input?.name === "string" ? input.name.trim() : "";
			if (!name) return json({ error: "name is required" }, { status: 400 });

			const parentRid =
				typeof input.folderRid === "string" && input.folderRid
					? input.folderRid
					: defaultParent;
			const parent = byRid(parentRid);
			if (
				parent?.type !== "compass-folder" &&
				parent?.type !== "compass-project"
			)
				return json(
					{ error: "folderRid is not a folder or project" },
					{ status: 400 },
				);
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
			await assertAccess(parentRid, WRITE);

			const rid = createDataset(name, parentRid);
			return json(summary(rid), { status: 201 });
		}

		const rowsMatch = rest.match(/^\/datasets\/([^/]+)\/rows$/);
		if (rowsMatch && method === "POST") {
			const rid = decodeURIComponent(rowsMatch[1]);
			if (!isDataset(rid))
				return json({ error: "not a dataset" }, { status: 404 });
			await assertAccess(rid, WRITE);

			const text = await req.text();
			if (!text.trim()) return json({ error: "empty body" }, { status: 400 });
			if (Buffer.byteLength(text) > maxBytes)
				return json({ error: "body exceeds 20MB" }, { status: 413 });

			const contentType = req.headers.get("content-type") ?? "";
			const looksJson =
				contentType.includes("json") || /^[[{]/.test(text.trim());

			let header: string[];
			let rows: string[][];
			try {
				if (looksJson) ({ header, rows } = rowsFromJson(JSON.parse(text)));
				else ({ header, rows } = rowsFromCsv(text));
			} catch (e) {
				return json({ error: (e as Error).message }, { status: 400 });
			}
			if (!header.length)
				return json({ error: "no columns found" }, { status: 400 });
			if (new Set(header).size !== header.length)
				return json({ error: "duplicate column names" }, { status: 400 });

			const result = appendRows(rid, header, rows);
			return json({ rid, ...result });
		}

		const oneMatch = rest.match(/^\/datasets\/([^/]+)$/);
		if (oneMatch && method === "GET") {
			const rid = decodeURIComponent(oneMatch[1]);
			if (isDataset(rid)) await assertAccess(rid);
			const s = summary(rid);
			return s
				? json(s)
				: json({ error: "not a fossantir dataset" }, { status: 404 });
		}

		return undefined;
	},
};

export default svc;
