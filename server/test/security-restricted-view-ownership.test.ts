import { expect, test } from "bun:test";
import { registerExtraSeed } from "../lib/seed-extra";
import { type CurrentUser, fallbackUser, userContext } from "../lib/current-user";
import { policyOf } from "../lib/rlp-eval";
import { byRid } from "../lib/store";
import restrictedView from "../services/restricted-view";
import rowLevelPolicy from "../services/row-level-policy-service-api";

registerExtraSeed();

const customers = "ri.foundry.main.dataset.customers";

const userOf = (id: string): CurrentUser => ({ ...fallbackUser, id, username: id, displayName: id, isAdmin: false, roles: [], directRoles: [], inheritedRoles: [] });

const call = async (service: { handle: (ctx: never) => Promise<Response | undefined> }, path: string, method: string, body?: unknown) => {
	const url = new URL(path, "http://localhost");
	const response = await service.handle({ url, path: url.pathname, method, req: new Request(url, { method }), body: async () => body ?? {} } as never);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

const strict = {
	condition: { type: "comparison", comparison: { left: { type: "property", property: "country" }, operator: "EQUAL", right: { type: "constant", constant: "none" } } },
};
const open = { condition: { type: "true", true: {} }, rules: [{ condition: { type: "true", true: {} }, result: "ALLOW" }] };

const rowApi = "/row-level-policy-service/api/restricted-view";

test("an ordinary user cannot rewrite the policy or markings of a restricted view they did not create", async () => {
	const owner = userOf(`owner-${crypto.randomUUID()}`);
	const attacker = userOf(`attacker-${crypto.randomUUID()}`);
	const created = await userContext.run(owner, () => call(rowLevelPolicy, `${rowApi}/create`, "POST", { datasetRid: customers, name: "mine" }));
	expect(created.status).toBe(200);
	const rid = (await created.json()).restrictedViewRid as string;
	expect(byRid(rid)?.createdBy).toBe(owner.id);
	const { attachPolicy } = await import("../lib/rlp-eval");
	attachPolicy(rid, "gps:view", strict);

	const rebase = await userContext.run(attacker, () => call(rowLevelPolicy, `${rowApi}/views/${rid}/branch/rebase`, "POST", { sourceBranch: "master", policies: { "gps:view": open }, assumedMarkings: ["x"] }));
	expect(rebase.status).toBe(403);
	const update = await userContext.run(attacker, () => call(rowLevelPolicy, `${rowApi}/views/${rid}`, "PUT", { assumedMarkings: ["x"], isSevered: true }));
	expect(update.status).toBe(403);
	const markings = await userContext.run(attacker, () => call(rowLevelPolicy, `${rowApi}/views/${rid}/updated-assumed-markings`, "POST", { assumedMarkings: ["x"] }));
	expect(markings.status).toBe(403);
	const direct = await userContext.run(attacker, () => call(restrictedView, `/restricted-view/views/${rid}/branch/rebase`, "POST", { sourceBranch: "master", policies: { "gps:view": open } }));
	expect(direct.status).toBe(403);
	expect(policyOf(rid, "gps:view")).toEqual(strict);

	const own = await userContext.run(owner, () => call(rowLevelPolicy, `${rowApi}/views/${rid}/updated-assumed-markings`, "POST", { assumedMarkings: [] }));
	expect(own.status).toBe(204);
});

test("a user restricted by a dataset row policy cannot read every row through a fresh restricted view", async () => {
	const { attachPolicy, clearPolicies } = await import("../lib/rlp-eval");
	attachPolicy(customers, "gps:view", strict);
	try {
		const attacker = userOf(`viewer-${crypto.randomUUID()}`);
		const created = await userContext.run(attacker, () => call(rowLevelPolicy, `${rowApi}/create`, "POST", { datasetRid: customers, name: "wide open" }));
		const rid = (await created.json()).restrictedViewRid as string;
		const preview = await userContext.run(attacker, () => call(rowLevelPolicy, `${rowApi}/views/${rid}/preview`, "POST", { limit: 100 }));
		expect(preview.status).toBe(200);
		expect((await preview.json()).rows).toEqual([]);
		clearPolicies(customers);
		const unrestricted = await userContext.run(attacker, () => call(rowLevelPolicy, `${rowApi}/views/${rid}/preview`, "POST", { limit: 100 }));
		expect((await unrestricted.json()).rows.length).toBeGreaterThan(0);
	} finally {
		clearPolicies(customers);
	}
});
