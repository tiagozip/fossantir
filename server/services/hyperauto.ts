import { demoData } from "../lib/demo-data";
import { kvGet, kvWriter } from "../db";
import { authorize, claimOf, READ } from "../lib/access";
import { currentUser } from "../lib/current-user";
import {
	branches,
	byRid,
	connections,
	files,
	linkTypeDefs,
	me,
	notifyTransactionCommit,
	now,
	objectTypeDefs,
	resources,
	scheduleFlush,
	schemaOf,
	schemas,
	transactions,
} from "../lib/store";
import { runOn } from "../query/connections";
import { DEFAULT_LIMIT, dialectOf, execute } from "../query/executor";
import { describeTable, filesPattern, filesReader, listTables } from "../query/introspect";
import { limit, scan } from "../query/plan";
import { quoteTable } from "../query/sql";
import { type Ctx, json, type Service } from "../router";
import { createPipelineWithSnapshot } from "./eddie";
import { enforceConnectionPathLimit } from "./fossantir-connections";
import { registerExtract } from "./magritte-coordinator";
import { buildHooks, runPipelineBuild } from "./pipeline-executor";

type Source = { type?: string; locator?: unknown; [key: string]: unknown };
type InputTable = { inputTable: unknown; included?: boolean; [key: string]: unknown };
type Configuration = {
	type: "v1";
	v1: {
		sources?: Source[];
		inputTables?: InputTable[];
		configurationOptions?: Record<string, unknown>;
		integrationLogicVersion?: unknown;
		[key: string]: unknown;
	};
};
type IngestRecord = {
	table: string;
	inputRid: string;
	outputRid: string;
	source: "live" | "sample";
	status: "SUCCEEDED" | "FAILED";
	rows: number;
	truncated?: boolean;
	error?: string;
	lastRunAt: string;
};
type Integration = {
	rid: string;
	name: string;
	parentFolderRid: string | null;
	pipelineRid: string;
	outputFolderRid: string;
	configuration: Configuration;
	ontology: { objectTypes: string[] };
	ingest?: Record<string, IngestRecord>;
	proposal: Proposal | null;
	datasetBase?: string;
	createdBy: string;
	createdAt: string;
	updatedAt: string;
	trashed?: boolean;
};
type Proposal = {
	rid: string;
	configuration: {
		id: string;
		configuration: Configuration;
	};
	createdBy: string;
	createdAt: string;
	updatedAt: string;
	state: string;
};

type State = { integrations: Record<string, Integration> };

const persisted = (await kvGet<State>("hyperauto", "integrations")) ?? {
	integrations: {},
};
const integrations = new Map<string, Integration>(
	Object.entries(persisted.integrations),
);
const save = kvWriter("hyperauto", "integrations", () => ({
	integrations: Object.fromEntries(integrations),
}));

const prefix = "/hyperauto/api";
const home = "ri.compass.main.folder.home";
const sampleSourceRid = "ri.magritte.main.source.sap-erp";

const sourceTables = [
	{ name: "KNA1", description: "Customer master" },
	{ name: "KNVV", description: "Customer sales data" },
	{ name: "VBAK", description: "Sales document header" },
	{ name: "VBAP", description: "Sales document item" },
	{ name: "MARA", description: "Material master" },
	{ name: "MAKT", description: "Material descriptions" },
	{ name: "EKKO", description: "Purchasing document header" },
	{ name: "EKPO", description: "Purchasing document item" },
	{ name: "BKPF", description: "Accounting document header" },
	{ name: "BSEG", description: "Accounting document segment" },
	{ name: "TCURR", description: "Exchange rates" },
	{ name: "DD02L", description: "SAP table metadata" },
];

const tableSchemas: Record<string, { name: string; type: string; nullable: boolean }[]> = {
	KNA1: [
		{ name: "KUNNR", type: "STRING", nullable: false },
		{ name: "NAME1", type: "STRING", nullable: true },
		{ name: "LAND1", type: "STRING", nullable: true },
	],
	KNVV: [
		{ name: "KUNNR", type: "STRING", nullable: false },
		{ name: "VKORG", type: "STRING", nullable: false },
		{ name: "VTWEG", type: "STRING", nullable: true },
	],
	VBAK: [
		{ name: "VBELN", type: "STRING", nullable: false },
		{ name: "KUNNR", type: "STRING", nullable: true },
		{ name: "NETWR", type: "DOUBLE", nullable: true },
	],
	VBAP: [
		{ name: "VBELN", type: "STRING", nullable: false },
		{ name: "POSNR", type: "STRING", nullable: false },
		{ name: "MATNR", type: "STRING", nullable: true },
		{ name: "KWMENG", type: "DOUBLE", nullable: true },
	],
	MARA: [
		{ name: "MATNR", type: "STRING", nullable: false },
		{ name: "MTART", type: "STRING", nullable: true },
		{ name: "MEINS", type: "STRING", nullable: true },
	],
};

const defaultFields = (table: string) =>
	tableSchemas[table] ?? [
		{ name: `${table}_ID`, type: "STRING", nullable: false },
		{ name: "DESCRIPTION", type: "STRING", nullable: true },
		{ name: "UPDATED_AT", type: "TIMESTAMP", nullable: true },
	];

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const tableNameOf = (value: unknown): string => {
	if (typeof value === "string") return value;
	if (!isRecord(value)) return "TABLE";
	if (typeof value.tableName === "string") return value.tableName;
	if (typeof value.sourceTableName === "string") return value.sourceTableName;
	if (typeof value.name === "string") return value.name;
	if (typeof value.table === "string") return value.table;
	if (typeof value.id === "string") return value.id;
	if (isRecord(value.extract)) return tableNameOf(value.extract);
	if (isRecord(value.sourceInputTable)) return tableNameOf(value.sourceInputTable);
	if (isRecord(value.staticInputTable)) return tableNameOf(value.staticInputTable);
	return "TABLE";
};

const sourceRidOf = (source: Source | undefined) => {
	const locator = source?.locator;
	if (typeof locator === "string") return locator;
	if (isRecord(locator)) {
		if (typeof locator.rid === "string") return locator.rid;
		if (typeof locator.sourceRid === "string") return locator.sourceRid;
		if (typeof locator.connectionRid === "string") return locator.connectionRid;
		for (const key of [
			"sapSourceLocator",
			"sapErpSourceLocator",
			"sapSltSourceLocator",
			"staticSapSourceLocator",
			"explorableLocator",
		]) {
			const nested = locator[key];
			if (isRecord(nested)) {
				const candidate =
					nested.sourceRid ?? nested.folderRid ?? nested.rid ?? nested.connectionRid;
				if (typeof candidate === "string") return candidate;
			}
		}
	}
	return `ri.magritte.main.source.${String(source?.type ?? "sap").toLowerCase()}`;
};

const defaultOptions = () => ({
	sourceConfiguration: {
		type: "sap",
		sap: {
			language: "ENGLISH",
			renameColumns: true,
			generateForeignKeys: true,
			cleanNewSyncColumnNamesForAvro: true,
		},
	},
	deduplicationConfig: {
		type: "columnComparing",
		columnComparing: {
			comparisonColumns: ["/PALANTIR/TIMESTAMP", "/PALANTIR/ROWNO"],
		},
	},
	renameOutputDatasets: true,
	enrichTables: true,
	unionTables: true,
	generatePrimaryKeys: { enabled: true },
	generateForeignKeys: {},
	dataCleaning: {
		castColumnTypes: {
			typeMap: { DECIMAL: { type: "double", double: {} } },
			columnOverrides: {},
		},
		cleanStringValues: {
			convertEmptyStringsToNull: {
				nullLikeStringsExtension: [
					"#n/a",
					"n/a",
					"null",
					"(null)",
					"none",
					"nil",
					"undefined",
					"",
				],
			},
		},
	},
	incremental: { type: "v1", v1: { enabled: false } },
	datafusion: false,
});

const defaultSource = (): Source => ({
	type: "SAP_ERP",
	locator: {
		type: "sapSourceLocator",
		sapSourceLocator: {
			sourceRid: "ri.magritte.main.source.sap-erp",
			context: { type: "direct", direct: {} },
		},
	},
});

const configurationOf = (value: unknown): Configuration => {
	const candidate = isRecord(value) ? (value as Configuration) : undefined;
	if (candidate?.type === "v1" && isRecord(candidate.v1)) {
		const sources =
			Array.isArray(candidate.v1.sources) && candidate.v1.sources.length
				? candidate.v1.sources
				: [defaultSource()];
		const inputTables = Array.isArray(candidate.v1.inputTables)
			? candidate.v1.inputTables
			: [];
		const configurationOptions = isRecord(candidate.v1.configurationOptions)
			? { ...defaultOptions(), ...candidate.v1.configurationOptions }
			: defaultOptions();
		return {
			type: "v1",
			v1: {
				...candidate.v1,
				sources,
				inputTables,
				configurationOptions,
			},
		};
	}
	return {
		type: "v1",
		v1: {
			sources: [defaultSource()],
			inputTables: [],
			configurationOptions: defaultOptions(),
		},
	};
};

const includedTables = (configuration: Configuration) =>
	(configuration.v1.inputTables ?? [])
		.filter((table) => table.included !== false)
		.map((table) => tableNameOf(table.inputTable));

const slug = (value: string) =>
	value
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "") || "integration";

const baseOf = (integration: Integration) => integration.datasetBase ?? slug(integration.name);

const csvCell = (value: unknown) => {
	const text = String(value ?? "");
	return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

const csvFor = (table: string, fields = defaultFields(table)) => {
	const rows = [
		fields.map((field) => sampleValue(table, field.name, 1)),
		fields.map((field) => sampleValue(table, field.name, 2)),
	];
	return `${[fields.map((field) => field.name), ...rows].map((row) => row.map(csvCell).join(",")).join("\n")}\n`;
};

const sampleValue = (table: string, field: string, index: number) => {
	if (/NETWR|KWMENG|AMOUNT|PRICE/.test(field)) return index * 100;
	if (/UPDATED_AT|DATE|TIME/.test(field)) return now();
	return `${table}-${field}-${index}`;
};

const ensureResource = (rid: string, name: string, type: (typeof resources)[number]["type"], parent: string | null) => {
	const existing = byRid(rid);
	if (existing) {
		existing.name = name;
		existing.parent = parent;
		existing.updatedAt = now();
		return existing;
	}
	const ts = now();
	const resource = { rid, name, type, parent, createdAt: ts, createdBy: me.id, updatedAt: ts };
	resources.push(resource);
	return resource;
};

if (demoData())
	ensureResource(
	"ri.magritte.main.source.sap-erp",
	"SAP ERP Source",
	"magritte-source",
	"ri.compass.main.folder.ontology-root",
);
if (demoData() && !connections.some((c) => c.rid === "ri.magritte.main.source.sap-erp")) {
	connections.push({
		rid: "ri.magritte.main.source.sap-erp",
		name: "SAP ERP Source",
		type: "files",
		config: {},
		secretRef: null,
	});
}

const ensureSapFolderFixture = () => {
	const folderRid = "ri.compass.main.folder.sap-erp-tables";
	ensureResource(
		folderRid,
		"SAP ERP Tables",
		"compass-folder",
		"ri.compass.main.folder.ontology-root",
	);
	const metadataFields = [
		{ name: "TABNAME", type: "STRING", nullable: false },
		{ name: "DDTEXT", type: "STRING", nullable: true },
	];
	for (const metaTable of ["DD02L", "DD02T", "DD03L", "DD04T", "DD05S", "DD08L"]) {
		const rid = `ri.foundry.main.dataset.sap-${metaTable.toLowerCase()}`;
		ensureDataset(
			rid,
			metaTable,
			folderRid,
			metadataFields,
			csvFor(metaTable, metadataFields),
		);
	}
	for (const table of ["KNA1", "VBAK", "MARA", "VBAP"]) {
		const fields = defaultFields(table);
		const rid = `ri.foundry.main.dataset.sap-${table.toLowerCase()}`;
		ensureDataset(rid, table, folderRid, fields, csvFor(table, fields));
	}
};

type FieldDef = { name: string; type: string; nullable: boolean };

const commitSnapshot = (rid: string, fields: FieldDef[], content: string) => {
	const transactionRid = `ri.foundry-catalog.main.transaction.${crypto.randomUUID()}`;
	transactions.push({
		rid: transactionRid,
		datasetRid: rid,
		branchId: "master",
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: now(),
		closedAt: now(),
	});
	files.push({
		path: "data.csv",
		datasetRid: rid,
		transactionRid,
		sizeBytes: Buffer.byteLength(content),
		content,
	});
	const schema = schemas.find((item) => item.datasetRid === rid && item.branchId === "master");
	if (schema) schema.fields = fields;
	else schemas.push({ datasetRid: rid, branchId: "master", fields });
	notifyTransactionCommit(rid);
	scheduleFlush();
};

const hasCommit = (rid: string) =>
	transactions.some((item) => item.datasetRid === rid && item.status === "COMMITTED");

const ensureDataset = (rid: string, name: string, parent: string, fields: FieldDef[], content: string) => {
	ensureResource(rid, name, "dataset", parent);
	if (!branches.some((branch) => branch.datasetRid === rid && branch.id === "master")) {
		branches.push({
			rid: `ri.foundry-catalog.main.branch.${crypto.randomUUID()}`,
			id: "master",
			datasetRid: rid,
			parentBranchId: null,
			createdAt: now(),
		});
	}
	if (!hasCommit(rid)) commitSnapshot(rid, fields, content);
};

const rowLimit = () =>
	Math.min(
		DEFAULT_LIMIT - 1,
		Math.max(1, Number(process.env.FOSSANTIR_HYPERAUTO_ROW_LIMIT) || DEFAULT_LIMIT - 1),
	);

const connectionUsable = async (rid: string) => {
	const user = currentUser();
	if (!user.isAdmin && claimOf(rid)?.createdBy !== user.id) return false;
	return (await authorize(rid, READ)).allowed;
};

const liveConnection = async (rid: string) => {
	const connection = connections.find((item) => item.rid === rid);
	if (!connection) return undefined;
	if (!(await connectionUsable(rid))) return undefined;
	const config = connection.config;
	if (connection.type === "files") return config.root ? connection : undefined;
	if (connection.type === "sqlite" || connection.type === "duckdb") return config.path ? connection : undefined;
	return config.url ? connection : undefined;
};

const pullTable = async (connection: NonNullable<Awaited<ReturnType<typeof liveConnection>>>, table: string) => {
	if (connection.type === "sqlite" || connection.type === "duckdb")
		enforceConnectionPathLimit(String(connection.config.path));
	if (connection.type === "files") enforceConnectionPathLimit(String(connection.config.root));
	const fields = await describeTable(connection, table);
	const reader =
		connection.type === "files"
			? filesReader(filesPattern(connection, table))
			: quoteTable(dialectOf(connection), table);
	const limit = rowLimit();
	const result = await runOn(
		connection,
		`SELECT * FROM ${reader} LIMIT ${limit}`,
		connection.type === "clickhouse" ? {} : [],
	);
	const names = result.columns.map((column) => column.name);
	const known = new Map(fields.map((field) => [field.name, field]));
	const columns: FieldDef[] = names.map(
		(name) => known.get(name) ?? { name, type: "STRING", nullable: true },
	);
	const lines = [names, ...result.rows].map((row) => row.map(csvCell).join(","));
	return {
		fields: columns,
		content: `${lines.join("\n")}\n`,
		rows: result.rows.length,
		truncated: result.rows.length >= limit,
	};
};

const ingestTable = async (integration: Integration, table: string, build: boolean) => {
	const base = baseOf(integration);
	const inputRid = `ri.foundry-catalog.main.dataset.${base}-${slug(table)}-input`;
	const outputRid = `ri.foundry-catalog.main.dataset.${base}-${slug(table)}-output`;
	const connection = await liveConnection(sourceRidOf(integration.configuration.v1.sources?.[0]));
	const record: IngestRecord = {
		table,
		inputRid,
		outputRid,
		source: connection ? "live" : "sample",
		status: "SUCCEEDED",
		rows: 0,
		lastRunAt: now(),
	};
	try {
		if (connection) {
			const pulled = await pullTable(connection, table);
			commitSnapshot(inputRid, pulled.fields, pulled.content);
			if (objectTypeEnabled(integration.configuration)) registerObjectType(table, outputRid, pulled.fields);
			record.rows = pulled.rows;
			if (pulled.truncated) record.truncated = true;
		}
		if (build) {
			const built = await runPipelineBuild(outputRid, "master", false);
			if (!built) throw new Error(`no pipeline target for ${outputRid}`);
		}
		if (!connection) record.rows = (await execute(limit(scan(inputRid), 10_000))).rows.length;
	} catch (error) {
		record.status = "FAILED";
		record.error = (error instanceof Error ? error.message : String(error)).slice(0, 500);
	}
	integration.ingest = { ...integration.ingest, [table]: record };
	return record;
};

const running = new Set<string>();

const ingestIntegration = async (integration: Integration, tables?: string[], build = true) => {
	const wanted = tables ?? includedTables(integration.configuration);
	const out: IngestRecord[] = [];
	for (const table of wanted) {
		const key = `${integration.rid}:${table}`;
		if (running.has(key)) continue;
		running.add(key);
		try {
			out.push(await ingestTable(integration, table, build));
		} finally {
			running.delete(key);
		}
	}
	integration.updatedAt = now();
	await save();
	return out;
};

buildHooks.push(async (datasetRid) => {
	for (const integration of integrations.values()) {
		const entry = Object.values(integration.ingest ?? {}).find((item) => item.outputRid === datasetRid);
		if (!entry) continue;
		const [record] = await ingestIntegration(integration, [entry.table], false);
		if (record?.status === "FAILED") throw new Error(`ingest of ${entry.table} failed: ${record.error}`);
		return;
	}
});

const objectTypeEnabled = (configuration: Configuration) => {
	const options = configuration.v1.configurationOptions ?? {};
	if (isRecord(options.ontology) && options.ontology.enabled === false) return false;
	for (const [key, value] of Object.entries(options)) {
		if (/ontology|object/i.test(key) && value === false) return false;
	}
	return true;
};

const registerObjectType = (id: string, datasetRid: string, fields: { name: string; type: string; nullable: boolean }[]) => {
	const primaryKey = fields[0]?.name ?? "id";
	const rid = `ri.ontology.main.object-type.${id}`;
	const existing = objectTypeDefs.find((item) => item.id === id || item.datasetRid === datasetRid);
	const def = {
		id,
		rid,
		datasetRid,
		primaryKey,
		titleProperty: fields.find((field) => field.name !== primaryKey && field.type === "STRING")?.name ?? primaryKey,
		displayName: id,
		pluralDisplayName: `${id}s`,
		properties: fields,
	};
	if (existing) Object.assign(existing, def);
	else objectTypeDefs.push(def);
	return id;
};

const tableLinks = [
	{ left: "KNA1", right: "VBAK", key: "KUNNR" },
	{ left: "MARA", right: "VBAP", key: "MATNR" },
];

const createMaterialization = (integration: Integration) => {
	const base = baseOf(integration);
	const tables = includedTables(integration.configuration);
	const resolvedTables = tables.length ? tables : ["KNA1", "VBAK"];
	const source = integration.configuration.v1.sources?.[0] ?? defaultSource();
	const sourceRid = sourceRidOf(source);
	const folderParent =
		integration.parentFolderRid === "ri.compass.main.folder.root" &&
		byRid("ri.compass.main.folder.ontology-root")
			? "ri.compass.main.folder.ontology-root"
			: integration.parentFolderRid;
	if (!byRid(sourceRid))
		ensureResource(sourceRid, "SAP ERP Source", "magritte-source", folderParent);
	if (!connections.some((c) => c.rid === sourceRid)) {
		connections.push({
			rid: sourceRid,
			name: "SAP ERP Source",
			type: "files",
			config: {},
			secretRef: null,
		});
	}
	ensureResource(integration.rid, integration.name, "web-link", folderParent);
	ensureResource(integration.outputFolderRid, `${integration.name} outputs`, "compass-folder", folderParent);
	const targets: { datasetRid: string; input: string }[] = [];
	const objectTypes: string[] = [];
	const existingInputs = new Map(
		(integration.configuration.v1.inputTables ?? []).map((entry) => [
			tableNameOf(entry.inputTable),
			entry,
		]),
	);
	const updatedInputTables: InputTable[] = [];
	for (const table of resolvedTables) {
		const fields = defaultFields(table);
		const inputRid = `ri.foundry-catalog.main.dataset.${base}-${slug(table)}-input`;
		const outputRid = `ri.foundry-catalog.main.dataset.${base}-${slug(table)}-output`;
		ensureDataset(inputRid, `${table} input`, integration.outputFolderRid, fields, csvFor(table, fields));
		ensureDataset(outputRid, `${table} modeled`, integration.outputFolderRid, fields, csvFor(table, fields));
		const extractRid = `ri.magritte.main.extract.${base}-${slug(table)}`;
		registerExtract({ rid: extractRid, name: `${table} extract`, sourceRid, datasetRid: inputRid, tableName: table, createdAt: now() });
		targets.push({ datasetRid: outputRid, input: inputRid });
		if (objectTypeEnabled(integration.configuration)) objectTypes.push(registerObjectType(table, outputRid, fields));
		const existingEntry = existingInputs.get(table);
		const existingInput = existingEntry?.inputTable;
		if (isRecord(existingInput) && existingInput.type === "staticInputTable") {
			updatedInputTables.push({ ...existingEntry, included: true });
		} else {
			updatedInputTables.push({
				included: true,
				inputTable: {
					type: "extract",
					extract: {
						rid: extractRid,
						datasetRid: inputRid,
						sourceTableName: table,
						sourceLocator: source.locator,
						ingestionMethod: "SNAPSHOT",
					},
				},
			});
		}
	}
	for (const entry of integration.configuration.v1.inputTables ?? []) {
		if (entry.included === false) updatedInputTables.push(entry);
	}
	integration.configuration.v1.inputTables = updatedInputTables;
	for (const { left, right, key } of tableLinks) {
		if (!resolvedTables.includes(left) || !resolvedTables.includes(right)) continue;
		const id = `${left}_${right}`;
		if (!linkTypeDefs.some((link) => link.id === id)) {
			linkTypeDefs.push({
				id,
				rid: `ri.ontology.main.link-type.${id}`,
				fromObjectType: left,
				fromKey: key,
				toObjectType: right,
				toKey: key,
				cardinality: "ONE_TO_MANY",
				metadata: {},
			});
		}
	}
	const created = createPipelineWithSnapshot(`${integration.name} pipeline`, integration.outputFolderRid, {
		pipelineRid: integration.pipelineRid,
		sandboxId: "master",
		transforms: [],
		targets,
		groups: [],
		groupedExpressions: [],
		outputs: [],
		arguments: {},
		skippedTransforms: [],
		persistedTransforms: [],
		targetSettings: { jobGroupings: [] },
	});
	integration.pipelineRid = created.pipelineRid;
	ensureResource(integration.pipelineRid, `${integration.name} pipeline`, "eddie-pipeline", integration.outputFolderRid);
	integration.ontology = { objectTypes };
	scheduleFlush();
};

if (demoData()) ensureSapFolderFixture();

const logicVersion = {
	version: { major: 1, minor: 0, patch: 0 },
	tags: ["stable"],
	changelog: ["Generate datasets, pipeline targets, extracts and ontology metadata locally."],
};

const responseFor = (integration: Integration) => ({
	integration,
	integrationLogicVersionState: {
		currentLogicVersion: logicVersion,
		availableVersions: [logicVersion],
	},
});

const ownedByCaller = (integration: Integration) => {
	const user = currentUser();
	return user.isAdmin || integration.createdBy === user.id;
};

const notFound = (rid: string) =>
	json({ errorCode: "NOT_FOUND", errorName: "Hyperauto:IntegrationNotFound", parameters: { rid } }, { status: 404 });

const createIntegration = async (body: Record<string, unknown>) => {
	const ts = now();
	const configuration = configurationOf(body.configuration);
	const rid = `ri.hyperauto.main.integration.${crypto.randomUUID()}`;
	const integration: Integration = {
		rid,
		name: String(body.name ?? "Untitled integration"),
		parentFolderRid: typeof body.parentFolderRid === "string" ? body.parentFolderRid : home,
		pipelineRid: `ri.eddie.main.pipeline.pending-${crypto.randomUUID()}`,
		outputFolderRid: `ri.compass.main.folder.hyperauto-${crypto.randomUUID()}`,
		datasetBase: `${slug(String(body.name ?? "Untitled integration"))}-${rid.slice(-12)}`,
		configuration,
		ontology: { objectTypes: [] },
		proposal: null,
		createdBy: me.id,
		createdAt: ts,
		updatedAt: ts,
	};
	createMaterialization(integration);
	integrations.set(integration.rid, integration);
	await ingestIntegration(integration, undefined, true);
	return json(responseFor(integration));
};

const createProposal = async (integration: Integration, configuration: Configuration) => {
	const proposalId = `proposal-${crypto.randomUUID()}`;
	const proposal: Proposal = {
		rid: `ri.hyperauto.main.proposal.${crypto.randomUUID()}`,
		configuration: {
			id: proposalId,
			configuration,
		},
		createdBy: me.id,
		createdAt: now(),
		updatedAt: now(),
		state: "APPLIED",
	};
	integration.configuration = configuration;
	integration.proposal = proposal;
	integration.updatedAt = now();
	createMaterialization(integration);
	await ingestIntegration(integration, undefined, true);
	return json({ proposal, ...responseFor(integration) });
};

const tablesForSource = async (source?: Source) => {
	const sourceRid = sourceRidOf(source);
	const connection = await liveConnection(sourceRid);
	if (connection) {
		if (connection.type === "sqlite" || connection.type === "duckdb") enforceConnectionPathLimit(String(connection.config.path));
		if (connection.type === "files") enforceConnectionPathLimit(String(connection.config.root));
		return (await listTables(connection)).map((table) => ({ name: table.name, description: table.kind }));
	}
	const datasets = resources.filter((resource) => resource.parent === sourceRid && resource.type === "dataset");
	return datasets.map((resource) => ({ name: resource.name, description: resource.description ?? "" }));
};

const possibleInputs = async (integration: Integration) => {
	const sources = integration.configuration.v1.sources ?? [];
	const found = await Promise.all(sources.map(async (source) => {
		const rid = sourceRidOf(source);
		return rid === sampleSourceRid && !(await liveConnection(rid)) ? sourceTables : tablesForSource(source);
	}));
	const tables = new Map(found.flat().map((table) => [table.name, table]));
	const inputTables = [...tables.values()].map((table) => ({ inputTable: { tableName: table.name, ...table } }));
	return { inputTables, possibleInputTables: inputTables };
};

const inputDatasetOf = (value: unknown) => {
	if (!isRecord(value)) return undefined;
	const input = isRecord(value.staticInputTable) ? value.staticInputTable : value.extract;
	return isRecord(input) && typeof input.datasetRid === "string" ? input.datasetRid : undefined;
};

const warningsFor = async (integration: Integration) => {
	const { sources, inputTables = [], configurationOptions } = integration.configuration.v1;
	const source = sources?.[0];
	const live = source && (await liveConnection(sourceRidOf(source)));
	const available = live ? new Set((await tablesForSource(source)).map((table) => table.name)) : undefined;
	const columns = new Map<string, Set<string>>();
	const warnings: Record<string, unknown>[] = [];
	for (const { inputTable, included } of inputTables) {
		if (included === false) continue;
		const tableName = tableNameOf(inputTable);
		const datasetRid = inputDatasetOf(inputTable);
		const fields = datasetRid ? schemaOf(datasetRid)?.fields ?? [] : [];
		const absent = available && isRecord(inputTable) && inputTable.type === "extract" && !available.has(tableName);
		if (absent || !fields.length) {
			warnings.push({ type: "inputMissingSchema", inputMissingSchema: { tableName } });
			continue;
		}
		columns.set(tableName, new Set(fields.map((field) => field.name)));
	}
	if (!configurationOptions?.generateForeignKeys) return warnings;
	for (const { left, right, key } of tableLinks) {
		if (!columns.has(left) || !columns.has(right)) continue;
		const link = { leftTableName: left, rightTableName: right, leftColumnNames: [key], rightColumnNames: [key] };
		for (const affectedTableName of [left, right]) {
			if (columns.get(affectedTableName)?.has(key)) continue;
			warnings.push({ type: "linkKeyReferencesColumnsNotInSchema", linkKeyReferencesColumnsNotInSchema: { link, affectedTableName } });
		}
	}
	return warnings;
};

const handleIntegration = async (ctx: Ctx, seg: string[]) => {
	if (ctx.method === "POST" && seg.length === 1) return createIntegration(await ctx.body());
	if (ctx.method === "POST" && seg[1] === "possible-inputs") {
		const req = await ctx.body();
		const sources = req.sources ?? (req.source ? [req.source] : []);
		const tables = (await Promise.all(sources.map(tablesForSource))).flat();
		const names = new Set<string>();
		const inputTables = tables.filter((table) => {
			if (names.has(table.name)) return false;
			names.add(table.name);
			return true;
		}).map((table) => ({inputTable: {tableName: table.name, ...table}}));
		return json({inputTables, possibleInputTables: inputTables});
	}
	if (ctx.method === "POST" && seg[1] === "get-suggestion") {
		const req = (await ctx.body()) as { useCaseText?: string; inputTables?: unknown[]; source?: Source; tableSpace?: string[] }; 
		const text = String(req.useCaseText ?? "").toLowerCase();
		const existing = new Set((req.inputTables ?? []).map(tableNameOf));
		const tables = req.source ? await tablesForSource(req.source) : sourceTables;
		const suggested = tables
			.filter((table) => !existing.has(table.name) && (!req.tableSpace?.length || req.tableSpace.includes(table.name)))
			.filter((table) => !text || text.includes(table.name.toLowerCase()) || table.description.toLowerCase().split(" ").filter(Boolean).some((word) => text.includes(word)))
			.slice(0, 5);
		return json({ suggestedTables: suggested.map((table) => ({ tableName: table.name, relevanceExplanation: table.description })) });
	}
	const rid = decodeURIComponent(seg[1] ?? "");
	const integration = integrations.get(rid);
	if (!integration || !ownedByCaller(integration)) return notFound(rid);
	if (ctx.method === "GET" && seg.length === 2) return json(responseFor(integration));
	if (ctx.method === "DELETE" && seg.length === 2) {
		integrations.delete(rid);
		await save();
		return json({ deleted: true });
	}
	if (ctx.method === "GET" && seg[2] === "state") {
		if (integration.proposal) {
			return json({
				stateType: "STEADY",
				state: {
					type: "proposalCreated",
					proposalCreated: {
						pipelineRid: integration.pipelineRid,
						proposalId: integration.proposal.configuration.id,
					},
				},
			});
		}
		return json({ stateType: "STEADY", state: { type: "live", live: {} } });
	}
	if (ctx.method === "GET" && seg[2] === "ingest") return json({ ingest: Object.values(integration.ingest ?? {}) });
	if (ctx.method === "POST" && seg[2] === "ingest") {
		const req = ((await ctx.body()) ?? {}) as { tables?: unknown };
		const all = includedTables(integration.configuration);
		const tables = Array.isArray(req.tables) ? req.tables.map(String).filter((t) => all.includes(t)) : all;
		return json({ ingest: await ingestIntegration(integration, tables, true) });
	}
	if (ctx.method === "GET" && seg[2] === "possible-inputs") return json(await possibleInputs(integration));
	if (ctx.method === "GET" && seg[2] === "warnings") {
		const warnings = await warningsFor(integration);
		return json({ warnings, integrationWarnings: { warnings } });
	}
	if (ctx.method === "POST" && seg[2] === "proposal") return createProposal(integration, configurationOf(await ctx.body()));
	if (ctx.method === "DELETE" && seg[2] === "proposal") {
		integration.proposal = null;
		integration.updatedAt = now();
		await save();
		return json(responseFor(integration));
	}
	return undefined;
};

export default {
	name: "hyperauto",
	prefix,
	async handle(ctx: Ctx) {
		const seg = ctx.path.slice(prefix.length).split("/").filter(Boolean).map(decodeURIComponent);
		if (ctx.method === "GET" && seg[0] === "integrations") {
			const values = [...integrations.values()].filter((integration) => !integration.trashed && ownedByCaller(integration));
			return json({ values, integrations: values, nextPageToken: null });
		}
		if (ctx.method === "POST" && seg[0] === "integrations") {
			const req = ((await ctx.body()) ?? {}) as { rids?: string[]; integrationRids?: string[] } | string[];
			const requested = Array.isArray(req) ? req : (req.rids ?? req.integrationRids ?? []);
			const values = [...integrations.values()].filter(
				(integration) => !integration.trashed && ownedByCaller(integration) && (!requested.length || requested.includes(integration.rid)),
			);
			return json({
				integrations: values,
				values,
			});
		}
		if (seg[0] === "integration") return handleIntegration(ctx, seg);
		if (ctx.method === "POST" && seg[0] === "source" && seg[1] === "explore") {
			const req = (await ctx.body()) as { sourceLocator?: unknown; query?: { search?: string; checkIfExists?: string | string[]; type?: string } };
			const tables = req.sourceLocator ? await tablesForSource({locator:req.sourceLocator}) : sourceTables;
			if (req.query?.type === "checkIfExists") {
				const raw = req.query.checkIfExists;
				const names = (Array.isArray(raw) ? raw : [raw]).map((name) => String(name ?? "").toUpperCase());
				return json({ tables: tables.filter((table) => names.includes(table.name.toUpperCase())) });
			}
			const search = req.query?.search;
			return json({ tables: tables.filter((table) => !search || table.name.toLowerCase().includes(search.toLowerCase()) || table.description.toLowerCase().includes(search.toLowerCase())) });
		}
		return undefined;
	},
} satisfies Service;
