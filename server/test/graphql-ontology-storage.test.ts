import { expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

test(
	"objectTypeV2.storage is a stable entity",
	{ timeout: 60_000 },
	async () => {
	const server = await startServer("fossantir_test_graphql_ontology_storage", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "admin password",
	});
	const { origin } = server;
	const { cookie } = await login(origin, "admin", "admin password");

	const body = {
		query:
			"query($rid: RID!){ objectTypeV2(identifier:{rid:$rid}){ rid storage { __typename _id } _id } }",
		variables: { rid: "ri.ontology.main.object-type.flights" },
	};

	const res = await fetch(`${origin}/graphql-gateway/api/graphql`, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			accept: "application/json",
			cookie,
		},
		body: JSON.stringify(body),
	});
	const raw = await res.text();
	const line = raw
		.split("\n")
		.find((l) => l.startsWith("data:"))
		?.slice("data:".length);
	if (!line) throw new Error(`expected sse data line, got: ${raw.slice(0, 200)}`);
	const json = JSON.parse(line) as any;
	expect(json.errors).toBeUndefined();
	expect(json.data.objectTypeV2.rid).toBe("ri.ontology.main.object-type.flights");
	expect(json.data.objectTypeV2.storage).toBeDefined();
	expect(typeof json.data.objectTypeV2.storage._id).toBe("string");

	await server.stop();
});
