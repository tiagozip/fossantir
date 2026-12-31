import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { kvGet, kvSet, migrate, pg } from "../db";
import { demoSeed } from "../db/seed";
import { demoData } from "./demo-data";
import { currentUser, fallbackUser } from "./current-user";
import { unionInputsOf } from "./dataset-view-store";

export type Rid = string;

export type Principal = {
	id: string;
	username: string;
	displayName: string;
	email: string;
	type: "user" | "group";
};

export type Resource = {
	rid: Rid;
	name: string;
	type:
		| "compass-folder"
		| "compass-project"
		| "dataset"
		| "code-repository"
		| "notepad"
		| "notepad-template"
		| "opus-map"
		| "opus-map-template"
		| "opus-map-layer"
		| "fforms-form"
		| "fforms-attachment"
		| "logic"
		| "evaluation-suite"
		| "insight-workbook"
		| "vertex-graph"
		| "vertex-graph-template"
		| "vertex-search-around"
		| "vertex-search-around-v2"
		| "quiver-analysis"
		| "versioned-object-set"
		| "exploration-layout"
		| "comparison-view"
		| "connection"
		| "eddie-pipeline"
		| "sql-worksheet"
		| "slate-document"
		| "container"
		| "jupyter-notebook"
		| "carbon-workspace"
		| "autopilot"
		| "machinery-process"
		| "aip-analyst-analysis"
		| "aip-skill"
		| "aip-agent"
		| "artifacts-repository"
		| "deployed-app"
		| "media-set"
		| "map-template"
		| "vector-workbook"
		| "solution-design-diagram"
		| "template"
		| "web-link"
		| "model"
		| "model-studio"
		| "monitor"
		| "workflow"
		| "aip-assist-walkthrough"
		| "flow-capture"
		| "widget-set"
		| "blacksmith-document"
		| "blobster-file"
		| "cipher-channel"
		| "cipher-license"
		| "foundry-form"
		| "third-party-application"
		| "ontology-mcp"
		| "modeling-objective"
		| "restricted-view"
		| "time-series-sync"
		| "semantic-search-index"
		| "gaia-map"
		| "otgraph-otgraph"
		| "dossier"
		| "workbench-board"
		| "document"
		| "sheet"
		| "deck"
		| "war-room"
		| "logx-board"
		| "maverick-review"
		| "fmv-clip";
	parent: Rid | null;
	createdBy: string;
	createdAt: string;
	updatedAt: string;
	description?: string;
	longDescription?: string;
	isAutosave?: boolean;
	isHidden?: boolean;
	urlVariables?: Record<string, string>;
	markings?: string[];
	organization?: string;
};

export type Branch = {
	id: string;
	rid: Rid;
	datasetRid: Rid;
	parentBranchId: string | null;
	createdAt: string;
};
export type TxnStatus = "OPEN" | "COMMITTED" | "ABORTED";
export type Transaction = {
	rid: Rid;
	datasetRid: Rid;
	branchId: string;
	status: TxnStatus;
	type: "APPEND" | "SNAPSHOT" | "UPDATE" | "DELETE";
	startedAt: string;
	closedAt: string | null;
};
export type DataFile = {
	path: string;
	datasetRid: Rid;
	transactionRid: Rid;
	sizeBytes: number;
	content: string;
	bytes?: Uint8Array;
	location?: string;
};
export type Field = {
	name: string;
	type: string;
	nullable: boolean;
	valueTypeRid?: string | null;
};
export type Schema = { datasetRid: Rid; branchId: string; fields: Field[] };
export type ConnectionType =
	| "clickhouse"
	| "postgres"
	| "duckdb"
	| "sqlite"
	| "files";
export type Connection = {
	rid: Rid;
	name: string;
	type: ConnectionType;
	config: Record<string, unknown>;
	secretRef: string | null;
};
export type DatasetSource = {
	datasetRid: Rid;
	connectionRid: Rid;
	tableRef: string | null;
	query: string | null;
};
export type ObjectDatasource = {
	rid: string;
	datasetRid: Rid;
	branchId: string;
	propertyMapping: Record<string, string>;
};
export type ObjectTypeDef = {
	id: string;
	rid: Rid;
	datasetRid: Rid;
	primaryKey: string;
	titleProperty: string | null;
	displayName: string | null;
	pluralDisplayName: string | null;
	properties: Field[];
	datasources?: ObjectDatasource[];
};
export type LinkTypeDef = {
	id: string;
	rid: Rid;
	fromObjectType: string;
	fromKey: string;
	toObjectType: string;
	toKey: string;
	cardinality: string;
	metadata: Record<string, string>;
};

const now = () => new Date().toISOString();

export const me: Principal = {
	get id() {
		return currentUser().id;
	},
	get username() {
		return currentUser().username;
	},
	get displayName() {
		return currentUser().displayName;
	},
	get email() {
		return currentUser().email;
	},
	type: "user",
};

export const org = {
	rid: "ri.multipass..organization.0000",
	name: "fossantir",
};

export const principals: Principal[] = [
	{ ...fallbackUser, type: "user" },
	{
		id: "cddb1cdc-0eff-4dda-a2ff-80c7b405ac00",
		username: "everyone",
		displayName: "Everyone",
		email: "",
		type: "group",
	},
];

export const dataDir =
	process.env.FOSSANTIR_DATA_DIR ?? join(import.meta.dir, "..", "data");

export const resources: Resource[] = [];
export const branches: Branch[] = [];
export const transactions: Transaction[] = [];
export const files: DataFile[] = [];
export const schemas: Schema[] = [];
export const connections: Connection[] = [];
export const datasetSources: DatasetSource[] = [];
export const objectTypeDefs: ObjectTypeDef[] = [];
export const linkTypeDefs: LinkTypeDef[] = [];

export type Webhook = {
	rid: string;
	name: string;
	url: string;
	parentFolderRid?: string;
	createdBy: string;
	createdAt: string;
	updatedAt: string;
};
export const webhooks: Webhook[] = [];

const iso = (value: unknown) =>
	value instanceof Date ? value.toISOString() : (value as string | null);

const pathPart = (part: string) =>
	encodeURIComponent(part).replace(/^\.+$/, (dots) =>
		"%2E".repeat(dots.length),
	);

const segmentOf = (segment: string) => {
	const encoded = pathPart(segment);
	if (encoded.length <= 200) return encoded;
	return `%h-${new Bun.CryptoHasher("sha256").update(segment).digest("hex")}`;
};

const safePath = (path: string) => {
	const parts = path.split("/").filter(Boolean);
	if (!parts.length) return "%";
	const leaf = parts.pop() as string;
	return [...parts.map((part) => `${segmentOf(part)}%d`), segmentOf(leaf)].join("/");
};

const utf8 = new TextDecoder("utf-8", { fatal: true });

export const fileBody = (data: Uint8Array) => {
	try {
		return { content: utf8.decode(data), bytes: undefined };
	} catch {
		return { content: "", bytes: new Uint8Array(data) };
	}
};

export const fileData = (file: DataFile) => file.bytes ?? file.content ?? "";

export const fileLocation = (file: DataFile) => {
	const branch =
		transactions.find((txn) => txn.rid === file.transactionRid)?.branchId ??
		"master";
	return `datasets/${pathPart(file.datasetRid)}/${pathPart(branch)}/${pathPart(file.transactionRid)}/${safePath(file.path)}`;
};

type Table<T> = {
	name: string;
	rows: T[];
	key: string[];
	jsonb?: string[];
	toRow: (item: T) => Record<string, unknown>;
	fromRow: (row: Record<string, any>) => T;
};

const resourceColumns = new Set([
	"rid",
	"name",
	"type",
	"parent",
	"createdBy",
	"createdAt",
	"updatedAt",
	"description",
]);

const tables = [
	{
		name: "resources",
		rows: resources,
		key: ["rid"],
		jsonb: ["metadata"],
		toRow: (item: Resource) => ({
			rid: item.rid,
			name: item.name,
			type: item.type,
			parent: item.parent,
			created_by: item.createdBy,
			created_at: item.createdAt,
			updated_at: item.updatedAt,
			description: item.description ?? null,
			metadata: Object.fromEntries(
				Object.entries(item).filter(([key]) => !resourceColumns.has(key)),
			),
		}),
		fromRow: (row) => ({
			...row.metadata,
			rid:
				row.rid === "ri.compass.main.folder.root"
					? "ri.compass.main.folder.0"
					: row.rid,
			name: row.name,
			type: row.type,
			parent:
				row.parent === "ri.compass.main.folder.root"
					? "ri.compass.main.folder.0"
					: row.parent,
			createdBy: row.created_by,
			createdAt: iso(row.created_at),
			updatedAt: iso(row.updated_at),
			...(row.description === null ? {} : { description: row.description }),
		}),
	} satisfies Table<Resource>,
	{
		name: "branches",
		rows: branches,
		key: ["rid"],
		toRow: (item: Branch) => ({
			rid: item.rid,
			id: item.id,
			dataset_rid: item.datasetRid,
			parent_branch_id: item.parentBranchId,
			created_at: item.createdAt,
		}),
		fromRow: (row) => ({
			id: row.id,
			rid: row.rid,
			datasetRid: row.dataset_rid,
			parentBranchId: row.parent_branch_id,
			createdAt: iso(row.created_at) as string,
		}),
	} satisfies Table<Branch>,
	{
		name: "transactions",
		rows: transactions,
		key: ["rid"],
		toRow: (item: Transaction) => ({
			rid: item.rid,
			dataset_rid: item.datasetRid,
			branch_id: item.branchId,
			status: item.status,
			type: item.type,
			started_at: item.startedAt,
			closed_at: item.closedAt,
		}),
		fromRow: (row) => ({
			rid: row.rid,
			datasetRid: row.dataset_rid,
			branchId: row.branch_id,
			status: row.status,
			type: row.type,
			startedAt: iso(row.started_at) as string,
			closedAt: iso(row.closed_at),
		}),
	} satisfies Table<Transaction>,
	{
		name: "dataset_schemas",
		rows: schemas,
		key: ["dataset_rid", "branch_id"],
		jsonb: ["fields"],
		toRow: (item: Schema) => ({
			dataset_rid: item.datasetRid,
			branch_id: item.branchId,
			fields: item.fields,
		}),
		fromRow: (row) => ({
			datasetRid: row.dataset_rid,
			branchId: row.branch_id,
			fields: row.fields,
		}),
	} satisfies Table<Schema>,
	{
		name: "files",
		rows: files,
		key: ["dataset_rid", "transaction_rid", "path"],
		toRow: (item: DataFile) => ({
			dataset_rid: item.datasetRid,
			transaction_rid: item.transactionRid,
			path: item.path,
			size_bytes: item.sizeBytes,
			location: item.location ?? fileLocation(item),
			content: item.bytes ? "" : (item.content ?? ""),
			data: item.bytes ?? null,
			content_hash: String(Bun.hash(fileData(item))),
		}),
		fromRow: (row) => ({
			path: row.path,
			datasetRid: row.dataset_rid,
			transactionRid: row.transaction_rid,
			sizeBytes: Number(row.size_bytes),
			location: row.location,
			...(() => {
				const target = join(dataDir, row.location);
				const materialize = (data: string | Uint8Array) => {
					if (existsSync(target)) return;
					mkdirSync(dirname(target), { recursive: true });
					writeFileSync(target, data);
				};
				if (row.data) {
					const bytes = new Uint8Array(row.data);
					materialize(bytes);
					return { content: "", bytes };
				}
				if (typeof row.content === "string" && row.content.length > 0) {
					materialize(row.content);
					return { content: row.content };
				}
				try {
					const body = fileBody(readFileSync(target));
					return body.bytes ? body : { content: body.content };
				} catch {
					console.warn(
						`[store] missing dataset file ${row.location} under ${dataDir}`,
					);
					return { content: "" };
				}
			})(),
		}),
	} satisfies Table<DataFile>,
	{
		name: "connections",
		rows: connections,
		key: ["rid"],
		jsonb: ["config"],
		toRow: (item: Connection) => ({
			rid: item.rid,
			name: item.name,
			type: item.type,
			config: item.config,
			secret_ref: item.secretRef,
		}),
		fromRow: (row) => ({
			rid: row.rid,
			name: row.name,
			type: row.type,
			config: row.config,
			secretRef: row.secret_ref,
		}),
	} satisfies Table<Connection>,
	{
		name: "dataset_sources",
		rows: datasetSources,
		key: ["dataset_rid"],
		toRow: (item: DatasetSource) => ({
			dataset_rid: item.datasetRid,
			connection_rid: item.connectionRid,
			table_ref: item.tableRef,
			query: item.query,
		}),
		fromRow: (row) => ({
			datasetRid: row.dataset_rid,
			connectionRid: row.connection_rid,
			tableRef: row.table_ref,
			query: row.query,
		}),
	} satisfies Table<DatasetSource>,
	{
		name: "object_types",
		rows: objectTypeDefs,
		key: ["id"],
		jsonb: ["properties", "datasources"],
		toRow: (item: ObjectTypeDef) => ({
			id: item.id,
			rid: item.rid,
			dataset_rid: item.datasetRid,
			primary_key: item.primaryKey,
			title_property: item.titleProperty,
			display_name: item.displayName,
			plural_display_name: item.pluralDisplayName,
			properties: item.properties,
			datasources: item.datasources ?? [],
		}),
		fromRow: (row) => ({
			id: row.id,
			rid: row.rid,
			datasetRid: row.dataset_rid,
			primaryKey: row.primary_key,
			titleProperty: row.title_property,
			displayName: row.display_name,
			pluralDisplayName: row.plural_display_name,
			properties: row.properties,
			datasources: row.datasources ?? [],
		}),
	} satisfies Table<ObjectTypeDef>,
	{
		name: "link_types",
		rows: linkTypeDefs,
		key: ["id"],
		jsonb: ["metadata"],
		toRow: (item: LinkTypeDef) => ({
			id: item.id,
			rid: item.rid,
			from_object_type: item.fromObjectType,
			from_key: item.fromKey,
			to_object_type: item.toObjectType,
			to_key: item.toKey,
			cardinality: item.cardinality,
			metadata: item.metadata,
		}),
		fromRow: (row) => ({
			id: row.id,
			rid: row.rid,
			fromObjectType: row.from_object_type,
			fromKey: row.from_key,
			toObjectType: row.to_object_type,
			toKey: row.to_key,
			cardinality: row.cardinality,
			metadata: row.metadata,
		}),
	} satisfies Table<LinkTypeDef>,
	{
		name: "webhooks",
		rows: webhooks,
		key: ["rid"],
		toRow: (item: Webhook) => ({
			rid: item.rid,
			name: item.name,
			url: item.url,
			parent_folder_rid: item.parentFolderRid,
			created_by: item.createdBy,
			created_at: item.createdAt,
			updated_at: item.updatedAt,
		}),
		fromRow: (row) => ({
			rid: row.rid,
			name: row.name,
			url: row.url,
			parentFolderRid: row.parent_folder_rid ?? undefined,
			createdBy: row.created_by,
			createdAt: iso(row.created_at) as string,
			updatedAt: iso(row.updated_at) as string,
		}),
	} satisfies Table<Webhook>,
] as Table<any>[];

const persisted = new Map<string, Map<string, string>>(
	tables.map((table) => [table.name, new Map()]),
);

const keyOf = (table: Table<any>, row: Record<string, unknown>) =>
	JSON.stringify(table.key.map((column) => row[column]));

const snapshotOf = (table: Table<any>, row: Record<string, unknown>) =>
	table.name === "files"
		? JSON.stringify({ ...row, content: undefined, data: undefined })
		: JSON.stringify(row);

type Writer = { unsafe: (text: string, values: unknown[]) => Promise<unknown> };

const writeTable = async (
	table: Table<any>,
	sql: Writer,
	applied: Array<() => void>,
) => {
	const seen = persisted.get(table.name) as Map<string, string>;
	const current = new Map<
		string,
		{ row: Record<string, unknown>; item: any }
	>();
	for (const item of table.rows) {
		const row = table.toRow(item);
		current.set(keyOf(table, row), { row, item });
	}
	for (const [key, { row, item }] of current) {
		const snapshot = snapshotOf(table, row);
		if (seen.get(key) === snapshot) continue;
		if (table.name === "files") {
			item.location = row.location;
			const target = join(dataDir, row.location as string);
			mkdirSync(dirname(target), { recursive: true });
			writeFileSync(target, fileData(item));
		}
		const names = Object.keys(row).filter((name) => name !== "content_hash");
		const values = names.map((name) => row[name]);
		const placeholders = names.map(
			(name, index) =>
				`$${index + 1}${table.jsonb?.includes(name) ? "::jsonb" : ""}`,
		);
		const updates = names
			.filter((name) => !table.key.includes(name))
			.map((name) => `"${name}" = excluded."${name}"`);
		await sql.unsafe(
			`insert into "${table.name}" (${names.map((name) => `"${name}"`).join(", ")}) values (${placeholders.join(", ")}) on conflict (${table.key.map((name) => `"${name}"`).join(", ")}) do ${updates.length ? `update set ${updates.join(", ")}` : "nothing"}`,
			values,
		);
		applied.push(() => seen.set(key, snapshot));
	}
	for (const key of [...seen.keys()]) {
		if (current.has(key)) continue;
		const parts = JSON.parse(key) as unknown[];
		await sql.unsafe(
			`delete from "${table.name}" where ${table.key.map((name, index) => `"${name}" = $${index + 1}`).join(" and ")}`,
			parts,
		);
		applied.push(() => seen.delete(key));
	}
};

export const writeAllTables = async () => {
	const applied: Array<() => void> = [];
	await pg.begin(async (tx) => {
		applied.length = 0;
		for (const table of tables) await writeTable(table, tx, applied);
	});
	for (const apply of applied) apply();
};

let flushFailures = 0;
let lastFlushOk = true;
export const flushState = () => ({ failures: flushFailures, ok: lastFlushOk });

let chain: Promise<void> = Promise.resolve();
let timer: ReturnType<typeof setTimeout> | undefined;

export const flush = () => {
	clearTimeout(timer);
	timer = undefined;
	chain = chain
		.then(async () => {
			await writeAllTables();
			lastFlushOk = true;
		})
		.catch((error) => {
			flushFailures++;
			lastFlushOk = false;
			console.error("[store] sync failed", error);
		});
	return chain;
};

export const scheduleFlush = () => {
	if (timer) return;
	timer = setTimeout(flush, 50);
};

export type CommitInfo = { branch?: string; transactionType?: string };
type CommitListener = (datasetRid: Rid, info?: CommitInfo) => void;
const commitListeners = new Set<CommitListener>();
const pendingCommits = new Set<Rid>();
export const onTransactionCommit = (listener: CommitListener) => {
	commitListeners.add(listener);
	if (!pendingCommits.size) return;
	const replay = [...pendingCommits];
	pendingCommits.clear();
	for (const datasetRid of replay) {
		try {
			listener(datasetRid);
		} catch {}
	}
};
export const notifyTransactionCommit = (datasetRid: Rid, info?: CommitInfo) => {
	if (!commitListeners.size) {
		pendingCommits.add(datasetRid);
		return;
	}
	for (const listener of commitListeners) {
		try {
			listener(datasetRid, info);
		} catch {}
	}
};

await migrate();
for (const table of tables) {
	const rows = await pg.unsafe(`select * from "${table.name}" order by seq`);
	const seen = persisted.get(table.name) as Map<string, string>;
	for (const row of rows) {
		const item = table.fromRow(row);
		table.rows.push(item);
		const normalized = table.toRow(item);
		seen.set(keyOf(table, normalized), snapshotOf(table, normalized));
	}
}
if (!(await kvGet("fossantir", "seeded")) && !demoData()) {
	for (const resource of demoSeed().resources.slice(0, 2))
		if (!resources.some((item) => item.rid === resource.rid))
			resources.push(resource);
	await flush();
	await kvSet("fossantir", "seeded", { at: now(), demo: false });
}
if (!(await kvGet("fossantir", "seeded"))) {
	const seed = demoSeed();
	for (const resource of seed.resources)
		if (!resources.some((item) => item.rid === resource.rid))
			resources.push(resource);
	branches.push(
		...seed.branches.filter((b) => !branches.some((x) => x.rid === b.rid)),
	);
	transactions.push(
		...seed.transactions.filter(
			(t) => !transactions.some((x) => x.rid === t.rid),
		),
	);
	files.push(
		...seed.files.filter(
			(f) =>
				!files.some(
					(x) =>
						x.datasetRid === f.datasetRid &&
						x.transactionRid === f.transactionRid &&
						x.path === f.path,
				),
		),
	);
	schemas.push(
		...seed.schemas.filter(
			(s) =>
				!schemas.some(
					(x) => x.datasetRid === s.datasetRid && x.branchId === s.branchId,
				),
		),
	);
	for (const datasetRid of new Set(
		seed.resources
			.filter((item) => item.type === "dataset")
			.map((item) => item.rid),
	))
		notifyTransactionCommit(datasetRid);
	linkTypeDefs.push(
		...seed.linkTypes.filter((l) => !linkTypeDefs.some((x) => x.id === l.id)),
	);
	const eventsLink = linkTypeDefs.find((l) => l.id === "customer-events");
	if (eventsLink)
		eventsLink.metadata.oneTypeClasses = JSON.stringify([
			{ kind: "hierarchy", name: "parent" },
		]);
	const timeseries = (name: string) => [{ kind: "timeseries", name }];
	await kvSet("fossantir", "ontology-changes", {
		version: 1,
		objectTypes: {
			events: {
				properties: {
					event_id: { typeClasses: timeseries("timeseries_id") },
					customer_id: {
						typeClasses: timeseries("timeseries_root_object_id"),
					},
					event_type: { typeClasses: timeseries("timeseries_measure") },
				},
			},
		},
		actionTypes: {},
		sharedPropertyTypes: {},
		interfaceTypes: {},
		typeGroups: {},
		diffs: {},
	});
	await flush();
	await kvSet("fossantir", "seeded", { at: now() });
}
setInterval(flush, 1000).unref();

export const restoreMissingFiles = (extra: DataFile[] = []) => {
	const seeded = demoData() ? [...demoSeed().files, ...extra] : [];
	const unrecoverable: string[] = [];
	let restored = 0;
	for (const item of files) {
		const location = item.location ?? fileLocation(item);
		const target = join(dataDir, location);
		if (existsSync(target) && (item.content || item.bytes)) continue;
		const source = item.content || item.bytes
			? item
			: seeded.find(
					(seed) =>
						seed.datasetRid === item.datasetRid &&
						seed.transactionRid === item.transactionRid &&
						seed.path === item.path,
				);
		if (!source) {
			unrecoverable.push(location);
			continue;
		}
		mkdirSync(dirname(target), { recursive: true });
		writeFileSync(target, fileData(source));
		item.content = source.content;
		item.bytes = source.bytes;
		restored++;
	}
	if (restored)
		console.warn(
			`[store] restored ${restored} missing dataset files from seed`,
		);
	if (unrecoverable.length)
		console.warn(
			`[store] ${unrecoverable.length} dataset files are missing and not recoverable:\n${unrecoverable.join("\n")}`,
		);
	return { restored, unrecoverable };
};

const normalizeRootRid = (rid: Rid) =>
	rid === "ri.compass.main.folder.root" ? "ri.compass.main.folder.0" : rid;

export const byRid = (rid: Rid) => {
	const canonical = normalizeRootRid(rid);
	return resources.find((x) => x.rid === canonical || x.rid === rid);
};
export const childrenOf = (rid: Rid) => {
	const canonical = normalizeRootRid(rid);
	return resources.filter((x) => x.parent === canonical || x.parent === rid);
};
export const titleFieldOf = (
	fields: Field[],
	primaryKey: string,
	registered?: string | null,
) =>
	registered ??
	fields.find((f) => f.name !== primaryKey && f.type === "STRING")?.name ??
	primaryKey;
export const isDataset = (rid: Rid) => byRid(rid)?.type === "dataset";
export const branchesOf = (datasetRid: Rid) =>
	branches.filter((b) => b.datasetRid === datasetRid);
export const txnsOf = (datasetRid: Rid) =>
	transactions.filter((t) => t.datasetRid === datasetRid);
export const schemaOf = (datasetRid: Rid, branchId = "master"): Schema | undefined => {
	const inputs = unionInputsOf(datasetRid, branchId);
	if (!inputs) return schemas.find((s) => s.datasetRid === datasetRid && s.branchId === branchId);
	const fields = new Map<string, Field>();
	for (const input of inputs)
		for (const field of schemaOf(input.datasetRid, input.branch ?? "master")?.fields ?? []) fields.set(field.name, field);
	return { datasetRid, branchId, fields: [...fields.values()] };
};
export const filesOf = (datasetRid: Rid) =>
	files.filter((f) => f.datasetRid === datasetRid);
export const sourceOf = (datasetRid: Rid) =>
	datasetSources.find((s) => s.datasetRid === datasetRid);
export { now };
