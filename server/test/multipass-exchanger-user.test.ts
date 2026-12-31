import { expect, test } from "bun:test";
import { pg } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import service from "../services/ai-fde";
import imports from "../services/gotham-artifact-import";

const call = async (path: string) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await service.handle({ req: new Request(url), url, path: url.pathname, method: "GET", body: async () => undefined });
	if (!response) throw new Error(`unhandled ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("admin status follows persisted user changes", async () => {
	const id = crypto.randomUUID();
	await pg`insert into users (id, username, is_admin) values (${id}, ${id}, false)`;
	try {
		await userContext.run({ ...fallbackUser, id, isAdmin: false }, async () => {
			expect(await call("/user/is-admin")).toBe(false);
			await pg`update users set is_admin = true where id = ${id}`;
			expect(await call("/user/is-admin")).toBe(true);
			await pg`update users set is_admin = false where id = ${id}`;
			expect(await call("/user/is-admin")).toBe(false);
		});
	} finally {
		await pg`delete from users where id = ${id}`;
	}
});

test("systems reflect configured artifact imports and deduplicate system IDs", async () => {
	const id = `local-${crypto.randomUUID()}`;
	const create = async () => {
		const url = new URL("http://localhost/ai-fde/api/artifact-import/create");
		const response = await imports.handle({ req: new Request(url, { method: "PUT" }), url, path: url.pathname, method: "PUT", body: async () => ({ foundryNamespaceRid: "ri.namespace.local", gothamNamespaceRid: "ri.namespace.remote", mpxSystemId: id }) });
		if (!response) throw new Error("artifact import was not handled");
		expect(response.status).toBe(200);
		return response.json();
	};
	expect((await call("/user/systems")).systems).not.toHaveProperty(id);
	const first = await create();
	const second = await create();
	try {
		expect((await call("/user/systems")).systems[id]).toEqual({ systemName: id });
		await pg`delete from kv where namespace = 'gotham-artifact-import' and key = ${first.artifactImportRid}`;
		expect((await call("/user/systems")).systems[id]).toEqual({ systemName: id });
	} finally {
		await pg`delete from kv where namespace = 'gotham-artifact-import' and key in (${first.artifactImportRid}, ${second.artifactImportRid})`;
	}
	expect((await call("/user/systems")).systems).not.toHaveProperty(id);
});
