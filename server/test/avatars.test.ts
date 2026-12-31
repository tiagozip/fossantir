import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { pg } from "../db";
import {
	type FetchDeps,
	fetchPicture,
	isPrivateAddress,
	normalizeImage,
	readAvatar,
	syncPictureClaim,
} from "../lib/avatars";
import { login, startServer } from "./auth-server";

const png = new Uint8Array(
	Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64"),
);

const chunk = (type: string, data: Uint8Array) => {
	const out = Buffer.alloc(12 + data.length);
	out.writeUInt32BE(data.length, 0);
	out.write(type, 4, "latin1");
	Buffer.from(data).copy(out, 8);
	return out;
};

const pngWithText = Buffer.concat([png.subarray(0, 33), chunk("tEXt", Buffer.from("Author\0secret gps")), png.subarray(33)]);

const jpeg = Buffer.from([
	0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x4a, 0x46, 0xff, 0xe1, 0x00, 0x08, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 0xff, 0xdb, 0x00, 0x03, 0x01,
	0xff, 0xda, 0x00, 0x02, 0x11, 0x22, 0xff, 0xd9,
]);

const image = (bytes: Uint8Array, type = "image/png", headers: Record<string, string> = {}) =>
	new Response(bytes, { headers: { "content-type": type, ...headers } });

const deps = (responses: Record<string, () => Response>, addresses: Record<string, string[]> = {}) => {
	const calls: string[] = [];
	const value: FetchDeps = {
		fetch: async (url) => {
			calls.push(url);
			const make = responses[url];
			if (!make) throw new Error(`unexpected fetch ${url}`);
			return make();
		},
		resolve: async (host) => addresses[host] ?? ["93.184.216.34"],
	};
	return { value, calls };
};

test("normalizes images by magic bytes and strips metadata", () => {
	const stripped = normalizeImage(pngWithText);
	expect(stripped.contentType).toBe("image/png");
	expect(Buffer.from(stripped.image).includes(Buffer.from("secret gps"))).toBe(false);
	expect(Buffer.from(stripped.image).equals(Buffer.from(png))).toBe(true);
	const cleaned = normalizeImage(jpeg);
	expect(cleaned.contentType).toBe("image/jpeg");
	expect(Buffer.from(cleaned.image).includes(Buffer.from("Exif"))).toBe(false);
	expect(normalizeImage(Buffer.from("RIFF\0\0\0\0WEBPVP8 ")).contentType).toBe("image/webp");
	expect(normalizeImage(Buffer.from("GIF89a\x01\0\x01\0")).contentType).toBe("image/gif");
	expect(() => normalizeImage(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toThrow("only png");
	expect(() => normalizeImage(new Uint8Array(1024 * 1024 + 1))).toThrow("larger than 1 MB");
	expect(() => normalizeImage(new Uint8Array())).toThrow("empty");
});

test("classifies private and loopback addresses", () => {
	for (const ip of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "::", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "not-an-ip"])
		expect(isPrivateAddress(ip)).toBe(true);
	for (const ip of ["93.184.216.34", "1.1.1.1", "2606:4700::1111", "172.32.0.1"]) expect(isPrivateAddress(ip)).toBe(false);
});

test("fetches a picture over https and refuses unsafe targets", async () => {
	const ok = deps({ "https://idp.example/a.png": () => image(png) });
	expect(Buffer.from(await fetchPicture("https://idp.example/a.png", ok.value)).equals(Buffer.from(png))).toBe(true);

	await expect(fetchPicture("http://idp.example/a.png", ok.value)).rejects.toThrow("only https");
	await expect(fetchPicture("https://127.0.0.1/a.png", ok.value)).rejects.toThrow("private address");
	const rebinding = deps({}, { "inside.example": ["93.184.216.34", "10.0.0.5"] });
	await expect(fetchPicture("https://inside.example/a.png", rebinding.value)).rejects.toThrow("private address");
	expect(rebinding.calls).toEqual([]);

	const redirect = deps(
		{ "https://idp.example/r": () => new Response(null, { status: 302, headers: { location: "https://metadata.internal/latest" } }) },
		{ "metadata.internal": ["169.254.169.254"] },
	);
	await expect(fetchPicture("https://idp.example/r", redirect.value)).rejects.toThrow("private address");
	expect(redirect.calls).toEqual(["https://idp.example/r"]);
	const downgrade = deps({ "https://idp.example/r": () => new Response(null, { status: 301, headers: { location: "http://idp.example/a.png" } }) });
	await expect(fetchPicture("https://idp.example/r", downgrade.value)).rejects.toThrow("only https");

	const big = deps({ "https://idp.example/big": () => image(new Uint8Array(1024 * 1024 + 10)) });
	await expect(fetchPicture("https://idp.example/big", big.value)).rejects.toThrow("larger than 1 MB");
	const declaredBig = deps({ "https://idp.example/big": () => image(png, "image/png", { "content-length": String(5 * 1024 * 1024) }) });
	await expect(fetchPicture("https://idp.example/big", declaredBig.value)).rejects.toThrow("larger than 1 MB");
	const html = deps({ "https://idp.example/x": () => image(Buffer.from("<html>"), "text/html") });
	await expect(fetchPicture("https://idp.example/x", html.value)).rejects.toThrow("content type text/html");
	const lying = deps({ "https://idp.example/x": () => image(Buffer.from("<svg/>"), "image/png") });
	await expect(fetchPicture("https://idp.example/x", lying.value)).rejects.toThrow("do not match");
	const missing = deps({ "https://idp.example/x": () => new Response("nope", { status: 404 }) });
	await expect(fetchPicture("https://idp.example/x", missing.value)).rejects.toThrow("returned 404");
});

test("syncs the picture claim once and keeps sign-in going on failure", async () => {
	const id = randomUUID();
	await pg`insert into users (id, username, display_name) values (${id}, ${`avatar-${id.slice(0, 8)}`}, 'Avatar Tester')`;
	const claim = "https://id.example/api/users/1/avatar";
	const remote = deps({ [claim]: () => image(png), "https://id.example/api/users/1/avatar2": () => image(jpeg, "image/jpeg") });

	expect(await syncPictureClaim(id, undefined, remote.value)).toBe("skipped");
	expect(await syncPictureClaim(id, claim, remote.value)).toBe("updated");
	expect((await readAvatar(id))?.content_type).toBe("image/png");
	expect(await syncPictureClaim(id, claim, remote.value)).toBe("unchanged");
	expect(remote.calls).toEqual([claim]);

	expect(await syncPictureClaim(id, "https://id.example/api/users/1/avatar2", remote.value)).toBe("updated");
	expect((await readAvatar(id))?.content_type).toBe("image/jpeg");

	const broken = deps({});
	expect(await syncPictureClaim(id, "http://id.example/plain", broken.value)).toBe("failed");
	expect((await readAvatar(id))?.content_type).toBe("image/jpeg");
	await pg`delete from users where id = ${id}`;
});

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
let admin = "";
let member = "";
let adminId = "";
let memberId = "";

beforeAll(async () => {
	server = await startServer("fossantir_test_avatars");
	origin = server.origin;
	await fetch(`${origin}/login/setup`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({ username: "admin", displayName: "Admin", password: "admin password 1" }),
	});
	admin = (await login(origin, "admin", "admin password 1")).cookie;
	const created = await fetch(`${origin}/fossantir/api/admin/users`, {
		method: "POST",
		headers: { cookie: admin, origin, "content-type": "application/json" },
		body: JSON.stringify({ username: "member", displayName: "Member Person", password: "member password 1" }),
	}).then((r) => r.json());
	memberId = created.id;
	member = (await login(origin, "member", "member password 1")).cookie;
	adminId = (await fetch(`${origin}/gotham/api/users/me`, { headers: { cookie: admin } }).then((r) => r.json())).id;
}, 180000);

afterAll(async () => {
	await server.stop();
});

const call = (path: string, cookie: string, init: RequestInit = {}) =>
	fetch(`${origin}${path}`, { ...init, headers: { cookie, origin, ...(init.headers as Record<string, string>) } });

test("serves avatars to signed-in users only, with an etag", async () => {
	expect((await fetch(`${origin}/avatars/api/users/${memberId}`)).status).toBe(401);
	expect((await call(`/avatars/api/users/${memberId}`, admin)).status).toBe(404);
	expect((await call("/avatars/api/users/not-a-uuid", admin)).status).toBe(404);

	const upload = await call("/avatars/api/users/me", member, { method: "PUT", headers: { "content-type": "image/png" }, body: pngWithText });
	expect(upload.status).toBe(200);
	const served = await call(`/avatars/api/users/${memberId}`, admin);
	expect(served.status).toBe(200);
	expect(served.headers.get("content-type")).toBe("image/png");
	expect(served.headers.get("cache-control")).toContain("private");
	const etag = served.headers.get("etag") ?? "";
	expect(etag).toMatch(/^"[0-9a-f]{64}"$/);
	expect(Buffer.from(await served.arrayBuffer()).equals(Buffer.from(png))).toBe(true);
	expect((await call(`/avatars/api/users/${memberId}`, admin, { headers: { "if-none-match": etag } })).status).toBe(304);

	const me = await call("/gotham/api/users/me", member).then((r) => r.json());
	expect(me.avatar).toStartWith(`/avatars/api/users/${memberId}?v=`);
	const profile = await call(`/people/api/profile/${memberId}`, admin).then((r) => r.json());
	expect(profile.imageUrl).toBe(me.avatar);
	expect((await call(`/people/api/profile/${memberId}/picture`, admin)).status).toBe(200);
	expect((await call(`/people/api/profile/${adminId}/picture`, admin)).status).toBe(404);
});

test("upload checks the image and owner, and removal follows the rules", async () => {
	const svg = await call("/avatars/api/users/me", member, { method: "PUT", body: "<svg xmlns='http://www.w3.org/2000/svg'/>" });
	expect(svg.status).toBe(400);
	const big = await call("/avatars/api/users/me", member, { method: "PUT", body: new Uint8Array(1024 * 1024 + 1) });
	expect([400, 413]).toContain(big.status);
	expect((await call(`/avatars/api/users/${adminId}`, member, { method: "PUT", body: png })).status).toBe(403);
	expect((await call(`/avatars/api/users/${adminId}`, admin, { method: "PUT", body: jpeg })).status).toBe(200);
	expect((await call(`/avatars/api/users/${adminId}`, member, { method: "DELETE" })).status).toBe(403);
	expect((await call(`/avatars/api/users/${adminId}`, admin)).status).toBe(200);

	expect((await call(`/avatars/api/users/${memberId}`, admin, { method: "DELETE" })).status).toBe(204);
	expect((await call(`/avatars/api/users/${memberId}`, member)).status).toBe(404);
	expect((await call("/gotham/api/users/me", member).then((r) => r.json())).avatar).toBeNull();

	expect((await call("/avatars/api/users/me", admin, { method: "DELETE" })).status).toBe(204);
	expect((await call(`/avatars/api/users/${adminId}`, admin)).status).toBe(404);
});

test("saves a picture uploaded from the profile settings dialog", async () => {
	const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
	const patch = await call("/people/api/profile/patch-profile", admin, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ profilePatch: { userId: adminId, setImageUrl: png } }) });
	expect(patch.status).toBe(200);
	expect((await patch.json()).patchedProfile.imageUrl).toStartWith(`/avatars/api/users/${adminId}`);
	const served = await call(`/avatars/api/users/${adminId}`, admin);
	expect(served.status).toBe(200);
	expect(served.headers.get("content-type")).toBe("image/png");
});
