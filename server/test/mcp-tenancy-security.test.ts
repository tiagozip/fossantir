import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser, insertToken, sha256 } from "../lib/accounts";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import {
	branches,
	files,
	resources,
	schemas,
	transactions,
} from "../lib/store";
import { dispatch, loadServices } from "../router";
import mcpServiceApi from "../services/mcp-service-api";

const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;

const suffix = crypto.randomUUID().slice(0, 8);
const datasetName = `mcpsecret${suffix}`;
const datasetRid = `ri.foundry.main.dataset.mcp-${suffix}`;
const projectRid = `ri.compass.main.folder.mcp-${suffix}`;
const secret = `top-secret-value-${suffix}`;

let owner: CurrentUser;
let attacker: CurrentUser;
let attackerToken = "";
let viewerToken = "";

const as = (u: { id: string; username: string }): CurrentUser => ({
	id: u.id,
	username: u.username,
	displayName: u.username,
	email: "",
	isAdmin: false,
});

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
	const ownerUser = await createUser({ username: `mcp-owner-${suffix}` });
	const attackerUser = await createUser({ username: `mcp-attacker-${suffix}` });
	owner = as(ownerUser);
	attacker = as(attackerUser);
	const orgOwner = createOrganization(`mcp-org-owner-${suffix}`);
	const orgAttacker = createOrganization(`mcp-org-attacker-${suffix}`);
	const viewerUser = await createUser({ username: `mcp-viewer-${suffix}` });
	setOrganizationMembers(orgOwner.rid, [ownerUser.id, viewerUser.id]);
	viewerToken = `mcp.viewer.${crypto.randomUUID()}`;
	await insertToken({
		id: crypto.randomUUID(),
		userId: viewerUser.id,
		name: "mcp viewer",
		description: "",
		hash: sha256(viewerToken),
		clientId: "mcp-tenancy",
		state: "ENABLED",
		expiresAt: Date.now() + 3_600_000,
	});
	setOrganizationMembers(orgAttacker.rid, [attackerUser.id]);
	const now = new Date().toISOString();
	resources.push({
		rid: projectRid,
		name: `secret-project-${suffix}`,
		type: "compass-project",
		parent: "ri.compass.main.folder.0",
		createdBy: ownerUser.id,
		createdAt: now,
		updatedAt: now,
	});
	resources.push({
		rid: datasetRid,
		name: datasetName,
		type: "dataset",
		parent: projectRid,
		createdBy: ownerUser.id,
		createdAt: now,
		updatedAt: now,
		description: `classified pipeline ${suffix}`,
	});
	branches.push({
		id: "master",
		rid: `ri.foundry-catalog.main.branch.mcp-${suffix}`,
		datasetRid,
		parentBranchId: null,
		createdAt: now,
	});
	const txnRid = `ri.foundry-catalog.main.transaction.mcp-${suffix}`;
	transactions.push({
		rid: txnRid,
		datasetRid,
		branchId: "master",
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: now,
		closedAt: now,
	});
	const content = `id,secret\n1,${secret}\n`;
	files.push({
		path: "part-0.csv",
		datasetRid,
		transactionRid: txnRid,
		sizeBytes: content.length,
		content,
	});
	schemas.push({
		datasetRid,
		branchId: "master",
		fields: [
			{ name: "id", type: "INTEGER", nullable: true },
			{ name: "secret", type: "STRING", nullable: true },
		],
	});
	state.roleGrants[projectRid] = [
		{ role: "compass:manage", principal: { type: "USER", id: ownerUser.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewerUser.id } },
	];
	attackerToken = `mcp.tenancy.${crypto.randomUUID()}`;
	await insertToken({
		id: crypto.randomUUID(),
		userId: attackerUser.id,
		name: "mcp tenancy",
		description: "",
		hash: sha256(attackerToken),
		clientId: "mcp-tenancy",
		state: "ENABLED",
		expiresAt: Date.now() + 3_600_000,
	});
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

const call = async (user: CurrentUser, path: string, body: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});
	const response = await userContext.run(user, () =>
		dispatch(req, url, url.pathname),
	);
	if (!response) throw new Error(`unhandled ${path}`);
	return response;
};

const text = async (response: Response) => JSON.stringify(await response.json());

test("the owner still reads its own dataset through /fossantir/mcp", async () => {
	const schema = await call(owner, "/fossantir/mcp", {
		jsonrpc: "2.0",
		id: 1,
		method: "tools/call",
		params: { name: "get_dataset_schema", arguments: { dataset: datasetName } },
	});
	expect(await text(schema)).toContain("secret");
});

test("/fossantir/mcp hides another organization's datasets from a non-member", async () => {
	const list = await call(attacker, "/fossantir/mcp", {
		jsonrpc: "2.0",
		id: 1,
		method: "tools/call",
		params: { name: "list_datasets", arguments: {} },
	});
	const listed = await text(list);
	expect(listed).not.toContain(datasetRid);
	expect(listed).not.toContain(secret);

	const search = await call(attacker, "/fossantir/mcp", {
		jsonrpc: "2.0",
		id: 2,
		method: "tools/call",
		params: { name: "search_resources", arguments: { query: "classified" } },
	});
	expect(await text(search)).not.toContain(datasetRid);

	const byName = await call(attacker, "/fossantir/mcp", {
		jsonrpc: "2.0",
		id: 3,
		method: "tools/call",
		params: {
			name: "get_dataset_schema",
			arguments: { dataset: datasetName },
		},
	});
	expect(await text(byName)).not.toContain(secret);

	const byRid = await call(attacker, "/fossantir/mcp", {
		jsonrpc: "2.0",
		id: 4,
		method: "tools/call",
		params: { name: "get_dataset_schema", arguments: { dataset: datasetRid } },
	});
	expect(await text(byRid)).not.toContain("secret");
});

const mcpApi = async (
	body: unknown,
	headers: Record<string, string> = {},
	token = attackerToken,
) => {
	const url = new URL("http://localhost/mcp/api");
	const req = new Request(url, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			accept: "application/json",
			authorization: `Bearer ${token}`,
			...headers,
		},
		body: JSON.stringify(body),
	});
	const response = await userContext.run(owner, () =>
		mcpServiceApi.handle({
			req,
			url,
			path: url.pathname,
			method: "POST",
			body: async () => body,
		}),
	);
	if (!response) throw new Error("mcp/api not handled");
	return response;
};

test("the ontology MCP runtime hides a foreign organization's data", async () => {
	const init = await mcpApi({
		jsonrpc: "2.0",
		id: 1,
		method: "initialize",
		params: {
			protocolVersion: "2025-03-26",
			capabilities: {},
			clientInfo: { name: "t", version: "1" },
		},
	});
	const sessionId = init.headers.get("mcp-session-id") ?? "";
	expect(sessionId).toMatch(/^[0-9a-f-]{36}$/);

	const listed = await mcpApi(
		{ jsonrpc: "2.0", id: 2, method: "resources/list", params: {} },
		{ "mcp-session-id": sessionId },
	);
	expect(await text(listed)).not.toContain(datasetName);

	const tools = await mcpApi(
		{ jsonrpc: "2.0", id: 3, method: "tools/list", params: {} },
		{ "mcp-session-id": sessionId },
	);
	expect(await text(tools)).not.toContain(datasetName);

	const read = await mcpApi(
		{
			jsonrpc: "2.0",
			id: 4,
			method: "resources/read",
			params: { uri: `fossantir://datasets/${datasetName}` },
		},
		{ "mcp-session-id": sessionId },
	);
	expect(await text(read)).not.toContain(secret);

	const runSql = await mcpApi(
		{
			jsonrpc: "2.0",
			id: 5,
			method: "tools/call",
			params: {
				name: "run_sql",
				arguments: { dataset: datasetRid, query: "select * from dataset" },
			},
		},
		{ "mcp-session-id": sessionId },
	);
	expect(await text(runSql)).not.toContain(secret);

	const query = await mcpApi(
		{
			jsonrpc: "2.0",
			id: 6,
			method: "tools/call",
			params: { name: `query_${datasetName}`, arguments: {} },
		},
		{ "mcp-session-id": sessionId },
	);
	expect(await text(query)).not.toContain(secret);
});

test("the ontology MCP runtime refuses action writes from a viewer", async () => {
	const init = await mcpApi(
		{
			jsonrpc: "2.0",
			id: 1,
			method: "initialize",
			params: {
				protocolVersion: "2025-03-26",
				capabilities: {},
				clientInfo: { name: "t", version: "1" },
			},
		},
		{},
		viewerToken,
	);
	const sessionId = init.headers.get("mcp-session-id") ?? "";
	const read = await mcpApi(
		{
			jsonrpc: "2.0",
			id: 2,
			method: "tools/call",
			params: { name: `query_${datasetName}`, arguments: {} },
		},
		{ "mcp-session-id": sessionId },
		viewerToken,
	);
	expect(await text(read)).toContain(secret);
	const write = await mcpApi(
		{
			jsonrpc: "2.0",
			id: 3,
			method: "tools/call",
			params: {
				name: `action_create-${datasetName}`,
				arguments: { id: 99, secret: "planted" },
			},
		},
		{ "mcp-session-id": sessionId },
		viewerToken,
	);
	const body = (await write.json()) as { result?: { isError?: boolean } };
	expect(body.result?.isError).toBe(true);
	expect(JSON.stringify(body)).toContain("denied");
});
