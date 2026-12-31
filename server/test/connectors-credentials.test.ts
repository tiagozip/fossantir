import { expect, test } from "bun:test";
import { rawCredentialRow } from "../lib/credentials";
import { userContext } from "../lib/current-user";
import {
	createConnector,
	getKind,
	InvalidConnectorConfig,
	registerKind,
	sync,
} from "../lib/connectors";
import connectors from "../services/connectors";
import type { Ctx } from "../router";

const call = (path: string, method: string, body?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const ctx: Ctx = {
		path,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => body ?? {},
	};
	return connectors.handle(ctx) as Promise<Response>;
};

test("connector credentials are references that resolve at sync time", async () => {
	let seen: Record<string, unknown> = {};
	const original = getKind("postgres");
	registerKind({
		id: "postgres",
		name: "probe",
		description: "probe",
		configFields: [
			{ key: "connectionString", label: "c", required: true, secret: true },
			{ key: "query", label: "q", required: true },
		],
		pull: async (config) => {
			seen = config;
			return [{ id: 1 }];
		},
	});
	process.env.FOSSANTIR_TEST_CONNECTOR_DSN = "postgres://u:pw@h/db\n";

	expect(() =>
		createConnector({
			name: "literal",
			kind: "postgres",
			config: { connectionString: "postgres://u:pw@h/db", query: "select 1" },
		}),
	).toThrow(InvalidConnectorConfig);

	const rejected = await call("/fossantir/api/connectors", "POST", {
		name: "literal",
		kind: "postgres",
		config: { connectionString: "postgres://u:pw@h/db" },
	});
	expect(rejected.status).toBe(400);
	expect((await rejected.json()).error).toContain("secret reference");

	const created = await call("/fossantir/api/connectors", "POST", {
		name: "by ref",
		kind: "postgres",
		config: {
			connectionString: "env:FOSSANTIR_TEST_CONNECTOR_DSN",
			query: "select 1",
		},
	});
	expect(created.status).toBe(201);
	const view = await created.json();
	expect(JSON.stringify(view)).not.toContain("postgres://");
	expect(JSON.stringify(view)).not.toContain("FOSSANTIR_TEST_CONNECTOR_DSN");

	const connector = createConnector({
		name: "by ref two",
		kind: "postgres",
		config: {
			connectionString: "env:FOSSANTIR_TEST_CONNECTOR_DSN",
			query: "select 1",
		},
	});
	if (!connector) throw new Error("connector missing");
	expect(connector.config.connectionString).toBe(
		"env:FOSSANTIR_TEST_CONNECTOR_DSN",
	);
	await sync(connector);
	expect(seen.connectionString).toBe("postgres://u:pw@h/db");
	expect(seen.query).toBe("select 1");
	expect(connector.config.connectionString).toBe(
		"env:FOSSANTIR_TEST_CONNECTOR_DSN",
	);

	const storedCredRes = await call(
		"/fossantir/api/connectors/credentials",
		"POST",
		{
			id: "probe-dsn",
			secret: "postgres://enc-user:enc-pw@h/db\n",
		},
	);
	expect(storedCredRes.status).toBe(201);
	const storedCred = await storedCredRes.json();
	expect(storedCred.secretRef).toBe("cred:connector/probe-dsn");
	const credRow = await rawCredentialRow("connector", "probe-dsn");
	expect(credRow).not.toBeNull();
	expect(credRow?.ciphertext).not.toContain("enc-pw");

	const byCred = createConnector({
		name: "by encrypted cred",
		kind: "postgres",
		config: {
			connectionString: storedCred.secretRef,
			query: "select 2",
		},
	});
	if (!byCred) throw new Error("connector missing");
	await sync(byCred);
	expect(seen.connectionString).toBe("postgres://enc-user:enc-pw@h/db");

	const missing = createConnector({
		name: "bad ref",
		kind: "postgres",
		config: { connectionString: "file:nope-not-here", query: "select 1" },
	});
	if (!missing) throw new Error("connector missing");
	await expect(sync(missing)).rejects.toThrow();
	expect(missing.status).toBe("error");
	if (original) registerKind(original);
});

test("the connectors api is admin only", async () => {
	const member = {
		id: "11111111-1111-1111-1111-111111111111",
		username: "member",
		displayName: "Member",
		email: "member@example.com",
		isAdmin: false,
	};
	const denied = await userContext.run(member, () =>
		call("/fossantir/api/connectors/kinds", "GET"),
	);
	expect(denied.status).toBe(403);
	const created = await userContext.run(member, () =>
		call("/fossantir/api/connectors", "POST", {
			name: "x",
			kind: "inline-rows",
			config: { rows: [] },
		}),
	);
	expect(created.status).toBe(403);
});
