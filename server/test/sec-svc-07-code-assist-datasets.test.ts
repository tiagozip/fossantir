import { beforeAll, expect, test } from "bun:test";
import { claim, createOrganization, setOrganizationMembers } from "../lib/access";
import { fallbackUser, userContext } from "../lib/current-user";
import { branches, files, resources, schemas, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (method: string, path: string, input?: unknown) => {
	const url = new URL(`http://localhost/code-assist-proxy/api${path}`);
	const response = await dispatch(
		new Request(url, {
			method,
			headers: { "content-type": "application/json" },
			body: input === undefined ? undefined : JSON.stringify(input),
		}),
		url,
		url.pathname,
	);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

const insider = { ...fallbackUser, id: `assist-insider-${crypto.randomUUID()}`, isAdmin: false, roles: [] };
const outsider = { ...insider, id: `assist-outsider-${crypto.randomUUID()}` };

const padding = () =>
	Object.fromEntries(Array.from({ length: 520 }, (_, index) => [`ri.compass.main.folder.pad${index}`, 1]));

test("workspace dataset endpoints refuse datasets of other organizations even with padded bodies", async () => {
	const home = createOrganization(`assist-home-${crypto.randomUUID()}`);
	const away = createOrganization(`assist-away-${crypto.randomUUID()}`);
	setOrganizationMembers(home.rid, [insider.id]);
	setOrganizationMembers(away.rid, [outsider.id]);
	const datasetRid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	const now = new Date().toISOString();
	resources.push({ rid: datasetRid, name: "payroll", type: "dataset", parent: "ri.compass.main.folder.0", createdBy: insider.id, createdAt: now, updatedAt: now });
	claim(datasetRid, "dataset", insider);
	const transactionRid = `ri.foundry-catalog.main.transaction.${crypto.randomUUID()}`;
	branches.push({ id: "master", rid: `ri.foundry-catalog.main.branch.${crypto.randomUUID()}`, datasetRid, parentBranchId: null, createdAt: now });
	transactions.push({ rid: transactionRid, datasetRid, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: now, closedAt: now });
	const content = "id,salary\n1,987654\n";
	files.push({ path: "part-0.csv", datasetRid, transactionRid, sizeBytes: content.length, content });
	schemas.push({ datasetRid, branchId: "master", fields: [{ name: "id", type: "INTEGER", nullable: true }, { name: "salary", type: "INTEGER", nullable: true }] });
	const repositoryRid = `ri.stemma.main.repository.${crypto.randomUUID()}`;
	resources.push({ rid: repositoryRid, name: "private-repo", type: "code-repository", parent: "ri.compass.main.folder.0", createdBy: insider.id, createdAt: now, updatedAt: now });
	claim(repositoryRid, "code-repository", insider);
	await userContext.run(outsider, async () => {
		const stolen = await call("POST", "/workspaces", { ...padding(), repositoryRid });
		expect(stolen.status).not.toBe(200);
	});
	const workspace = await userContext.run(outsider, async () => (await call("POST", "/workspaces", { repositoryRid: null })).json());
	const base = `/workspaces/${workspace.workspaceRid}`;
	await userContext.run(outsider, async () => {
		for (const tail of ["json", "arrow", "arrow/metadata", "arrow/metadataV2"]) {
			const padded = await call("POST", `${base}/${tail}`, { ...padding(), arrowDatasetId: datasetRid });
			expect(padded.status).not.toBe(200);
			expect(await padded.text()).not.toContain("987654");
		}
		const file = await call("POST", `${base}/file-preview/get-file`, { ...padding(), datasetId: datasetRid, filePath: "part-0.csv" });
		expect(file.status).not.toBe(200);
		expect(await file.text()).not.toContain("987654");
		const aggregate = await call("POST", `${base}/json-aggregate`, { ...padding(), datasetId: datasetRid, aggregates: [{ type: "count" }] });
		expect(aggregate.status).not.toBe(200);
		const lsd = await call("POST", `${base}/compute-lsd/${datasetRid}`, { ...padding(), setDescription: {} });
		expect(lsd.status).not.toBe(200);
	});
	await userContext.run(insider, async () => {
		const own = await (await call("POST", "/workspaces", { repositoryRid: null })).json();
		const rows = await call("POST", `/workspaces/${own.workspaceRid}/json`, { arrowDatasetId: datasetRid });
		expect(rows.status).toBe(200);
		expect(JSON.stringify(await rows.json())).toContain("987654");
	});
});
