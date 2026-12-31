import { afterAll, beforeAll, expect, test } from "bun:test";
import { createServer } from "node:http";
import { SQL } from "bun";
import { createConnector, getKind, sync } from "../lib/connectors";
import { previewRows } from "../lib/dataset-rows";
import { schemaOf } from "../lib/store";

const pgUrl = new URL(
	process.env.FOSSANTIR_PG ??
		"postgres://fossantir:fossantir@127.0.0.1:5433/fossantir_test",
);
const admin = new SQL(pgUrl.toString());

beforeAll(async () => {
	process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE = "1";
	await admin.unsafe("drop schema if exists connector_test cascade");
	await admin.unsafe("create schema connector_test");
	await admin.unsafe(
		"create table connector_test.orders (id integer, name text, total double precision)",
	);
	await admin.unsafe(
		"insert into connector_test.orders values (1, 'first', 12.5), (2, 'second', 20)",
	);
});

afterAll(async () => {
	delete process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE;
	await admin.unsafe("drop schema if exists connector_test cascade");
	await admin.close();
});

test("postgres connector runs a select and materializes a dataset", async () => {
	process.env.CONNECTOR_TEST_PG = pgUrl.toString();
	const connector = createConnector({
		name: "postgres orders",
		kind: "postgres",
		config: {
			connectionString: "env:CONNECTOR_TEST_PG",
			query: "select id, name, total from connector_test.orders order by id",
		},
	});
	if (!connector) throw new Error("connector was not created");
	const result = await sync(connector);
	expect(result.rowCount).toBe(2);
	expect(
		schemaOf(result.datasetRid)?.fields.map((field) => field.name),
	).toEqual(["id", "name", "total"]);
	const preview = await previewRows(result.datasetRid, 10);
	expect(preview.rows).toEqual([
		["1", "first", "12.5"],
		["2", "second", "20"],
	]);
});

test("s3 connector fetches csv from an s3-style endpoint", async () => {
	const server = createServer((request, response) => {
		if (request.url !== "/demo/orders.csv") {
			response.writeHead(404).end();
			return;
		}
		response.writeHead(200, { "content-type": "text/csv" });
		response.end("id,name\n1,alpha\n2,beta\n");
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	try {
		const address = server.address();
		if (!address || typeof address === "string")
			throw new Error("server did not listen");
		const connector = createConnector({
			name: "s3 orders",
			kind: "s3",
			config: {
				bucket: "demo",
				key: "orders.csv",
				endpoint: `http://127.0.0.1:${address.port}`,
			},
		});
		if (!connector) throw new Error("connector was not created");
		const result = await sync(connector);
		expect(result.rowCount).toBe(2);
		const preview = await previewRows(result.datasetRid, 10);
		expect(preview.rows.map((row) => row[1])).toEqual(["alpha", "beta"]);
	} finally {
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
});

test("connector kinds no longer advertise driver-only fallbacks", () => {
	expect(getKind("postgres")?.description).toContain("materialize");
	expect(getKind("s3")?.description).toContain("pull a csv object");
});
