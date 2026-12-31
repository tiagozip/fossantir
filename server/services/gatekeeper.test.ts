import { expect, test } from "bun:test";
import { asCurrent, createUser } from "../lib/accounts";
import { userContext } from "../lib/current-user";
import { now, resources } from "../lib/store";
import { operationsForResource, resolvePrincipal } from "./gatekeeper";
import gatekeeper from "./gatekeeper";

const call = async (path: string, method = "GET") => {
	const url = new URL(`http://localhost/multipass/api/authz${path}`);
	const response = await gatekeeper.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => ({}),
	});
	return response as Response;
};

const asUser = <T>(fn: () => Promise<T>) =>
	createUser({
		username: `gatekeeper-test-${crypto.randomUUID().slice(0, 8)}`,
	}).then((user) => userContext.run(asCurrent(user), fn));

test("operationsForResource grants app-specific operations alongside compass ones", async () => {
	await asUser(async () => {
		const rid = `ri.report.main.report.${crypto.randomUUID()}`;
		const ts = now();
		resources.push({
			rid,
			name: "A report",
			type: "report",
			parent: null,
			createdBy: (await resolvePrincipal()).id,
			createdAt: ts,
			updatedAt: ts,
		});
		const ops = operationsForResource(rid, await resolvePrincipal());
		expect(ops).toContain("report:view");
		expect(ops).toContain("report:edit");
		expect(ops).toContain("vector:view");
		expect(ops).toContain("vector:edit");
		expect(ops).toContain("notepad:manage");
		expect(ops).toContain("compass:manage");
	});
});

test("GET /operations/{resource} includes the owner's app-specific operations", async () => {
	await asUser(async () => {
		const rid = `ri.report.main.report.${crypto.randomUUID()}`;
		const ts = now();
		resources.push({
			rid,
			name: "A report",
			type: "report",
			parent: null,
			createdBy: (await resolvePrincipal()).id,
			createdAt: ts,
			updatedAt: ts,
		});
		const response = await call(`/operations/${encodeURIComponent(rid)}`);
		const ops = (await response.json()) as string[];
		expect(ops).toContain("report:view");
		expect(ops).toContain("report:edit");
	});
});
