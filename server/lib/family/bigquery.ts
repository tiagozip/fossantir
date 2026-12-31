import { type Column, ConfigError, type Entry, intOf, text } from "./core";
import { googleToken } from "./gcp-auth";
import { httpJson, trimSlash } from "./http";
import { defineSql, type Session } from "./sql";

export const mapBigqueryType = (native: string) => {
	const t = native.toUpperCase();
	if (t === "INT64" || t === "INTEGER") return "LONG";
	if (/^(FLOAT64|FLOAT|NUMERIC|BIGNUMERIC|DECIMAL)/.test(t)) return "DOUBLE";
	if (t === "BOOL" || t === "BOOLEAN") return "BOOLEAN";
	if (t === "TIMESTAMP" || t === "DATETIME") return "TIMESTAMP";
	if (t === "DATE") return "DATE";
	if (t === "BYTES") return "BINARY";
	return "STRING";
};

type Field = { name: string; type: string; mode?: string; fields?: Field[] };

type QueryResponse = {
	jobComplete?: boolean;
	jobReference?: { jobId: string; location?: string };
	schema?: { fields: Field[] };
	rows?: Array<{ f: Array<{ v: unknown }> }>;
	pageToken?: string;
	errors?: unknown;
};

const decode = (value: unknown, field: Field): unknown => {
	if (value === null || value === undefined) return null;
	if (field.mode === "REPEATED") {
		const items = (value as Array<{ v: unknown }>).map((item) =>
			decode(item.v, { ...field, mode: "NULLABLE" }),
		);
		return JSON.stringify(items);
	}
	const type = field.type.toUpperCase();
	if (type === "RECORD" || type === "STRUCT") {
		const cells = (value as { f: Array<{ v: unknown }> }).f;
		return JSON.stringify(
			Object.fromEntries(
				(field.fields ?? []).map((f, i) => [f.name, decode(cells[i]?.v, f)]),
			),
		);
	}
	const raw = String(value);
	if (type === "INTEGER" || type === "INT64") {
		const n = Number(raw);
		return Number.isSafeInteger(n) ? n : raw;
	}
	if (/^(FLOAT|FLOAT64|NUMERIC|BIGNUMERIC)/.test(type)) return Number(raw);
	if (type === "BOOLEAN" || type === "BOOL") return raw === "true";
	if (type === "TIMESTAMP") return new Date(Math.round(Number(raw) * 1000));
	return raw;
};

const root = (config: Record<string, unknown>) =>
	trimSlash(text(config, "endpoint") || "https://bigquery.googleapis.com");

const project = (config: Record<string, unknown>) => {
	const id = text(config, "projectId");
	if (!id) throw new ConfigError("config.projectId is required");
	return id;
};

const open = async (config: Record<string, unknown>): Promise<Session> => {
	const projectId = project(config);
	const base = `${root(config)}/bigquery/v2/projects/${encodeURIComponent(projectId)}`;
	const deadline = intOf(config, "timeoutMs", 120000);
	const headers = async () => ({
		authorization: `Bearer ${await googleToken(config, "https://www.googleapis.com/auth/bigquery.readonly")}`,
		"content-type": "application/json",
	});
	return {
		query: async (statement) => {
			const started = Date.now();
			let page = await httpJson<QueryResponse>(`${base}/queries`, {
				method: "POST",
				headers: await headers(),
				body: JSON.stringify({
					query: statement,
					useLegacySql: false,
					maxResults: 10000,
					timeoutMs: 20000,
					location: text(config, "location") || undefined,
				}),
				timeoutMs: 60000,
			});
			const jobId = page.jobReference?.jobId;
			while (page.jobComplete === false) {
				if (!jobId) throw new Error("bigquery returned no job id");
				if (Date.now() - started > deadline) throw new Error("bigquery query timed out");
				const params = new URLSearchParams({ timeoutMs: "20000" });
				const location = page.jobReference?.location ?? text(config, "location");
				if (location) params.set("location", location);
				page = await httpJson<QueryResponse>(`${base}/queries/${jobId}?${params}`, {
					headers: await headers(),
					timeoutMs: 60000,
				});
			}
			const schema = page.schema?.fields ?? [];
			const out: Record<string, unknown>[] = [];
			while (true) {
				for (const row of page.rows ?? []) {
					const record: Record<string, unknown> = {};
					schema.forEach((f, i) => {
						record[f.name] = decode(row.f[i]?.v, f);
					});
					out.push(record);
				}
				if (!page.pageToken || !jobId) break;
				const params = new URLSearchParams({ pageToken: page.pageToken });
				const location = page.jobReference?.location ?? text(config, "location");
				if (location) params.set("location", location);
				page = await httpJson<QueryResponse>(`${base}/queries/${jobId}?${params}`, {
					headers: await headers(),
					timeoutMs: 60000,
				});
			}
			return out;
		},
		close: async () => undefined,
	};
};

const lit = (value: string) =>
	`'${value.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;

const list = async (
	session: Session,
	config: Record<string, unknown>,
	path: string,
): Promise<Entry[]> => {
	const projectId = project(config);
	const only = text(config, "dataset");
	if (!path && !only) {
		const headers = {
			authorization: `Bearer ${await googleToken(config, "https://www.googleapis.com/auth/bigquery.readonly")}`,
		};
		const body = await httpJson<{
			datasets?: Array<{ datasetReference: { datasetId: string } }>;
		}>(`${root(config)}/bigquery/v2/projects/${encodeURIComponent(projectId)}/datasets`, {
			headers,
		});
		return (body.datasets ?? []).map((d) => ({
			name: d.datasetReference.datasetId,
			path: d.datasetReference.datasetId,
			kind: "directory",
		}));
	}
	const dataset = path || only;
	const rows = await session.query(
		`select table_name, table_type from \`${projectId}.${dataset}\`.INFORMATION_SCHEMA.TABLES order by table_name`,
	);
	return rows.map((r) => ({
		name: String(r.table_name),
		schema: `${projectId}.${dataset}`,
		path: `${dataset}.${r.table_name}`,
		kind: String(r.table_type).includes("VIEW") ? "view" : "table",
	}));
};

const columns = async (
	session: Session,
	_config: Record<string, unknown>,
	table: Entry,
): Promise<Column[]> => {
	const rows = await session.query(
		`select column_name, data_type, is_nullable from \`${table.schema}\`.INFORMATION_SCHEMA.COLUMNS where table_name = ${lit(table.name)} order by ordinal_position`,
	);
	return rows.map((r) => ({
		name: String(r.column_name),
		nativeType: String(r.data_type),
		type: mapBigqueryType(String(r.data_type).replace(/<.*$/, "")),
		nullable: String(r.is_nullable).toUpperCase() === "YES",
	}));
};

export const bigqueryKind = defineSql({
	id: "bigquery",
	name: "Google BigQuery",
	description:
		"read a table or select query from bigquery with an access token or service account key, optionally incrementally",
	category: "warehouse",
	backslashEscapes: true,
	fields: [
		{ key: "projectId", label: "Project id", required: true },
		{ key: "dataset", label: "Dataset", required: false },
		{ key: "location", label: "Location", required: false },
		{ key: "accessToken", label: "OAuth access token", required: false, secret: true },
		{
			key: "serviceAccountKey",
			label: "Service account key json",
			required: false,
			secret: true,
		},
		{ key: "endpoint", label: "Endpoint url", required: false },
	],
	open,
	quote: (name) => `\`${name.replace(/\\/g, "\\\\").replace(/`/g, "\\`")}\``,
	list,
	columns,
});
