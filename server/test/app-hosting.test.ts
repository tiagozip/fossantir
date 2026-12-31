import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";

const dir = mkdtempSync(join(tmpdir(), "fossantir-apps-"));
process.env.FOSSANTIR_APPS_DIR = dir;
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const { default: websites, hostedApps } = await import("../services/app-hosting");
const { default: tpa } = await import("../services/third-party-applications");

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
		local.writeUInt32LE(Bun.hash.crc32(raw), 14);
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
	service: { handle: (ctx: never) => unknown },
	method: string,
	path: string,
	body?: unknown,
) => {
	const url = new URL(`http://localhost${path}`);
	const raw = body instanceof Buffer;
	const req = new Request(url, { method, body: raw ? body : undefined });
	const res = (await service.handle({
		req,
		url,
		path: url.pathname,
		method,
		body: async () => body,
	} as never)) as Response | undefined;
	if (!res) throw new Error(`unhandled ${method} ${path}`);
	return res;
};

const app = await (
	await call(tpa, "POST", "/third-party-application-service/api/applications", { name: "Test Site" })
).json();
const api = `/api/v2/thirdPartyApplications/${app.rid}/website`;

test("upload, deploy and serve a website version", async () => {
	const empty = await (await call(websites, "GET", api)).json();
	expect(empty).toMatchObject({ thirdPartyApplicationRid: app.rid, subdomains: [] });

	const bundle = zip({ "dist/index.html": "<h1>hi</h1>", "dist/js/app.js": "console.log(1)" });
	const uploaded = await call(websites, "POST", `${api}/versions/upload?version=1.0.0`, bundle);
	expect(await uploaded.json()).toEqual({ version: "1.0.0" });
	expect((await call(websites, "POST", `${api}/versions/upload?version=1.0.0`, bundle)).status).toBe(409);
	expect((await call(websites, "POST", `${api}/versions/upload?version=2.0.0`, zip({ "a.txt": "x" }))).status).toBe(
		400,
	);

	const listed = await (await call(websites, "GET", `${api}/versions`)).json();
	expect(listed.data).toEqual([{ version: "1.0.0" }]);

	const deployed = await (await call(websites, "POST", `${api}/deploy`, { version: "1.0.0" })).json();
	expect(deployed).toMatchObject({ deployedVersion: "1.0.0", subdomains: ["/apps/test-site/"], slug: "test-site" });

	const index = await call(hostedApps, "GET", "/apps/test-site/");
	expect(await index.text()).toBe("<h1>hi</h1>");
	const script = await call(hostedApps, "GET", "/apps/test-site/js/app.js");
	expect(script.headers.get("content-type")).toContain("javascript");
	expect(await (await call(hostedApps, "GET", "/apps/test-site/flights/42")).text()).toBe("<h1>hi</h1>");
	expect((await call(hostedApps, "GET", "/apps/test-site/missing.css")).status).toBe(404);
	expect((await call(hostedApps, "GET", "/apps/test-site/../../etc/passwd")).status).toBe(404);
	expect((await call(hostedApps, "GET", "/apps/test-site")).status).toBe(302);

	expect((await call(websites, "DELETE", `${api}/versions/1.0.0`)).status).toBe(400);
	const undeployed = await (await call(websites, "POST", `${api}/undeploy`)).json();
	expect(undeployed.deployedVersion).toBeUndefined();
	expect((await call(hostedApps, "GET", "/apps/test-site/")).status).toBe(404);
	expect((await call(websites, "DELETE", `${api}/versions/1.0.0`)).status).toBe(204);
});
