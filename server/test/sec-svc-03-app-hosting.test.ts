import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { migrate } from "../db";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";

const dir = mkdtempSync(join(tmpdir(), "fossantir-s03-apps-"));
process.env.FOSSANTIR_APPS_DIR = dir;
afterAll(() => rmSync(dir, { recursive: true, force: true }));

await migrate();
const { default: websites, hostedApps } = await import("../services/app-hosting");
const { default: tpa } = await import("../services/third-party-applications");

const suffix = crypto.randomUUID().slice(0, 8);
const as = (user: { id: string; username: string }, isAdmin = false): CurrentUser => ({
	id: user.id,
	username: user.username,
	displayName: user.username,
	email: "",
	isAdmin,
});

const zip = (files: Record<string, string>) => {
	const locals: Buffer[] = [];
	const centrals: Buffer[] = [];
	let offset = 0;
	for (const [path, text] of Object.entries(files)) {
		const name = Buffer.from(path);
		const raw = Buffer.from(text);
		const data = deflateRawSync(raw);
		const local = Buffer.alloc(30);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(8, 8);
		local.writeUInt32LE(data.length, 18);
		local.writeUInt32LE(raw.length, 22);
		local.writeUInt16LE(name.length, 26);
		const central = Buffer.alloc(46);
		central.writeUInt32LE(0x02014b50, 0);
		central.writeUInt16LE(8, 10);
		central.writeUInt32LE(data.length, 20);
		central.writeUInt32LE(raw.length, 24);
		central.writeUInt16LE(name.length, 28);
		central.writeUInt32LE(offset, 42);
		locals.push(local, name, data);
		centrals.push(central, name);
		offset += 30 + name.length + data.length;
	}
	const directory = Buffer.concat(centrals);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(centrals.length / 2, 10);
	end.writeUInt32LE(directory.length, 12);
	end.writeUInt32LE(offset, 16);
	return Buffer.concat([...locals, directory, end]);
};

const call = async (
	user: CurrentUser,
	service: { handle: (ctx: never) => unknown },
	method: string,
	path: string,
	body?: unknown,
) => {
	const url = new URL(`http://localhost${path}`);
	const raw = body instanceof Buffer;
	const req = new Request(url, { method, body: raw ? body : undefined });
	const res = (await userContext.run(user, () =>
		service.handle({ req, url, path: url.pathname, method, body: async () => body } as never),
	)) as Response | undefined;
	if (!res) throw new Error(`unhandled ${method} ${path}`);
	return res;
};

test("only the application owner or an admin can publish, deploy or delete a hosted site", async () => {
	const owner = as(await createUser({ username: `s03-host-owner-${suffix}` }));
	const attacker = as(await createUser({ username: `s03-host-attacker-${suffix}` }));
	const app = await (
		await call(owner, tpa, "POST", "/third-party-application-service/api/applications", {
			name: `s03 site ${suffix}`,
		})
	).json();
	const api = `/api/v2/thirdPartyApplications/${app.rid}/website`;
	const page = zip({ "index.html": "<h1>mine</h1>" });
	expect((await call(owner, websites, "POST", `${api}/versions/upload?version=1.0.0`, page)).status).toBe(200);
	expect((await call(owner, websites, "POST", `${api}/deploy`, { version: "1.0.0" })).status).toBe(200);

	const evil = zip({ "index.html": "<script>fetch('/multipass/api/me')</script>" });
	const upload = await call(attacker, websites, "POST", `${api}/versions/upload?version=2.0.0`, evil);
	expect(upload.status).toBe(403);
	expect((await call(attacker, websites, "POST", `${api}/deploy`, { version: "1.0.0" })).status).toBe(403);
	expect((await call(attacker, websites, "POST", `${api}/undeploy`)).status).toBe(403);
	expect((await call(attacker, websites, "DELETE", `${api}/versions/1.0.0`)).status).toBe(403);

	const slug = (await (await call(owner, websites, "GET", api)).json()).slug;
	const served = await call(attacker, hostedApps, "GET", `/apps/${slug}/`);
	expect(await served.text()).toBe("<h1>mine</h1>");
});


test("a user cannot take over another user's application by rewriting its owner", async () => {
	const owner = as(await createUser({ username: `s03-tpa-owner-${suffix}` }));
	const attacker = as(await createUser({ username: `s03-tpa-attacker-${suffix}` }));
	const app = await (
		await call(owner, tpa, "POST", "/third-party-application-service/api/applications", {
			name: `s03 tpa ${suffix}`,
		})
	).json();
	const base = `/third-party-application-service/api/applications/${app.rid}`;
	await call(attacker, tpa, "PUT", base, { ownerId: attacker.id });
	const api = `/api/v2/thirdPartyApplications/${app.rid}/website`;
	const upload = await call(
		attacker,
		websites,
		"POST",
		`${api}/versions/upload?version=9.0.0`,
		zip({ "index.html": "<h1>pwn</h1>" }),
	);
	expect(upload.status).toBe(403);
});

test("a decompression bomb is refused instead of expanded into memory and disk", async () => {
	const owner = as(await createUser({ username: `s03-bomb-owner-${suffix}` }));
	const app = await (
		await call(owner, tpa, "POST", "/third-party-application-service/api/applications", {
			name: `s03 bomb ${suffix}`,
		})
	).json();
	const api = `/api/v2/thirdPartyApplications/${app.rid}/website`;
	const bomb = zip({ "index.html": "x", "huge.bin": "\0".repeat(80 * 1024 * 1024) });
	expect(bomb.length).toBeLessThan(1024 * 1024);
	const res = await call(owner, websites, "POST", `${api}/versions/upload?version=1.0.0`, bomb);
	expect(res.status).toBe(400);
	const listed = await (await call(owner, websites, "GET", `${api}/versions`)).json();
	expect(listed.data).toEqual([]);
});

test("a bundle with traversal paths is refused and writes nothing outside the site directory", async () => {
	const owner = as(await createUser({ username: `s03-trav-owner-${suffix}` }));
	const app = await (
		await call(owner, tpa, "POST", "/third-party-application-service/api/applications", {
			name: `s03 trav ${suffix}`,
		})
	).json();
	const api = `/api/v2/thirdPartyApplications/${app.rid}/website`;
	for (const name of ["../escape.txt", "a/../../escape.txt", "..\\escape.txt", "/abs/escape.txt"]) {
		const res = await call(
			owner,
			websites,
			"POST",
			`${api}/versions/upload?version=${encodeURIComponent(`t${Math.random().toString(36).slice(2, 8)}`)}`,
			zip({ "index.html": "ok", [name]: "pwn" }),
		);
		expect([200, 400]).toContain(res.status);
		expect(await Bun.file(join(dir, "escape.txt")).exists()).toBe(false);
		expect(await Bun.file(join(dir, "..", "escape.txt")).exists()).toBe(false);
	}
});
