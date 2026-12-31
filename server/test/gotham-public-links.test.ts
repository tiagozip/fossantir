import { afterAll, beforeAll, expect, test } from "bun:test";
import { SQL } from "bun";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { login, startServer } from "./auth-server";

const scratch = mkdtempSync(join(tmpdir(), "fossantir-public-links-"));
let server: Awaited<ReturnType<typeof startServer>>;
let admin = "";
let reader = "";
let db: SQL;
let objectRef = "";
let otherRef = "";
let otherPk = "";

const as = (cookie: string) => (path: string, init: RequestInit = {}) =>
	fetch(`${server.origin}${path}`, {
		...init,
		redirect: "manual",
		headers: { cookie, origin: server.origin, "content-type": "application/json", ...(init.headers ?? {}) },
	});

const anon = (path: string, init: RequestInit = {}) => fetch(`${server.origin}${path}`, { ...init, redirect: "manual" });
const setPublic = (enabled: boolean) => as(admin)("/fossantir/api/admin/public-links", { method: "PUT", body: JSON.stringify({ enabled }) });
const links = (rid: string, suffix = "", init: RequestInit = {}) => as(admin)(`/gotham/api/public-links/${rid}${suffix}`, init);

beforeAll(async () => {
	server = await startServer("fossantir_test_public_links", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "public-links-pass",
		FOSSANTIR_GOTHAM_STATE: scratch,
		FOSSANTIR_SHARE_IMAGES: "0",
		FOSSANTIR_PUBLIC_URL: "",
	});
	admin = (await login(server.origin, "admin", "public-links-pass")).cookie;
	await as(admin)("/fossantir/api/admin/product", { method: "PUT", body: JSON.stringify({ product: "gotham" }) });
	await as(admin)("/fossantir/api/admin/users", { method: "POST", body: JSON.stringify({ username: "rhea", displayName: "rhea", email: "rhea@example.com", password: "rhea password 1" }) });
	reader = (await login(server.origin, "rhea", "rhea password 1")).cookie;
	db = new SQL(server.pg);
	const types = (await as(admin)("/api/v2/ontologies/fossantir/objectTypes?pageSize=50").then((r) => r.json())).data as { apiName: string }[];
	for (const type of types) {
		const objects = (await as(admin)(`/api/v2/ontologies/fossantir/objects/${type.apiName}?pageSize=2`).then((r) => r.json()).catch(() => ({ data: [] }))).data ?? [];
		if (objects.length < 2) continue;
		objectRef = `${type.apiName}/${objects[0].__primaryKey}`;
		otherRef = `${type.apiName}/${objects[1].__primaryKey}`;
		otherPk = String(objects[1].__primaryKey);
		break;
	}
}, 180_000);

afterAll(async () => {
	await db?.close();
	await server?.stop();
	rmSync(scratch, { recursive: true, force: true });
});

const makeDossier = async (title: string, text: string, refs: string[]) =>
	(await as(admin)("/gotham/api/v1/dossiers", {
		method: "POST",
		body: JSON.stringify({ title, content: [{ type: "h1", spans: [{ text: title }] }, { type: "p", spans: [{ text }, ...refs.map((object) => ({ object, label: `Linked ${object}` }))] }], objects: refs }),
	}).then((r) => r.json())) as { id: string };

test("the admin switch is off by default and blocks creating links", async () => {
	expect(await as(admin)("/fossantir/api/admin/public-links").then((r) => r.json())).toEqual({ enabled: false });
	expect((await as(reader)("/fossantir/api/admin/public-links")).status).toBe(403);
	const dossier = await makeDossier("Closed", "nothing", []);
	const state = await links(dossier.id).then((r) => r.json());
	expect(state).toEqual({ allowed: false, canManage: true, link: null });
	const refused = await links(dossier.id, "", { method: "POST", body: "{}" });
	expect(refused.status).toBe(403);
	expect((await refused.json()).errorName).toBe("Gotham:PublicLinksDisabled");
});

test("a dossier link works logged out and serves only the frozen snapshot", async () => {
	expect(objectRef).not.toBe("");
	await setPublic(true);
	const dossier = await makeDossier("Harbor brief", "Ships at berth four.", [objectRef, "Nope/missing"]);
	const created = await links(dossier.id, "", { method: "POST", body: JSON.stringify({ expiresInDays: 7 }) }).then((r) => r.json());
	expect(created.link.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
	expect(created.link.token).not.toContain(dossier.id);
	const days = (Date.parse(created.link.expiresAt) - Date.now()) / 86_400_000;
	expect(days).toBeGreaterThan(6.9);
	expect(days).toBeLessThan(7.1);
	const path = created.link.path as string;

	const page = await anon(path);
	expect(page.status).toBe(200);
	expect(page.headers.get("content-type")).toContain("text/html");
	const html = await page.text();
	expect(html).toContain("Ships at berth four.");
	expect(html).toContain(`>${objectRef.split("/")[0]}<`);
	expect(html).toContain("Sign in");
	expect(html).not.toContain("/gotham/assets/app.js");
	expect(html).toContain('<script src="/s/assets/app.js"></script>');
	expect(html).toContain(`data-public-token="${created.link.token}"`);
	expect(html).not.toContain(`>${otherPk}<`);
	const data = await anon(`${path}/data`).then((r) => r.json());
	expect(data.kind).toBe("dossiers");
	expect(data.app).toBe("dossier");
	expect(data.item.id).toBe("shared");
	expect(JSON.stringify(data)).not.toContain(dossier.id);
	expect(data.item.objects).toEqual([objectRef]);
	expect(data.ontology.objects.map((o: { __apiName: string; __primaryKey: unknown }) => `${o.__apiName}/${o.__primaryKey}`)).toEqual([objectRef]);
	expect(data.ontology.types.map((t: { apiName: string }) => t.apiName)).toEqual([objectRef.split("/")[0]]);
	expect(JSON.stringify(data)).not.toContain(`"${otherPk}"`);
	expect((await anon("/s/assets/app.js")).status).toBe(200);
	expect((await anon("/s/assets/../../gotham/api/v1/dossiers")).status).not.toBe(200);
	expect(html).toContain("Linked Nope/missing");
	expect(html).not.toContain('class="pl-chip">Linked Nope/missing');

	await as(admin)(`/gotham/api/v1/dossiers/${dossier.id}`, { method: "PUT", body: JSON.stringify({ content: [{ type: "p", spans: [{ text: "Rewritten after sharing." }] }] }) });
	const frozen = await anon(path).then((r) => r.text());
	expect(frozen).toContain("Ships at berth four.");
	expect(frozen).not.toContain("Rewritten after sharing.");
	await links(dossier.id, "/republish", { method: "POST" });
	const republished = await anon(path).then((r) => r.text());
	expect(republished).toContain("Rewritten after sharing.");

	const views = await db`select token, rid, ip, viewed_at from gotham_public_link_views where rid = ${dossier.id}`;
	expect(views.length).toBe(3);
	expect(views[0].token).toBe(created.link.token);
	expect(views[0].ip).not.toBe(undefined);
	expect(views[0].viewed_at).toBeInstanceOf(Date);
	expect((await links(dossier.id).then((r) => r.json())).link.views).toBe(3);
});

test("the token never unlocks app, edit or object endpoints", async () => {
	await setPublic(true);
	const dossier = await makeDossier("Locked", "Keep out.", [objectRef]);
	const { link } = await links(dossier.id, "", { method: "POST", body: "{}" }).then((r) => r.json());
	const token = link.token as string;
	const bearer = { authorization: `Bearer ${token}`, "content-type": "application/json" };
	expect((await anon(`/gotham/api/v1/dossiers/${dossier.id}`, { headers: bearer })).status).toBe(401);
	expect((await anon(`/gotham/api/v1/dossiers/${dossier.id}?token=${token}`)).status).toBe(401);
	expect((await anon(`/gotham/api/v1/dossiers/${dossier.id}`, { method: "PUT", headers: bearer, body: JSON.stringify({ title: "pwned" }) })).status).toBe(401);
	expect((await anon(`/gotham/api/public-links/${dossier.id}`, { method: "DELETE", headers: bearer })).status).toBe(401);
	expect((await anon(`/api/v2/ontologies/fossantir/objects/${objectRef}`, { headers: bearer })).status).toBe(401);
	expect((await anon(`/api/v2/ontologies/fossantir/objects/${otherRef}?token=${token}`)).status).toBe(401);
	for (const method of ["POST", "PUT", "DELETE", "PATCH"]) expect((await anon(link.path, { method, body: "{}" })).status).toBe(405);
	expect((await anon(`${link.path}/comments`)).status).not.toBe(200);
	expect((await anon(`${link.path}/../../gotham/api/v1/dossiers`)).status).not.toBe(200);
	expect((await as(admin)(`/gotham/api/v1/dossiers/${dossier.id}`).then((r) => r.json())).title).toBe("Locked");
});

test("only editors manage links and revoking leaves normal access alone", async () => {
	await setPublic(true);
	const dossier = await makeDossier("Owned", "Only mine.", []);
	const board = await as(admin)("/gotham/api/v1/boards", { method: "POST", body: JSON.stringify({ name: "Private board", description: "Board notes" }) }).then((r) => r.json());
	const readerId = (await as(reader)("/gotham/api/users/me").then((r) => r.json())).id;
	await as(admin)(`/compass/api/roles/v2/${board.id}`, { method: "POST", body: JSON.stringify({ grantPatches: [{ patchOperation: "ADD", roleGrant: { role: "compass:view", principal: { type: "USER", id: readerId } } }] }) });
	expect(await as(reader)(`/gotham/api/public-links/${board.id}`).then((r) => r.json())).toEqual({ allowed: true, canManage: false, link: null });
	expect((await as(reader)(`/gotham/api/public-links/${board.id}`, { method: "POST", body: "{}" })).status).toBe(403);
	const boardLink = (await as(admin)(`/gotham/api/public-links/${board.id}`, { method: "POST", body: "{}" }).then((r) => r.json())).link;
	expect((await as(reader)(`/gotham/api/public-links/${board.id}`, { method: "DELETE" })).status).toBe(403);
	expect(await anon(boardLink.path).then((r) => r.text())).toContain("Board notes");
	const { link } = await links(dossier.id, "", { method: "POST", body: "{}" }).then((r) => r.json());
	expect((Date.parse(link.expiresAt) - Date.now()) / 86_400_000).toBeGreaterThan(29.9);
	expect((await links(dossier.id, "", { method: "POST", body: JSON.stringify({ expiresInDays: 400 }) }).then((r) => r.json())).link.token).toBe(link.token);
	expect((await links(dossier.id, "", { method: "PATCH", body: JSON.stringify({ expiresInDays: 0 }) })).status).toBe(400);
	const regenerated = await links(dossier.id, "/regenerate", { method: "POST" }).then((r) => r.json());
	expect(regenerated.link.token).not.toBe(link.token);
	expect((await anon(link.path)).status).toBe(404);
	expect((await anon(regenerated.link.path)).status).toBe(200);
	expect((await links(dossier.id, "", { method: "DELETE" })).status).toBe(200);
	const revoked = await anon(regenerated.link.path);
	expect(revoked.status).toBe(404);
	expect(await revoked.text()).not.toContain("og:");
	expect((await as(admin)(`/gotham/api/v1/dossiers/${dossier.id}`)).status).toBe(200);
});

test("expiry and the admin switch kill links", async () => {
	await setPublic(true);
	const dossier = await makeDossier("Ticking", "Soon gone.", []);
	const { link } = await links(dossier.id, "", { method: "POST", body: "{}" }).then((r) => r.json());
	expect((await anon(link.path)).status).toBe(200);
	await setPublic(false);
	for (const path of [link.path, `${link.path}/image`, `/oembed?url=${encodeURIComponent(`${server.origin}${link.path}`)}`]) {
		const dead = await anon(path);
		expect(dead.status).toBe(404);
		expect(await dead.text()).toBe("not found");
	}
	await setPublic(true);
	expect((await anon(link.path)).status).toBe(200);
	await db`update gotham_public_links set expires_at = now() - interval '1 minute' where rid = ${dossier.id}`;
	const expired = await anon(link.path);
	expect(expired.status).toBe(404);
	expect(await expired.text()).not.toContain("<meta");
	await links(dossier.id, "", { method: "PATCH", body: JSON.stringify({ expiresInDays: 1 }) });
	expect((await anon(link.path)).status).toBe(200);
	expect((await anon(`/s/${"x".repeat(43)}`)).status).toBe(404);
});

test("meta tags and oembed describe the snapshot", async () => {
	await setPublic(true);
	const dossier = await makeDossier("Pier <watch> & co", "Night shift notes.", []);
	const { link } = await links(dossier.id, "", { method: "POST", body: "{}" }).then((r) => r.json());
	const href = `${server.origin}${link.path}`;
	const html = await anon(link.path).then((r) => r.text());
	const head = html.slice(0, html.indexOf("</head>"));
	expect(head).toContain('<meta property="og:title" content="Pier &#60;watch&#62; &#38; co">');
	expect(head).toContain('<meta property="og:description" content="Pier &#60;watch&#62; &#38; co">');
	expect(head).toContain('<meta property="og:site_name" content="Gotham">');
	expect(head).toContain(`<meta property="og:url" content="${href}">`);
	expect(head).toContain(`<meta property="og:image" content="${href}/image">`);
	expect(head).toContain('<meta name="twitter:card" content="summary_large_image">');
	expect(head).toContain('<meta name="twitter:title" content="Pier &#60;watch&#62; &#38; co">');
	expect(head).toContain(`<meta name="twitter:image" content="${href}/image">`);
	const oembedHref = `${server.origin}/oembed?url=${encodeURIComponent(href)}&#38;format=json`;
	expect(head).toContain(`<link rel="alternate" type="application/json+oembed" href="${oembedHref}"`);

	const oembed = await anon(`/oembed?url=${encodeURIComponent(href)}&format=json`);
	expect(oembed.status).toBe(200);
	expect(await oembed.json()).toEqual({
		version: "1.0",
		type: "link",
		title: "Pier <watch> & co",
		description: "Pier <watch> & co",
		provider_name: "Gotham",
		provider_url: server.origin,
		cache_age: 3600,
		thumbnail_url: `${href}/image`,
		thumbnail_width: 1200,
		thumbnail_height: 630,
	});
	expect((await anon(`/oembed?url=${encodeURIComponent(href)}&format=xml`)).status).toBe(501);
	expect((await anon(`/oembed?url=${encodeURIComponent(`https://elsewhere.example${link.path}`)}`)).status).toBe(404);
	const image = await anon(`${link.path}/image`);
	expect(image.status).toBe(200);
	expect(image.headers.get("content-type")).toMatch(/^image\/(png|svg\+xml)/);
	expect(await image.text()).toContain("Pier &#60;watch&#62;");
});

test("graphs and decks snapshot their objects with the sharer's access", async () => {
	await setPublic(true);
	const [type, pk] = [objectRef.slice(0, objectRef.indexOf("/")), objectRef.slice(objectRef.indexOf("/") + 1)];
	const graph = await as(admin)("/gotham/api/v1/graphs", {
		method: "POST",
		body: JSON.stringify({ title: "Network", nodes: [{ type, pk, x: 0, y: 0 }, { type: "Nope", pk: "missing", x: 50, y: 50, label: "Ghost node" }], edges: [{ id: "e", from: `${type}:${pk}`, to: "Nope:missing", label: "Ghost edge" }], notes: [] }),
	}).then((r) => r.json());
	const graphLink = (await links(graph.id, "", { method: "POST", body: "{}" }).then((r) => r.json())).link;
	const graphHtml = await anon(graphLink.path).then((r) => r.text());
	expect(graphHtml).toContain("<svg");
	expect(graphHtml).toContain("1 object, 0 links");
	expect(graphHtml).not.toContain("Ghost node");
	expect(graphHtml).not.toContain("Ghost edge");
	const deck = await as(admin)("/gotham/api/v1/decks", {
		method: "POST",
		body: JSON.stringify({ title: "Briefing", slides: [{ id: "a", kind: "text", title: "Intro", body: "Opening line" }, { id: "b", kind: "object", title: "Ghost", body: "", object: { type: "Nope", pk: "missing", title: "Leaked title", props: [["secret", "leaked value"]] } }] }),
	}).then((r) => r.json());
	const deckHtml = await anon((await links(deck.id, "", { method: "POST", body: "{}" }).then((r) => r.json())).link.path).then((r) => r.text());
	expect(deckHtml).toContain("Opening line");
	expect(deckHtml).toContain("Object unavailable");
	expect(deckHtml).not.toContain("leaked value");
	expect(deckHtml).not.toContain("Leaked title");
	const deckPath = (await links(deck.id).then((r) => r.json())).link.path;
	const deckData = JSON.stringify(await anon(`${deckPath}/data`).then((r) => r.json()));
	expect(deckData).toContain("Opening line");
	expect(deckData).not.toContain("leaked value");
	expect(deckData).not.toContain("Leaked title");
	const graphData = JSON.stringify(await anon(`${graphLink.path}/data`).then((r) => r.json()));
	expect(graphData).not.toContain("Ghost node");
	expect(graphData).not.toContain("Ghost edge");
});

test("public endpoints are rate limited per ip", async () => {
	let limited = false;
	for (let i = 0; i < 200 && !limited; i++) limited = (await anon(`/s/${"y".repeat(43)}`)).status === 429;
	expect(limited).toBe(true);
	expect((await anon("/oembed?url=x")).status).toBe(429);
});
