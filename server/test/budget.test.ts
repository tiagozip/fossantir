import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";
import { usageEvents } from "../services/usage-aggregator";

beforeAll(loadServices);

const call = async (path: string, input: unknown = {}) => {
	const url = new URL(`http://localhost/usage-aggregator/api${path}`);
	const response = await dispatch(new Request(url, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(input),
	}), url, url.pathname);
	expect(response).toBeDefined();
	return { status: response?.status, body: await response?.json() };
};

test("budget template lifecycle changes scoped instance limits", async () => {
	const enrollment = `enrollment-${crypto.randomUUID()}`;
	const created = await call(`/budget/enrollment/${enrollment}/template/create`, { name: "test", limit: 100, dimension: "FOUNDRY_COMPUTE" });
	expect(created.status).toBe(200);
	const rid = created.body.budgetTemplateRid;
	expect((await call(`/budget/enrollment/${enrollment}/template`)).body.budgetTemplates.map((t: { budgetTemplateRid: string }) => t.budgetTemplateRid)).toEqual([rid]);
	const instances = (await call(`/budget/enrollment/${enrollment}/instance`, { projectRid: "missing-project" })).body.budgetInstances;
	expect(instances).toHaveLength(1);
	expect(instances[0]).toMatchObject({ budgetTemplateRid: rid, limit: 100, consumed: 0, remaining: 100, exceeded: false });
	const consumed = usageEvents(0, Date.now()).filter((event) => event.dimension === "FOUNDRY_COMPUTE").reduce((sum, event) => sum + event.amount, 0);
	expect(consumed).toBeGreaterThan(0);
	const global = (await call(`/budget/enrollment/${enrollment}/instance`)).body.budgetInstances[0];
	expect(global.consumed).toBe(consumed);
	expect(global.remaining).toBe(100 - consumed);
	expect((await call(`/budget/enrollment/${enrollment}/template/${rid}/edit`, { limit: 200 })).body.limit).toBe(200);
	expect((await call(`/budget/enrollment/${enrollment}/instance`, { projectRid: "missing-project" })).body.budgetInstances[0].remaining).toBe(200);
	expect((await call(`/budget/enrollment/other/template/${rid}/edit`, { limit: 1 })).status).toBe(404);
	expect((await call(`/budget/enrollment/${enrollment}/template/${rid}/archive`)).body.archived).toBe(true);
	expect((await call(`/budget/enrollment/${enrollment}/template`)).body.budgetTemplates).toEqual([]);
	expect((await call(`/budget/enrollment/${enrollment}/instance`)).body.budgetInstances).toEqual([]);
	expect((await call(`/budget/enrollment/${enrollment}/template`, { includeArchived: true })).body.budgetTemplates[0].limit).toBe(200);
	expect((await call(`/budget/enrollment/${enrollment}/template`, { includeArchived: true })).body.budgetTemplates[0].budgetTemplateRid).toBe(rid);
	const stored = await kvGet<Array<{ budgetTemplateRid: string; enrollmentRid: string; limit: number; archived: boolean }>>("usage-aggregator", "budget-templates");
	expect(stored?.find((template) => template.budgetTemplateRid === rid)).toMatchObject({ enrollmentRid: enrollment, limit: 200, archived: true });
	expect((await call(`/budget/enrollment/${enrollment}/template/create`, { name: "invalid", limit: -1 })).status).toBe(400);
	expect((await call(`/budget/enrollment/${enrollment}/template/${rid}/edit`, { limit: -1 })).status).toBe(400);
	expect((await call(`/budget/enrollment/${enrollment}/template/missing/archive`)).status).toBe(404);
});

test("concurrent budget template creates preserve both templates", async () => {
	const enrollment = `enrollment-${crypto.randomUUID()}`;
	const created = await Promise.all(["FOUNDRY_COMPUTE", "FOUNDRY_STORAGE"].map((dimension) => call(`/budget/enrollment/${enrollment}/template/create`, { name: dimension, limit: 50, dimension })));
	expect(created.map((r) => r.status)).toEqual([200, 200]);
	expect((await call(`/budget/enrollment/${enrollment}/template`)).body.budgetTemplates).toHaveLength(2);
});
