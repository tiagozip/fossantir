import { afterAll, expect, test } from "bun:test";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dataDir } from "../lib/store";
import service, { workbookBuildBridge } from "../services/vector";

const suffix = crypto.randomUUID().slice(0, 8);
const planted = join(dataDir, `workbook-sandbox-${suffix}.csv`);
const secret = join(dataDir, `workbook-secret-${suffix}.txt`);
const marker = `marker-${suffix}`;

afterAll(() => {
	rmSync(planted, { force: true });
	rmSync(secret, { force: true });
});

const call = async (user: CurrentUser, method: string, path: string, input?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const svc = path.startsWith("/ai-fde") ? workbookBuildBridge : service;
	const response = await userContext.run(user, () =>
		svc.handle({ method, path: url.pathname, url, req: new Request(url, { method }), body: async () => input }),
	);
	if (!response) throw new Error(`${method} ${path} unhandled`);
	return response.json();
};

test("workbook sql nodes cannot read or write files under the data directory", async () => {
	const created = await createUser({ username: `wb-sandbox-${suffix}`, isAdmin: false });
	const user: CurrentUser = { id: created.id, username: created.username, displayName: created.username, email: "", isAdmin: false };
	const workbook = await call(user, "POST", "/vector/api/workbooks", { name: `sandbox-${suffix}`, parentFolderRid: "ri.compass.main.folder.proj-demo" });
	const rid = workbook.workbook.rid as string;
	const branch = `/vector/api/workbooks/${rid}/branches/master`;
	const node = async (code: string, alias: string) =>
		(await call(user, "POST", `${branch}/logicNodes`, { spec: { type: "code", code: { language: "SQL", code, inputSpecs: {} } }, inputs: [], outputAlias: alias })).logicNode.id as string;
	const output = async (id: string) => (await call(user, "GET", `${branch}/logicNodes/${id}/buildOutputs?includeFoundryPreview=true`)).unredacted;
	writeFileSync(secret, marker);
	const reader = await node(`SELECT content FROM read_text('${secret}')`, "leak");
	const writer = await node(`COPY (SELECT 'owned' AS a) TO '${planted}'`, "plant");
	const fine = await node("SELECT 1 + 1 AS two", "fine");
	await call(user, "POST", `/ai-fde/api/workbooks/${rid}/branches/master/run-build`, { nodeIdsFilter: [reader, writer, fine] });
	const leaked = await output(reader);
	expect(JSON.stringify(leaked)).not.toContain(marker);
	expect(leaked.dataNodeOutput.preview.type).toBe("failed");
	expect(existsSync(planted)).toBe(false);
	const ok = await output(fine);
	expect(ok.dataNodeOutput.preview.table.rows).toEqual([["2"]]);
}, 120000);
