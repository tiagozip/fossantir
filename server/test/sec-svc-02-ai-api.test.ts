import { beforeAll, expect, test } from "bun:test";
import { pg } from "../db";
import { addMember, createGroup, createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { branches, files, type Resource, resources, transactions } from "../lib/store";
import aiApi from "../services/ai-api";
import fossantirAi from "../services/fossantir-ai";
import markings from "../services/markings";

const prefix = "/fossantir/api/ai";
const stamp = new Date().toISOString();
const suffix = crypto.randomUUID().slice(0, 8);
const secretRid = `ri.foundry.main.dataset.aiapi-secret-${suffix}`;
const openRid = `ri.foundry.main.dataset.aiapi-open-${suffix}`;
const secretName = `payroll_${suffix}`;
const openName = `lunch_${suffix}`;

const call = async (method: string, path: string, payload: unknown = {}) => {
	const url = new URL(`http://localhost${prefix}${path}`);
	const response = await aiApi.handle({
		url,
		path: url.pathname,
		method,
		req: new Request(url, { method }),
		body: async () => payload,
	});
	const text = response ? await response.text() : "";
	return { status: response?.status, text };
};

const as =
	(user: CurrentUser) =>
	<T>(run: () => Promise<T>) =>
		userContext.run(user, run);

const person = (id: string, username: string): CurrentUser => ({ id, username, displayName: username, email: `${username}@example.com`, isAdmin: false });

let outsider: CurrentUser;
let insider: CurrentUser;

const dataset = (rid: string, name: string, parent: string | null, markingIds?: string[]): Resource => ({
	rid,
	name,
	type: "dataset",
	parent,
	createdBy: "test",
	createdAt: stamp,
	updatedAt: stamp,
	markings: markingIds,
});

beforeAll(async () => {
	await pg`delete from kv where namespace = 'multipass-markings'`;
	const [a, b] = await Promise.all([createUser({ username: `aiapi-out-${suffix}` }), createUser({ username: `aiapi-in-${suffix}` })]);
	outsider = person(a.id, a.username);
	insider = person(b.id, b.username);
	const group = await createGroup(`aiapi-readers-${suffix}`);
	await addMember(group.id, insider.id);
	const markingsBase = "/multipass/api/authz/markings";
	const post = async (path: string, payload: unknown) => {
		const url = new URL(`http://localhost${path}`);
		const response = await markings.handle({ url, path, method: "POST", req: new Request(url, { method: "POST" }), body: async () => payload });
		return (await response?.json()) as any;
	};
	const category = await post(`${markingsBase}/categories/v2`, { displayName: `Sensitivity-${suffix}` });
	const marking = await post(`${markingsBase}/categories/${category.category.id}/markings/v2`, { displayName: "Payroll", principalIdsToGrant: [group.id] });
	resources.push(dataset(secretRid, secretName, null, [marking.marking.id]), dataset(openRid, openName, null));
	for (const [rid, content] of [
		[secretRid, "employee,salary\nalice,987654\n"],
		[openRid, "dish\npasta\n"],
	]) {
		branches.push({ id: "master", rid: `${rid}.master`, datasetRid: rid, parentBranchId: null, createdAt: stamp });
		transactions.push({ rid: `${rid}.txn`, datasetRid: rid, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: stamp, closedAt: stamp });
		files.push({ path: "data.csv", datasetRid: rid, transactionRid: `${rid}.txn`, sizeBytes: content.length, content });
	}
});

test("query by dataset name does not return a dataset the caller has no marking for", async () => {
	const res = await as(outsider)(() => call("POST", "/query", { sql: `select * from ${secretName}` }));
	expect(res.text).not.toContain("987654");
	expect(res.status).toBe(403);
});

test("query by rid does not return a dataset the caller has no marking for", async () => {
	const res = await as(outsider)(() => call("POST", "/query", { sql: `select * from \`${secretRid}\`` }));
	expect(res.text).not.toContain("987654");
	expect(res.status).toBe(403);
});

test("dataset detail does not leak sample rows", async () => {
	const res = await as(outsider)(() => call("GET", `/datasets/${secretRid}`));
	expect(res.text).not.toContain("987654");
	expect([403, 404]).toContain(res.status);
});

test("dataset listing hides datasets the caller cannot read", async () => {
	const res = await as(outsider)(() => call("GET", "/datasets"));
	expect(res.status).toBe(200);
	expect(res.text).not.toContain(secretRid);
	expect(res.text).toContain(openRid);
});

test("search hides resources the caller cannot discover", async () => {
	const res = await as(outsider)(() => call("POST", "/search", { q: secretName }));
	expect(res.text).not.toContain(secretRid);
});

test("a caller holding the marking still reads the dataset", async () => {
	const query = await as(insider)(() => call("POST", "/query", { sql: `select * from ${secretName}` }));
	expect(query.status).toBe(200);
	expect(query.text).toContain("987654");
	const detail = await as(insider)(() => call("GET", `/datasets/${secretRid}`));
	expect(detail.status).toBe(200);
	const list = await as(insider)(() => call("GET", "/datasets"));
	expect(list.text).toContain(secretRid);
});

test("an unmarked dataset stays readable by anyone", async () => {
	const res = await as(outsider)(() => call("POST", "/query", { sql: `select * from ${openName}` }));
	expect(res.status).toBe(200);
	expect(res.text).toContain("pasta");
});

const callAi = async (method: string, path: string, payload: unknown = {}) => {
	const url = new URL(`http://localhost${prefix}${path}`);
	const response = await fossantirAi.handle({
		url,
		path: url.pathname,
		method,
		req: new Request(url, { method }),
		body: async () => payload,
	});
	return { status: response?.status, text: response ? await response.text() : "" };
};

test("the sibling sql endpoint does not load datasets the caller cannot read", async () => {
	const res = await as(outsider)(() => callAi("POST", "/sql", { query: `select * from ${secretName}` }));
	expect(res.text).not.toContain("987654");
	const open = await as(outsider)(() => callAi("POST", "/sql", { query: `select * from ${openName}` }));
	expect(open.text).toContain("pasta");
});

test("the sibling catalog hides datasets the caller cannot read", async () => {
	const res = await as(outsider)(() => callAi("GET", "/catalog"));
	expect(res.text).not.toContain(secretRid);
	expect(res.text).toContain(openRid);
});

test("the sibling sql endpoint still serves a caller holding the marking", async () => {
	const res = await as(insider)(() => callAi("POST", "/sql", { query: `select * from ${secretName}` }));
	expect(res.status).toBe(200);
	expect(res.text).toContain("987654");
});
