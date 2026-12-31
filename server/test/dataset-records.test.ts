import { Database } from "bun:sqlite";
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseCsv, stringifyCsv } from "../lib/csv";
import { registerVirtualDataset } from "../lib/sources";
import {
	type Connection,
	connections,
	files,
	resources,
	schemas,
	transactions,
} from "../lib/store";
import type { Ctx, Service } from "../router";
import actions from "../services/objects-writeback";
import gateway from "../services/graphql-gateway";
import mcp from "../services/mcp";
import phonograph from "../services/phonograph2-objects";

const dir = mkdtempSync(join(tmpdir(), "fossantir-records-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const call = async (
	service: Service,
	method: string,
	path: string,
	payload: unknown = {},
) => {
	const url = new URL(`http://localhost${path}`);
	const response = await service.handle({
		path: url.pathname,
		url,
		method,
		req: new Request(url, {
			method,
			...(method === "GET" ? {} : { body: JSON.stringify(payload) }),
		}),
		body: async () => payload,
	} satisfies Ctx);
	if (!response) throw new Error(`no response for ${method} ${path}`);
	return { status: response.status, data: await response.json() };
};

const suffix = crypto.randomUUID().slice(0, 6);
const now = new Date().toISOString();
const folder = "ri.compass.main.folder.root";

test("csv round trips commas, quotes and line breaks", () => {
	const rows = [
		["id", "note"],
		["1", 'say "hi", please'],
		["2", "line one\nline two"],
		["3", ""],
		["4", "plain"],
	];
	expect(parseCsv(stringifyCsv(rows))).toEqual(rows);
	expect(parseCsv('a,b\r\n"x,y",z\r\n')).toEqual([
		["a", "b"],
		["x,y", "z"],
	]);
	expect(parseCsv(stringifyCsv([["only"], [""], ["x"]]))).toEqual([
		["only"],
		[""],
		["x"],
	]);
});

const seedFileType = (name: string) => {
	const rid = `ri.foundry.main.dataset.${name}`;
	resources.push({
		rid,
		name,
		type: "dataset",
		parent: folder,
		createdBy: "test",
		createdAt: now,
		updatedAt: now,
	});
	schemas.push({
		datasetRid: rid,
		branchId: "master",
		fields: [
			{ name: "id", type: "STRING", nullable: false },
			{ name: "note", type: "STRING", nullable: true },
		],
	});
	transactions.push({
		rid: `${rid}.txn1`,
		datasetRid: rid,
		branchId: "master",
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: now,
		closedAt: now,
	});
	const content = "id,note\na,first\nb,second\n";
	files.push({
		datasetRid: rid,
		transactionRid: `${rid}.txn1`,
		path: "data.csv",
		sizeBytes: content.length,
		content,
	});
	return rid;
};

const apply = (
	kind: string,
	name: string,
	parameters: Record<string, unknown>,
) =>
	call(actions, "POST", "/actions/api/actionsV2", {
		actionTypeRid: `ri.actions.main.action-type.${kind}-${name}`,
		parameters,
	});

const objectOf = async (name: string, pk: string) =>
	call(
		phonograph,
		"GET",
		`/phonograph2/api/objects/types/${name}/objects/${encodeURIComponent(pk)}`,
	);

test("actions store values with commas, quotes and line breaks and edit primary keys", async () => {
	const name = `writes_${suffix}`;
	const rid = seedFileType(name);
	const tricky = 'He said "hi", then\nleft';

	const created = await apply("create", name, { id: "c", note: tricky });
	expect(created.status).toBe(200);
	const found = await objectOf(name, "c");
	expect(found.data.properties.note.string).toBe(tricky);
	expect(found.data.properties.id.string).toBe("c");
	const stored = files.find((f) => f.datasetRid === rid);
	expect(parseCsv(stored?.content ?? "").length).toBe(4);

	const edited = await apply("modify", name, {
		objectRid: `ri.phonograph2-objects.main.object.${name}.a`,
		note: "has,comma",
	});
	expect(edited.status).toBe(200);
	expect((await objectOf(name, "a")).data.properties.note.string).toBe(
		"has,comma",
	);

	const taken = await apply("modify", name, {
		objectRid: `ri.phonograph2-objects.main.object.${name}.a`,
		id: "b",
	});
	expect(taken.status).toBe(400);
	expect(JSON.stringify(taken.data)).toContain("already exists");

	const renamed = await apply("modify", name, {
		objectRid: `ri.phonograph2-objects.main.object.${name}.a`,
		id: "a2",
	});
	expect(renamed.status).toBe(200);
	expect((await objectOf(name, "a")).status).toBe(404);
	const moved = await objectOf(name, "a2");
	expect(moved.data.properties.note.string).toBe("has,comma");

	const actionRid = renamed.data.outcome.success.actionRid as string;
	const reverted = await call(
		actions,
		"POST",
		"/actions/api/actions/revert",
		{ actionRid },
	);
	expect(reverted.data.type).toBe("success");
	expect((await objectOf(name, "a2")).status).toBe(404);
	expect((await objectOf(name, "a")).data.properties.id.string).toBe("a");
});

test("object lookups, search and sql see virtual datasets and writes to them are refused", async () => {
	const path = join(dir, "virtual.db");
	const db = new Database(path);
	db.run("create table items (id integer primary key, label text)");
	db.run(
		"insert into items values (1, 'alpha'), (2, 'beta, with comma'), (3, 'gamma')",
	);
	db.close();
	const connection: Connection = {
		rid: `ri.magritte..source.records-${suffix}`,
		name: `records-${suffix}`,
		type: "sqlite",
		config: { path },
		secretRef: null,
	};
	connections.push(connection);
	const name = `virtual_items_${suffix}`;
	const datasetRid = `ri.foundry.main.dataset.${name}`;
	await registerVirtualDataset({
		connection,
		table: "main.items",
		datasetRid,
		name,
		parent: folder,
	});

	const list = await call(
		phonograph,
		"GET",
		`/phonograph2/api/objects/types/${name}/objects`,
	);
	expect(list.data.objects.length).toBe(3);

	const one = await objectOf(name, "2");
	expect(one.status).toBe(200);
	expect(one.data.properties.label.string).toBe("beta, with comma");

	const missing = await objectOf(name, "99");
	expect(missing.status).toBe(404);

	const sql = await call(mcp, "POST", "/fossantir/mcp", {
		jsonrpc: "2.0",
		id: 1,
		method: "tools/call",
		params: {
			name: "query_sql",
			arguments: { query: `select count(*) as n from "${name}"` },
		},
	});
	const text = sql.data.result.content[0].text as string;
	expect(JSON.parse(text).rows).toEqual([[3]]);

	const write = await apply("modify", name, {
		objectRid: `ri.phonograph2-objects.main.object.${name}.1`,
		label: "changed",
	});
	expect(write.status).toBe(400);
	expect(JSON.stringify(write.data)).toContain("virtual");
});

test("graphql object lookups and object lists read virtual datasets", async () => {
	const name = `gql_items_${suffix}`;
	const path = join(dir, "gql.db");
	const db = new Database(path);
	db.run("create table items (id integer primary key, label text)");
	db.run("insert into items values (1, 'one'), (2, 'two, too')");
	db.close();
	const connection: Connection = {
		rid: `ri.magritte..source.gql-${suffix}`,
		name: `gql-${suffix}`,
		type: "sqlite",
		config: { path },
		secretRef: null,
	};
	connections.push(connection);
	await registerVirtualDataset({
		connection,
		table: "main.items",
		datasetRid: `ri.foundry.main.dataset.${name}`,
		name,
		parent: folder,
	});
	const url = new URL("http://localhost/graphql-gateway/api/bulk");
	const response = await gateway.handle({
		url,
		path: url.pathname,
		method: "POST",
		req: new Request(url, { method: "POST" }),
		body: async () => ({
			operations: {
				lookup:
					"query Lookup($rid: RID!) { object(rid: $rid) { rid title _id } }",
				list: "query List($rid: RID!) { objectType(rid: $rid) { objects { values { rid title } } } }",
			},
			requests: [
				{
					hash: "lookup",
					variables: {
						rid: `ri.phonograph2-objects.main.object.${name}.2`,
					},
				},
				{
					hash: "list",
					variables: { rid: `ri.ontology.main.object-type.${name}` },
				},
			],
		}),
	});
	const results = ((await response?.text()) ?? "")
		.trim()
		.split("\n\n")
		.map((line) => JSON.parse(line.slice(5)));
	expect(results[0].data.object.title).toBe("two, too");
	expect(
		results[1].data.objectType.objects.values.map(
			(v: { title: string }) => v.title,
		),
	).toEqual(["one", "two, too"]);
});
