import { createHash, createPrivateKey, createPublicKey } from "node:crypto";
import { type Column, ConfigError, type Entry, intOf, text } from "./core";
import { signJwt } from "./gcp-auth";
import { httpRequest, trimSlash } from "./http";
import { defineSql, type Session } from "./sql";

export const mapSnowflakeType = (native: string, scale?: number) => {
	const t = native.toUpperCase();
	if (t === "NUMBER" || t === "DECIMAL" || t === "NUMERIC" || t === "FIXED")
		return scale === 0 || scale === undefined ? "LONG" : "DOUBLE";
	if (/^(INT|BIGINT|SMALLINT|TINYINT|BYTEINT)/.test(t)) return "LONG";
	if (/^(FLOAT|DOUBLE|REAL)/.test(t)) return "DOUBLE";
	if (t === "BOOLEAN") return "BOOLEAN";
	if (t === "DATE") return "DATE";
	if (t.startsWith("TIMESTAMP") || t === "DATETIME") return "TIMESTAMP";
	if (t === "BINARY" || t === "VARBINARY") return "BINARY";
	return "STRING";
};

type RowType = { name: string; type: string; scale?: number | null; nullable?: boolean };

type StatementResponse = {
	code?: string;
	message?: string;
	statementHandle?: string;
	statementStatusUrl?: string;
	resultSetMetaData?: {
		numRows?: number;
		rowType: RowType[];
		partitionInfo?: unknown[];
	};
	data?: Array<Array<string | null>>;
};

const accountOf = (config: Record<string, unknown>) =>
	text(config, "account").split(".")[0].toUpperCase();

export const snowflakeJwt = (config: Record<string, unknown>, now = Math.floor(Date.now() / 1000)) => {
	const pem = typeof config.privateKey === "string" ? config.privateKey : "";
	const user = text(config, "username").toUpperCase();
	if (!pem || !user)
		throw new ConfigError("key pair auth needs config.privateKey and config.username");
	const privateKey = createPrivateKey(pem);
	const der = createPublicKey(privateKey).export({ type: "spki", format: "der" });
	const fingerprint = `SHA256:${createHash("sha256").update(der).digest("base64")}`;
	const qualified = `${accountOf(config)}.${user}`;
	return signJwt(pem, {
		iss: `${qualified}.${fingerprint}`,
		sub: qualified,
		iat: now,
		exp: now + 3000,
	});
};

const authHeaders = (config: Record<string, unknown>) => {
	const token = typeof config.token === "string" ? config.token : "";
	if (token)
		return {
			authorization: `Bearer ${token}`,
			"x-snowflake-authorization-token-type": "OAUTH",
		};
	return {
		authorization: `Bearer ${snowflakeJwt(config)}`,
		"x-snowflake-authorization-token-type": "KEYPAIR_JWT",
	};
};

const convert = (value: string | null, type: RowType): unknown => {
	if (value === null) return null;
	switch (type.type) {
		case "fixed": {
			if (type.scale && type.scale > 0) return Number(value);
			const n = Number(value);
			return Number.isSafeInteger(n) ? n : value;
		}
		case "real":
			return Number(value);
		case "boolean":
			return value === "true" || value === "1";
		case "date":
			return new Date(Number(value) * 86400000).toISOString().slice(0, 10);
		case "timestamp_ntz":
		case "timestamp_ltz":
			return new Date(Math.round(Number(value) * 1000));
		case "timestamp_tz":
			return new Date(Math.round(Number(value.split(" ")[0]) * 1000));
		default:
			return value;
	}
};

const base = (config: Record<string, unknown>) =>
	trimSlash(
		text(config, "endpoint") ||
			`https://${text(config, "account").toLowerCase()}.snowflakecomputing.com`,
	);

const open = async (config: Record<string, unknown>): Promise<Session> => {
	if (!text(config, "account")) throw new ConfigError("config.account is required");
	const root = base(config);
	const deadline = intOf(config, "timeoutMs", 120000);
	const request = async (url: string, init: RequestInit = {}) => {
		const response = await httpRequest(url, {
			...init,
			headers: {
				accept: "application/json",
				"content-type": "application/json",
				"user-agent": "fossantir-connector",
				...authHeaders(config),
			},
			timeoutMs: 60000,
		});
		const raw = await response.text();
		if (response.status !== 200 && response.status !== 202)
			throw new Error(`snowflake http ${response.status}: ${raw.trim().slice(0, 300)}`);
		const parsed = JSON.parse(raw) as StatementResponse;
		return { status: response.status, body: parsed };
	};
	return {
		query: async (statement) => {
			const started = Date.now();
			let { status, body } = await request(`${root}/api/v2/statements`, {
				method: "POST",
				body: JSON.stringify({
					statement,
					timeout: 60,
					database: text(config, "database") || undefined,
					schema: text(config, "schema") || undefined,
					warehouse: text(config, "warehouse") || undefined,
					role: text(config, "role") || undefined,
					parameters: { MULTI_STATEMENT_COUNT: "1" },
				}),
			});
			while (status === 202) {
				if (Date.now() - started > deadline) throw new Error("snowflake statement timed out");
				await Bun.sleep(300);
				const handle = body.statementHandle;
				if (!handle) throw new Error("snowflake returned no statement handle");
				({ status, body } = await request(`${root}/api/v2/statements/${handle}`));
			}
			const meta = body.resultSetMetaData;
			if (!meta) throw new Error(body.message ?? "snowflake returned no result");
			const rows = [...(body.data ?? [])];
			const partitions = meta.partitionInfo?.length ?? 1;
			for (let i = 1; i < partitions; i++) {
				const page = await request(
					`${root}/api/v2/statements/${body.statementHandle}?partition=${i}`,
				);
				rows.push(...(page.body.data ?? []));
			}
			return rows.map((row) => {
				const out: Record<string, unknown> = {};
				meta.rowType.forEach((t, i) => {
					out[t.name] = convert(row[i] ?? null, t);
				});
				return out;
			});
		},
		close: async () => undefined,
	};
};

const lit = (value: string) =>
	`'${value.replace(/\\/g, "\\\\").replace(/'/g, "''")}'`;

const dbOf = (config: Record<string, unknown>) => {
	const database = text(config, "database");
	if (!database) throw new ConfigError("config.database is required");
	return `"${database.replace(/"/g, '""')}"`;
};

const list = async (
	session: Session,
	config: Record<string, unknown>,
	path: string,
): Promise<Entry[]> => {
	const filter = path
		? `table_schema = ${lit(path)}`
		: "table_schema <> 'INFORMATION_SCHEMA'";
	const rows = await session.query(
		`select table_schema, table_name, table_type from ${dbOf(config)}.information_schema.tables where ${filter} order by table_schema, table_name`,
	);
	return rows.map((r) => ({
		name: String(r.TABLE_NAME),
		schema: String(r.TABLE_SCHEMA),
		path: `${r.TABLE_SCHEMA}.${r.TABLE_NAME}`,
		kind: String(r.TABLE_TYPE).includes("VIEW") ? "view" : "table",
	}));
};

const columns = async (
	session: Session,
	config: Record<string, unknown>,
	table: Entry,
): Promise<Column[]> => {
	const rows = await session.query(
		`select column_name, data_type, is_nullable, numeric_scale from ${dbOf(config)}.information_schema.columns where table_schema = ${lit(table.schema ?? "PUBLIC")} and table_name = ${lit(table.name)} order by ordinal_position`,
	);
	return rows.map((r) => ({
		name: String(r.COLUMN_NAME),
		nativeType: String(r.DATA_TYPE),
		type: mapSnowflakeType(
			String(r.DATA_TYPE),
			r.NUMERIC_SCALE === null || r.NUMERIC_SCALE === undefined
				? undefined
				: Number(r.NUMERIC_SCALE),
		),
		nullable: String(r.IS_NULLABLE).toUpperCase() === "YES",
	}));
};

export const snowflakeKind = defineSql({
	id: "snowflake",
	name: "Snowflake",
	description:
		"read a table or select query from snowflake through the sql api, using oauth or key pair authentication, optionally incrementally",
	category: "warehouse",
	backslashEscapes: true,
	fields: [
		{ key: "account", label: "Account identifier", required: true, help: "e.g. xy12345.eu-west-1" },
		{ key: "username", label: "User", required: false, help: "Needed for key pair auth." },
		{ key: "privateKey", label: "Private key (pem)", required: false, secret: true },
		{ key: "token", label: "OAuth token", required: false, secret: true },
		{ key: "database", label: "Database", required: true },
		{ key: "schema", label: "Schema", required: false },
		{ key: "warehouse", label: "Warehouse", required: false },
		{ key: "role", label: "Role", required: false },
		{ key: "endpoint", label: "Endpoint url", required: false },
	],
	open,
	quote: (name) => `"${name.replace(/"/g, '""')}"`,
	list,
	columns,
});
