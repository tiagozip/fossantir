import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (method: string, path: string, body?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	const res = await dispatch(req, url, url.pathname);
	if (!res) throw new Error(`unhandled: ${method} ${path}`);
	return res;
};

test("PolicyService persists branch policies across both representations and isolates batch locators", async () => {
	const repositoryRid = `ri.stemma.main.repository.${crypto.randomUUID()}`;
	const branch = "feature/owners";
	const path = `/stemma-pull-request/api/policy/${repositoryRid}/${encodeURIComponent(branch)}`;
	const jsonPath = `/stemma-pull-request/api/policy/${repositoryRid}/${encodeURIComponent(branch)}/json`;
	expect(await (await call("GET", path)).json()).toEqual({});
	expect((await call("PUT", jsonPath, [])).status).toBe(400);
	const policy = { requireApproval: true, requiredChecks: ["checks"] };
	expect((await call("PUT", path, policy)).status).toBe(204);
	expect(await (await call("GET", path)).json()).toEqual(policy);
	expect(await (await call("GET", jsonPath)).json()).toEqual(policy);
	const next = { requireApproval: false, requiredChecks: ["security"] };
	expect((await call("PUT", jsonPath, next)).status).toBe(204);
	expect(await (await call("GET", jsonPath)).json()).toEqual(next);
	expect(await (await call("GET", path)).json()).toEqual(next);
	const otherRepositoryRid = `${repositoryRid}-other`;
	expect(await (await call("GET", `/stemma-pull-request/api/policy/${otherRepositoryRid}/${encodeURIComponent(branch)}/json`)).json()).toEqual({});
	expect(await kvGet("stemma-branch-policy", JSON.stringify([repositoryRid, branch]))).toEqual(next);
	const batch = await call("POST", "/stemma-pull-request/api/policy/json/batch", {
		requests: [{ repositoryRid, branch }, { repositoryRid, branch: "dev" }],
	});
	expect(batch.status).toBe(200);
	expect(await batch.json()).toEqual([
		{ repositoryRid, branch, policy: next },
		{ repositoryRid, branch: "dev", policy: {} },
	]);
	expect((await call("POST", "/stemma-pull-request/api/policy/json/batch", { requests: [{ repositoryRid }] })).status).toBe(400);
	const independent = { requireApproval: true, requiredChecks: ["owners"] };
	expect((await call("PUT", `/stemma-pull-request/api/policy/${repositoryRid}/dev/json`, independent)).status).toBe(204);
	expect(await (await call("POST", "/stemma-pull-request/api/policy/json/batch", [{ repositoryRid, branch }, { repositoryRid, branch: "dev" }])).json()).toEqual([
		{ repositoryRid, branch, policy: next },
		{ repositoryRid, branch: "dev", policy: independent },
	]);
});

test("PolicyService task lifecycle enforces versions and shares persisted approval policies", async () => {
	const resource = `ri.compass.main.folder.${crypto.randomUUID()}`;
	const create = await call("POST", "/approvals/api/policy/task/create", {
		name: "original",
		subtaskType: "compass:request-access-to-resource",
		contextParam: { param: "resourceRid", values: [resource] },
	});
	expect(create.status).toBe(200);
	const created = await create.json();
	expect(created.policyRid).toStartWith("ri.approvals.main.task-policy.");
	expect(created.version).toBe(1);
	expect((await (await call("GET", `/approvals/api/policy/task/${created.policyRid}`)).json()).name).toBe("original");
	expect((await call("GET", `/approvals/api/policy/task/${created.policyRid}-missing`)).status).toBe(404);
	const onResource = await (await call("GET", `/approvals/api/policy/task/resource/${resource}`)).json();
	expect(onResource.map((v: { policyRid: string }) => v.policyRid)).toEqual([created.policyRid]);
	expect(await (await call("GET", `/approvals/api/policy/task/resource/${resource}-other`)).json()).toEqual([]);
	const updated = await call("POST", `/approvals/api/policy/task/update/${created.policyRid}?policyVersion=1`, { name: "new" });
	expect(updated.status).toBe(200);
	expect(await updated.json()).toMatchObject({ name: "new", version: 2 });
	const stale = await call("POST", `/approvals/api/policy/task/update/${created.policyRid}?policyVersion=1`, { name: "stale" });
	expect(stale.status).toBe(409);
	expect((await (await call("GET", `/approvals/api/policy/task/${created.policyRid}`)).json()).name).toBe("new");
	const bulk = await call("POST", "/approvals/api/policy/tasks/update", { updates: [{ policyRid: created.policyRid, name: "bulk" }] });
	expect(bulk.status).toBe(200);
	expect(await bulk.json()).toMatchObject([{ name: "bulk", version: 3 }]);
	const relocatedResource = `${resource}-relocated`;
	const second = await (await call("POST", "/approvals/api/policy/task/create", {
		name: "relocatable", contextParam: { param: "resourceRid", values: [resource] },
	})).json();
	const relocated = await call("POST", "/approvals/api/policy/tasks/update", {
		updates: [{ policyRid: second.policyRid, name: "relocated", contextParamFilterUpdate: { values: [relocatedResource] } }],
	});
	expect(relocated.status).toBe(200);
	expect(await relocated.json()).toMatchObject([{ policyRid: second.policyRid, version: 2, contextParam: { values: [relocatedResource] } }]);
	expect(await (await call("GET", `/approvals/api/policy/task/resource/${resource}`)).json()).toMatchObject([{ policyRid: created.policyRid }]);
	expect(await (await call("GET", `/approvals/api/policy/task/resource/${relocatedResource}`)).json()).toMatchObject([{ policyRid: second.policyRid, name: "relocated" }]);
	expect((await kvGet<Record<string, unknown>>("approvals", "policies"))?.[second.policyRid]).toMatchObject({ version: 2, contextParam: { values: [relocatedResource] } });
	expect((await call("DELETE", `/approvals/api/policy/task/delete/${created.policyRid}`)).status).toBe(204);
	expect(await (await call("GET", `/approvals/api/policy/task/resource/${resource}`)).json()).toEqual([]);
	expect(await (await call("GET", `/approvals/api/policy/task/resource/${resource}?includeInactive=true`)).json()).toMatchObject([{ policyRid: created.policyRid, active: false }]);
	expect(await (await call("GET", `/approvals/api/policy/task/${created.policyRid}`)).json()).toMatchObject({ name: "bulk", active: false, version: 4 });
	const stored = await kvGet<Record<string, unknown>>("approvals", "policies");
	expect(stored?.[created.policyRid]).toMatchObject({ name: "bulk", active: false, version: 4 });
	expect((await call("POST", `/approvals/api/policy/task/update/${created.policyRid}?policyVersion=4`, { name: "revived" })).status).toBe(409);
	expect((await kvGet<Record<string, unknown>>("approvals", "policies"))?.[created.policyRid]).toMatchObject({ name: "bulk", active: false, version: 4 });
});
