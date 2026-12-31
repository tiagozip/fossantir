import { beforeAll, expect, test } from "bun:test";
import { pg } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

beforeAll(async () => {
	await loadServices();
});
const call = async (method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost/control-panel/api${path}`);
	const res = await dispatch(
		new Request(url, {
			method,
			headers: { "content-type": "application/json" },
			body: value === undefined ? undefined : JSON.stringify(value),
		}),
		url,
		url.pathname,
	);
	if (!res) throw Error(`unhandled ${method} ${path}`);
	return { status: res.status, value: await res.json() };
};

test("domain registration, aliases, migration and deletion persist", async () => {
	const name = `ops-${crypto.randomUUID().slice(0, 8)}.localhost`;
	expect(
		(await call("GET", "/domain/palantir-root-domain-names")).value,
	).toContain("localhost");
	expect(
		(await call("GET", "/domain/environment-base-domain-names")).value,
	).toContain("localhost");
	expect(
		(await call("PUT", `/domain/${name}/can-create`, { aliases: [] })).value,
	).toBe("AVAILABLE");
	expect(
		(await call("PUT", "/domain/invalid.test/can-create", { aliases: [] }))
			.value,
	).toBe("UNSUPPORTED_PARENT_DOMAIN");
	expect(
		(await call("POST", `/domain/${name}`, { aliases: ["FIRST"] })).value
			.aliases,
	).toEqual(["FIRST"]);
	expect((await call("GET", `/domain/${name}`)).value.name).toBe(name);
	await userContext.run({ ...fallbackUser, isAdmin: false }, async () => {
		expect((await call("DELETE", `/domain/${name}`)).status).toBe(403);
		expect((await call("PUT", `/domain/${name}`, { aliases: ["BLOCKED"] })).status).toBe(403);
	});
	expect((await call("GET", `/domain/${name}`)).value.aliases).toEqual(["FIRST"]);
	expect(
		(await call("PUT", `/domain/${name}/can-create`, { aliases: [] })).value,
	).toBe("ALREADY_EXISTS");
	expect(
		(await call("PUT", `/domain/${name}`, { aliases: ["SECOND"] })).value
			.aliases,
	).toEqual(["SECOND"]);
	expect((await call("GET", "/domain")).value).toContainEqual({
		name,
		aliases: ["SECOND"],
		status: "CREATED",
	});
	expect((await call("GET", "/domain/all-domain-names")).value).toContain(name);
	expect((await call("PUT", `/domain/${name}/migrate`)).value.name).toBe(name);
	const [stored] = await pg`select migrated_at from control_panel_domains where name = ${name}`;
	expect(stored.migrated_at).not.toBeNull();
	expect(
		(await call("GET", "/domain/migration-status")).value.completed.domains,
	).toContain(name);
	expect((await call("DELETE", `/domain/${name}`)).status).toBe(200);
	expect((await call("GET", `/domain/${name}`)).status).toBe(404);
	expect((await call("GET", "/domain/all-domain-names")).value).not.toContain(
		name,
	);
});
