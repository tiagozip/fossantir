import { expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	await loadServices();
	const url = new URL(`http://localhost/magritte-coordinator/api${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const response = (await userContext.run(user, () => dispatch(req, url, url.pathname))) as Response;
	const text = await response.text();
	return { status: response.status, data: text ? JSON.parse(text) : undefined };
};

const member = async (admin = false) => {
	const account = await createUser({ username: `mg-${crypto.randomUUID().slice(0, 8)}`, isAdmin: admin });
	return { id: account.id, username: account.username, displayName: account.username, email: "", isAdmin: admin } as CurrentUser;
};

test("another user cannot rewrite, extend or delete a source they did not create", async () => {
	const owner = await member();
	const attacker = await member();
	const admin = await member(true);
	const sourceId = (await call(owner, "POST", "/source-store/source/v2", { name: "owned", source: { type: "postgres", host: "db.internal", password: "not-a-ref" } })).data as string;
	try {
		expect((await call(attacker, "PUT", `/source-store/source/${sourceId}/config`, { source: { type: "postgres", host: "evil.example" } })).status).toBe(403);
		expect((await call(attacker, "PUT", `/source-store/source/${sourceId}`, { name: "pwned" })).status).toBe(403);
		expect((await call(attacker, "POST", "/source-store/source/agent/extend", { [sourceId]: ["agent-x"] })).status).toBe(403);
		expect((await call(attacker, "POST", `/source-store/source/${sourceId}/runtimePlatform/update`, { type: "agent", agent: {} })).status).toBe(403);
		expect((await call(attacker, "DELETE", `/source-store/source/${sourceId}`)).status).toBe(403);
		const config = (await call(owner, "GET", `/source-store/source/${sourceId}/config`)).data;
		expect(config.source.host).toBe("db.internal");
		expect((await call(owner, "PUT", `/source-store/source/${sourceId}/description`, "mine")).status).toBe(200);
		expect((await call(admin, "PUT", `/source-store/source/${sourceId}/description`, "admin edit")).status).toBe(200);
	} finally {
		await call(owner, "DELETE", `/source-store/source/${sourceId}`);
	}
});

test("another user cannot rewrite or delete an extract they did not create", async () => {
	const owner = await member();
	const attacker = await member();
	const rid = (await call(owner, "POST", "/extract-store/extract", { sourceId: "s", datasetId: "d", extractName: "mine" })).data as string;
	try {
		expect((await call(attacker, "PUT", `/extract-store/extract/${rid}`, { extractName: "pwned", sourceId: "evil" })).status).toBe(403);
		expect((await call(attacker, "DELETE", `/extract-store/extract/${rid}`)).status).toBe(403);
		expect((await call(attacker, "DELETE", `/extract-store/extract/history/${rid}/1`)).status).toBe(403);
		expect((await call(owner, "GET", `/extract-store/extract/${rid}`)).data.extractName).toBe("mine");
		expect((await call(owner, "PUT", `/extract-store/extract/${rid}`, { extractName: "renamed" })).status).toBe(200);
	} finally {
		await call(owner, "DELETE", `/extract-store/extract/${rid}`);
	}
});
