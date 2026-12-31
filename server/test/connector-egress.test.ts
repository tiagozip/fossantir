import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { migrate } from "../db";
import { getKind } from "../lib/connectors";
import { restKind } from "../lib/connector-rest";
import { assertPublicHost, isPrivateAddress } from "../lib/egress";
import { familyKind, resolveConfig } from "../lib/family/core";
import "../lib/family/kinds";
import { runSource } from "../lib/saas-engine";
import { restTemplate } from "../lib/saas-sources";
import { invokeWebhook } from "../lib/webhook-runtime";
import { webhooks } from "../lib/store";

const secret = "env:FOSSANTIR_EGRESS_TEST_SECRET";
process.env.FOSSANTIR_EGRESS_TEST_SECRET = "a2V5";

const hosts = ["127.0.0.1", "10.1.2.3", "169.254.169.254", "localhost"];
const saved = {
	connector: process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE,
	webhook: process.env.FOSSANTIR_WEBHOOK_ALLOW_PRIVATE,
};

beforeAll(async () => {
	await migrate();
	delete process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE;
	delete process.env.FOSSANTIR_WEBHOOK_ALLOW_PRIVATE;
});

afterAll(() => {
	for (const [key, value] of [
		["FOSSANTIR_CONNECTOR_ALLOW_PRIVATE", saved.connector],
		["FOSSANTIR_WEBHOOK_ALLOW_PRIVATE", saved.webhook],
	] as const) {
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
});

const sql = (host: string) => ({ host, database: "d", username: "u", password: secret });

const familyConfigs: Record<string, (host: string) => Record<string, unknown>> = {
	postgres: sql,
	redshift: sql,
	cockroachdb: sql,
	timescaledb: sql,
	yugabytedb: sql,
	mysql: sql,
	mariadb: sql,
	tidb: sql,
	singlestore: sql,
	"postgres-cdc": (host) => ({ ...sql(host), publication: "p" }),
	"mysql-cdc": sql,
	mssql: sql,
	clickhouse: (host) => ({ url: `http://${host}:8123` }),
	"http-files": (host) => ({ urls: `http://${host}/data.csv` }),
	"s3-files": (host) => ({ bucket: "b", endpoint: `http://${host}:9000`, accessKeyId: secret, secretAccessKey: secret }),
	"azure-blob-files": (host) => ({ account: "a", container: "c", endpoint: `http://${host}:10000`, accountKey: secret }),
	sftp: (host) => ({ host, username: "u", password: secret, trustUnknownHost: true }),
	ftp: (host) => ({ host }),
	mongodb: (host) => ({ host, database: "d" }),
	snowflake: (host) => ({ account: "x", database: "d", endpoint: `http://${host}`, token: secret }),
	trino: (host) => ({ url: `http://${host}:8080`, catalog: "c" }),
	presto: (host) => ({ url: `http://${host}:8080`, catalog: "c" }),
	databricks: (host) => ({ host, warehouseId: "w", token: secret, catalog: "c" }),
	oracle: (host) => ({ url: `http://${host}:8080/ords`, username: "u", password: secret }),
	elasticsearch: (host) => ({ url: `http://${host}:9200` }),
	opensearch: (host) => ({ url: `http://${host}:9200` }),
	kafka: (host) => ({ brokers: `${host}:9092` }),
	cassandra: (host) => ({ host }),
};

const blocked = /blocked private network target/;

describe("private address check", () => {
	test("classifies the addresses connectors must refuse", () => {
		for (const address of ["127.0.0.1", "10.1.2.3", "169.254.169.254", "::1", "::ffff:127.0.0.1", "fd00::1", "0.0.0.0"])
			expect(isPrivateAddress(address)).toBe(true);
		expect(isPrivateAddress("93.184.216.34")).toBe(false);
	});

	test("checks the resolved address of a hostname", async () => {
		await expect(assertPublicHost("localhost")).rejects.toThrow(blocked);
	});

	test("the override lets private targets through", async () => {
		process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE = "1";
		try {
			await assertPublicHost("127.0.0.1");
		} finally {
			delete process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE;
		}
	});
});

describe("family connectors refuse private targets", () => {
	for (const [id, config] of Object.entries(familyConfigs))
		for (const host of hosts)
			test(`${id} refuses ${host}`, async () => {
				const kind = familyKind(id);
				if (!kind) throw new Error(`missing family kind ${id}`);
				await expect(Promise.resolve().then(() => kind.test(resolveConfig(kind, config(host))))).rejects.toThrow(blocked);
			});

	for (const host of hosts) {
		test(`gcs refuses ${host} as its endpoint`, async () => {
			const kind = familyKind("gcs-files");
			if (!kind) throw new Error("missing gcs-files");
			await expect(Promise.resolve().then(() => kind.test(resolveConfig(kind, { bucket: "b", endpoint: `http://${host}:4443`, accessToken: secret })))).rejects.toThrow(blocked);
		});
		test(`bigquery refuses ${host} as its endpoint`, async () => {
			const kind = familyKind("bigquery");
			if (!kind) throw new Error("missing bigquery");
			await expect(Promise.resolve().then(() => kind.test(resolveConfig(kind, { projectId: "p", endpoint: `http://${host}:9050`, accessToken: secret })))).rejects.toThrow(blocked);
		});
	}
});

describe("other networked sources refuse private targets", () => {
	for (const host of hosts) {
		test(`csv-url refuses ${host}`, async () => {
			await expect(getKind("csv-url")?.pull({ url: `http://${host}/a.csv` })).rejects.toThrow(blocked);
		});
		test(`legacy postgres refuses ${host}`, async () => {
			const kind = getKind("postgres");
			if (!kind) throw new Error("missing postgres");
			await expect(kind.pull({ connectionString: `postgres://u:p@${host}:5432/d`, query: "select 1", host, database: "d" })).rejects.toThrow(blocked);
		});
		test(`s3 refuses ${host}`, async () => {
			await expect(getKind("s3")?.pull({ bucket: "b", key: "k", endpoint: `http://${host}:9000` })).rejects.toThrow(blocked);
		});
		test(`s3-prefix refuses ${host}`, async () => {
			await expect(getKind("s3-prefix")?.pull({ bucket: "b", endpoint: `http://${host}:9000` })).rejects.toThrow(blocked);
		});
		test(`rest-api refuses ${host}`, async () => {
			await expect(restKind.pull({ url: `http://${host}/items` })).rejects.toThrow(blocked);
		});
		test(`saas rest template refuses ${host}`, async () => {
			await expect(runSource(restTemplate, { baseUrl: `http://${host}`, path: "/items" })).rejects.toThrow(blocked);
		});
		test(`webhooks refuse ${host}`, async () => {
			const rid = `ri.webhooks.main.webhook.egress-${crypto.randomUUID()}`;
			webhooks.push({ rid, name: "egress", url: `http://${host}/hook`, createdBy: "78cdaabc-5f0d-49d8-a4c1-5251f635f027" } as (typeof webhooks)[number]);
			const execution = await invokeWebhook(rid, {});
			expect(execution.status).toBe("failed");
			expect(execution.error).toContain("private network address");
		});
	}
});
