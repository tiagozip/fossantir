import {
	existsSync,
	mkdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { duckdb } from "../query/connections";
import { execute } from "../query/executor";
import { limit, scan } from "../query/plan";
import { quoteIdent, quoteString } from "../query/sql";
import { dataDir, txnsOf } from "./store";
import { type AvroField, type AvroRecord, avroFile } from "./iceberg-avro";

export const MAX_ROWS = 1_000_000;

type IcebergField = {
	id: number;
	name: string;
	required: boolean;
	type: string;
};

export type IcebergSchema = {
	type: "struct";
	"schema-id": number;
	fields: IcebergField[];
};

export type DataFileInfo = {
	path: string;
	sizeBytes: number;
	recordCount: number;
	sequenceNumber: number;
};

export type Snapshot = {
	"snapshot-id": number;
	"parent-snapshot-id"?: number;
	"sequence-number": number;
	"timestamp-ms": number;
	summary: Record<string, string>;
	"manifest-list": string;
	"schema-id": number;
};

export type Metadata = {
	"format-version": 2;
	"table-uuid": string;
	location: string;
	"last-sequence-number": number;
	"last-updated-ms": number;
	"last-column-id": number;
	"current-schema-id": number;
	schemas: IcebergSchema[];
	"default-spec-id": number;
	"partition-specs": { "spec-id": number; fields: never[] }[];
	"last-partition-id": number;
	"default-sort-order-id": number;
	"sort-orders": { "order-id": number; fields: never[] }[];
	properties: Record<string, string>;
	"current-snapshot-id": number;
	refs?: Record<string, { type: "branch"; "snapshot-id": number }>;
	snapshots: Snapshot[];
	"snapshot-log": { "timestamp-ms": number; "snapshot-id": number }[];
	"metadata-log": { "timestamp-ms": number; "metadata-file": string }[];
};

const types: Record<string, { iceberg: string; duck: string }> = {
	STRING: { iceberg: "string", duck: "VARCHAR" },
	INTEGER: { iceberg: "int", duck: "INTEGER" },
	SHORT: { iceberg: "int", duck: "INTEGER" },
	BYTE: { iceberg: "int", duck: "INTEGER" },
	LONG: { iceberg: "long", duck: "BIGINT" },
	FLOAT: { iceberg: "float", duck: "FLOAT" },
	DOUBLE: { iceberg: "double", duck: "DOUBLE" },
	DECIMAL: { iceberg: "double", duck: "DOUBLE" },
	BOOLEAN: { iceberg: "boolean", duck: "BOOLEAN" },
	DATE: { iceberg: "date", duck: "DATE" },
	TIMESTAMP: { iceberg: "timestamptz", duck: "TIMESTAMPTZ" },
};

const duckToFoundry: Record<string, string> = {
	BIGINT: "LONG",
	HUGEINT: "LONG",
	INTEGER: "INTEGER",
	SMALLINT: "INTEGER",
	TINYINT: "INTEGER",
	DOUBLE: "DOUBLE",
	FLOAT: "FLOAT",
	BOOLEAN: "BOOLEAN",
	DATE: "DATE",
	TIMESTAMP: "TIMESTAMP",
	"TIMESTAMP WITH TIME ZONE": "TIMESTAMP",
};

const mapping = (type: string) => types[type?.toUpperCase()] ?? types.STRING;

const randomId = () => Math.floor(Math.random() * 2 ** 52) + 1;

export const tableDir = (uuid: string) => join(dataDir, "iceberg", uuid);

const metadataPath = (uuid: string, version: number) =>
	join(tableDir(uuid), "metadata", `v${version}.metadata.json`);

export const readMetadata = (uuid: string, version: number): Metadata =>
	JSON.parse(readFileSync(metadataPath(uuid, version), "utf8"));

const duckToIceberg = (duckType: string, getId: () => number): unknown => {
	if (duckType.endsWith("[]")) {
		return { type: "list", "element-id": getId(), element: duckToIceberg(duckType.slice(0, -2), getId), "element-required": false };
	}
	if (duckType.startsWith("STRUCT(")) {
		const inner = duckType.slice(7, -1);
		let depth = 0;
		let last = 0;
		const fields = [];
		for (let i = 0; i < inner.length; i++) {
			if (inner[i] === "(" || inner[i] === "[") depth++;
			if (inner[i] === ")" || inner[i] === "]") depth--;
			if (inner[i] === "," && depth === 0) {
				fields.push(inner.slice(last, i).trim());
				last = i + 1;
			}
		}
		fields.push(inner.slice(last).trim());
		return {
			type: "struct",
			fields: fields.map((f) => {
				const space = f.indexOf(" ");
				return {
					id: getId(),
					name: f.slice(0, space),
					required: false,
					type: duckToIceberg(f.slice(space + 1), getId),
				};
			}),
		};
	}
	if (duckType.startsWith("MAP(")) {
		const inner = duckType.slice(4, -1);
		let depth = 0;
		let comma = -1;
		for (let i = 0; i < inner.length; i++) {
			if (inner[i] === "(" || inner[i] === "[") depth++;
			if (inner[i] === ")" || inner[i] === "]") depth--;
			if (inner[i] === "," && depth === 0) {
				comma = i;
				break;
			}
		}
		return {
			type: "map",
			"key-id": getId(),
			key: duckToIceberg(inner.slice(0, comma).trim(), getId),
			"value-id": getId(),
			value: duckToIceberg(inner.slice(comma + 1).trim(), getId),
			"value-required": false,
		};
	}
	const duckRoot = duckType.split("(")[0];
	const foundryType = duckToFoundry[duckRoot.toUpperCase()] ?? "STRING";
	return mapping(foundryType).iceberg;
};

const evolve = (
	columns: { name: string; type: string }[],
	previous: IcebergSchema | undefined,
	lastColumnId: number,
) => {
	const known = new Map(previous?.fields.map((f) => [f.name, f]));
	let last = lastColumnId;
	const next: IcebergField[] = columns.map((col) => {
		const existing = known.get(col.name);
		if (existing && typeof existing.type === "string" && existing.type === mapping(col.type).iceberg)
			return { ...existing, required: false };
		last += existing ? 0 : 1;
		const id = existing ? existing.id : last;
		const type = duckToIceberg(col.type, () => {
			last += 1;
			return last;
		});
		return { id, name: col.name, required: false, type };
	});
	const same =
		previous &&
		previous.fields.length === next.length &&
		previous.fields.every(
			(f, i) => f.id === next[i].id && f.name === next[i].name,
		);
	return { fields: next, lastColumnId: last, changed: !same };
};

const writeParquet = async (
	rows: unknown[][],
	columns: { name: string; type: string }[],
	fields: IcebergField[],
	target: string,
) => {
	mkdirSync(dirname(target), { recursive: true });
	const ident = (name: string) => quoteIdent("duckdb", name);
	const temp = `${target}.rows.json`;
	writeFileSync(
		temp,
		rows
			.map((row) =>
				JSON.stringify(
					Object.fromEntries(
						columns.map((c, i) => [
							c.name,
							row[i] === undefined ? null : row[i],
						]),
					),
				),
			)
			.join("\n"),
	);
	try {
		const spec = columns
			.map((c) => `${quoteString("duckdb", c.name)}: ${quoteString("duckdb", c.type)}`)
			.join(", ");
		const select = columns
			.map((c) => ident(c.name))
			.join(", ");
		const ids = fields
			.map((f) => `${quoteString("duckdb", f.name)}: ${f.id}`)
			.join(", ");
		await duckdb(
			`COPY (SELECT ${select} FROM read_json(${quoteString("duckdb", temp)}, format = 'newline_delimited', columns = {${spec}})) TO ${quoteString("duckdb", target)} (FORMAT PARQUET, FIELD_IDS {${ids}})`,
			[],
			[],
		);
	} finally {
		rmSync(temp, { force: true });
	}
};

const field = (
	name: string,
	id: number,
	type: AvroField["type"],
): AvroField => ({ name, type, "field-id": id });

const optional = (
	name: string,
	id: number,
	type: "int" | "long" | "string",
): AvroField => ({
	name,
	type: ["null", type],
	"field-id": id,
	default: null,
});

const manifestSchema: AvroRecord = {
	type: "record",
	name: "manifest_entry",
	fields: [
		field("status", 0, "int"),
		optional("snapshot_id", 1, "long"),
		optional("sequence_number", 3, "long"),
		optional("file_sequence_number", 4, "long"),
		field("data_file", 2, {
			type: "record",
			name: "r2",
			fields: [
				field("content", 134, "int"),
				field("file_path", 100, "string"),
				field("file_format", 101, "string"),
				field("partition", 102, {
					type: "record",
					name: "r102",
					fields: [],
				}),
				field("record_count", 103, "long"),
				field("file_size_in_bytes", 104, "long"),
			],
		}),
	],
};

const manifestListSchema: AvroRecord = {
	type: "record",
	name: "manifest_file",
	fields: [
		field("manifest_path", 500, "string"),
		field("manifest_length", 501, "long"),
		field("partition_spec_id", 502, "int"),
		field("content", 517, "int"),
		field("sequence_number", 515, "long"),
		field("min_sequence_number", 516, "long"),
		field("added_snapshot_id", 503, "long"),
		field("added_files_count", 504, "int"),
		field("existing_files_count", 505, "int"),
		field("deleted_files_count", 506, "int"),
		field("added_rows_count", 512, "long"),
		field("existing_rows_count", 513, "long"),
		field("deleted_rows_count", 514, "long"),
	],
};

const writeManifest = (
	path: string,
	schema: IcebergSchema,
	snapshotId: number,
	entries: { status: 1 | 2; file: DataFileInfo }[],
) => {
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(
		path,
		avroFile(
			manifestSchema,
			entries.map(({ status, file }) => ({
				status,
				snapshot_id: snapshotId,
				sequence_number: status === 1 ? null : file.sequenceNumber,
				file_sequence_number: status === 1 ? null : file.sequenceNumber,
				data_file: {
					content: 0,
					file_path: file.path,
					file_format: "PARQUET",
					partition: {},
					record_count: file.recordCount,
					file_size_in_bytes: file.sizeBytes,
				},
			})),
			{
				schema: JSON.stringify(schema),
				"partition-spec": "[]",
				"partition-spec-id": "0",
				"format-version": "2",
				content: "data",
			},
		),
	);
	return statSync(path).size;
};

export type TableState = {
	uuid: string;
	version: number;
	lastTxnRid?: string;
	manifests: Record<string, unknown>[];
	rowCount: number;
	totalDataFiles: number;
	truncated: boolean;
};

export const materialize = async (
	datasetRid: string,
	uuid: string,
	previous?: TableState,
): Promise<TableState> => {
	const txns = txnsOf(datasetRid).filter(t => t.status === "COMMITTED" && t.branchId === "master");
	const lastTxnIndex = previous?.lastTxnRid ? txns.findIndex(t => t.rid === previous.lastTxnRid) : -1;
	const newTxns = lastTxnIndex >= 0 ? txns.slice(lastTxnIndex + 1) : txns;
	const isAppend = previous && newTxns.length > 0 && newTxns.every(t => t.type === "APPEND");
	
	const result = await execute(limit(scan(datasetRid), MAX_ROWS + 1), {
		sinceTxnRid: isAppend ? previous.lastTxnRid : undefined
	});
	const truncated = result.rows.length > MAX_ROWS;
	const rows = truncated ? result.rows.slice(0, MAX_ROWS) : result.rows;
	const old = previous ? readMetadata(uuid, previous.version) : undefined;
	const sequence = (old?.["last-sequence-number"] ?? 0) + 1;
	const evolved = evolve(
		result.columns,
		old?.schemas.find((s) => s["schema-id"] === old["current-schema-id"]),
		old?.["last-column-id"] ?? 0,
	);
	const schemaId = old
		? evolved.changed
			? old.schemas.length
			: old["current-schema-id"]
		: 0;
	const schema: IcebergSchema = {
		type: "struct",
		"schema-id": schemaId,
		fields: evolved.fields,
	};
	const dir = tableDir(uuid);
	const snapshotId = randomId();
	const stamp = `${sequence}-${crypto.randomUUID()}`;
	let dataFile: DataFileInfo | null = null;
	if (rows.length) {
		const path = join(dir, "data", `${stamp}.parquet`);
		await writeParquet(rows, result.columns, schema.fields, path);
		dataFile = {
			path,
			sizeBytes: statSync(path).size,
			recordCount: rows.length,
			sequenceNumber: sequence,
		};
	}
	const manifests: Record<string, unknown>[] = isAppend ? [...(previous.manifests || [])] : [];
	if (dataFile) {
		const path = join(dir, "metadata", `${stamp}-m0.avro`);
		manifests.push({
			manifest_path: path,
			manifest_length: writeManifest(path, schema, snapshotId, [
				{ status: 1, file: dataFile },
			]),
			partition_spec_id: 0,
			content: 0,
			sequence_number: sequence,
			min_sequence_number: sequence,
			added_snapshot_id: snapshotId,
			added_files_count: 1,
			existing_files_count: 0,
			deleted_files_count: 0,
			added_rows_count: dataFile.recordCount,
			existing_rows_count: 0,
			deleted_rows_count: 0,
		});
	}
	const listPath = join(dir, "metadata", `snap-${snapshotId}-${stamp}.avro`);
	mkdirSync(dirname(listPath), { recursive: true });
	writeFileSync(
		listPath,
		avroFile(manifestListSchema, manifests, {
			"snapshot-id": String(snapshotId),
			...(old
				? { "parent-snapshot-id": String(old["current-snapshot-id"]) }
				: {}),
			"sequence-number": String(sequence),
			"format-version": "2",
		}),
	);
	const now = Date.now();
	
	const addedRecords = dataFile ? dataFile.recordCount : 0;
	const addedSize = dataFile ? dataFile.sizeBytes : 0;
	
	const totalRecords = isAppend ? (previous?.rowCount ?? 0) + addedRecords : addedRecords;
	const totalDataFiles = isAppend ? (previous?.totalDataFiles ?? 0) + (dataFile ? 1 : 0) : (dataFile ? 1 : 0);

	const snapshot: Snapshot = {
		"snapshot-id": snapshotId,
		...(old ? { "parent-snapshot-id": old["current-snapshot-id"] } : {}),
		"sequence-number": sequence,
		"timestamp-ms": now,
		summary: {
			operation: isAppend ? "append" : (old ? "overwrite" : "append"),
			...(dataFile
				? {
						"added-data-files": "1",
						"added-records": String(addedRecords),
						"added-files-size": String(addedSize),
					}
				: {}),
			...(!isAppend && previous?.totalDataFiles
				? {
						"deleted-data-files": String(previous.totalDataFiles),
						"deleted-records": String(previous.rowCount),
					}
				: {}),
			"total-data-files": String(totalDataFiles),
			"total-records": String(totalRecords),
			"total-delete-files": "0",
		},
		"manifest-list": listPath,
		"schema-id": schemaId,
	};
	const version = (previous?.version ?? 0) + 1;
	const metadata: Metadata = {
		"format-version": 2,
		"table-uuid": old?.["table-uuid"] ?? uuid,
		location: dir,
		"last-sequence-number": sequence,
		"last-updated-ms": now,
		"last-column-id": evolved.lastColumnId,
		"current-schema-id": schemaId,
		schemas: old
			? evolved.changed
				? [...old.schemas, schema]
				: old.schemas
			: [schema],
		"default-spec-id": 0,
		"partition-specs": [{ "spec-id": 0, fields: [] }],
		"last-partition-id": 999,
		"default-sort-order-id": 0,
		"sort-orders": [{ "order-id": 0, fields: [] }],
		properties: { "write.format.default": "parquet" },
		"current-snapshot-id": snapshotId,
		refs: { ...old?.refs, main: { type: "branch", "snapshot-id": snapshotId } },
		snapshots: [...(old?.snapshots ?? []), snapshot],
		"snapshot-log": [
			...(old?.["snapshot-log"] ?? []),
			{ "timestamp-ms": now, "snapshot-id": snapshotId },
		],
		"metadata-log": [
			...(old?.["metadata-log"] ?? []),
			...(previous
				? [
						{
							"timestamp-ms": old?.["last-updated-ms"] ?? now,
							"metadata-file": metadataPath(uuid, previous.version),
						},
					]
				: []),
		],
	};
	mkdirSync(join(dir, "metadata"), { recursive: true });
	writeMetadata(uuid, version, metadata);
	return { 
		uuid, 
		version, 
		manifests, 
		lastTxnRid: newTxns.length > 0 ? newTxns[newTxns.length - 1].rid : previous?.lastTxnRid,
		rowCount: totalRecords, 
		totalDataFiles,
		truncated 
	};
};

export const writeMetadata = (uuid: string, version: number, metadata: Metadata) => {
	writeFileSync(metadataPath(uuid, version), JSON.stringify(metadata, null, 2));
	writeFileSync(join(tableDir(uuid), "metadata", "version-hint.text"), String(version));
};

export const removeTable = (uuid: string) =>
	rmSync(tableDir(uuid), { recursive: true, force: true });

export const hasFiles = (uuid: string, version: number) =>
	existsSync(metadataPath(uuid, version));
