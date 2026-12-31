import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
let admin = { cookie: "" };
let bob = { cookie: "" };

const contents = (text: string) => JSON.stringify([{ type: "paragraph", children: [{ text }] }]);

const call = (cookie: string, path: string, method = "GET", payload?: unknown) =>
	fetch(`${origin}/notepad/api${path}`, {
		method,
		headers: { "content-type": "application/json", cookie, origin },
		body: payload === undefined ? undefined : JSON.stringify(payload),
	});

const createNotepad = async (text: string) =>
	(await (await call(admin.cookie, "/notepad/document", "POST", { notepadName: "minutes", contents: contents(text) })).json()).notepadRid as string;

beforeAll(async () => {
	server = await startServer("fossantir_r29_gap_14_notepad", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "notepad derived admin password",
		FOSSANTIR_ENFORCE_AUTHZ: "1",
	});
	origin = server.origin;
	admin = await login(origin, "admin", "notepad derived admin password");
	const created = await fetch(`${origin}/fossantir/api/admin/users`, {
		method: "POST",
		headers: { "content-type": "application/json", cookie: admin.cookie, origin },
		body: JSON.stringify({ username: "bob", password: "bob password 1" }),
	});
	expect(created.status).toBe(200);
	bob = await login(origin, "bob", "bob password 1");
}, 200_000);

afterAll(() => server.stop());

test("a notepad version returns its own contents and an unknown version returns nothing", async () => {
	const rid = await createNotepad("first");
	expect(await (await call(admin.cookie, `/notepad/${rid}/0`)).json()).toBe(contents("first"));
	expect((await call(admin.cookie, `/notepad/${rid}/1`)).status).toBe(204);
	for (const text of ["second", "third"])
		expect((await call(admin.cookie, `/notepad/${rid}/notepad-version`, "PUT", { newContents: contents(text) })).status).toBe(200);
	expect(await (await call(admin.cookie, `/notepad/${rid}/1`)).json()).toBe(contents("second"));
	expect(await (await call(admin.cookie, `/notepad/${rid}/2`)).json()).toBe(contents("third"));
	expect((await call(admin.cookie, `/notepad/${rid}/99`)).status).toBe(204);
	expect((await call(bob.cookie, `/notepad/${rid}/1`)).status).toBe(403);
}, 60_000);

test("exports and snapshots of a notepad are refused to a user who cannot read it", async () => {
	const rid = await createNotepad("private");
	const job = await (await call(admin.cookie, "/notepad/export/word", "POST", { notepadRid: rid })).json();
	expect((await call(admin.cookie, `/notepad/export/word/${job}`)).status).toBe(200);
	expect((await call(bob.cookie, `/notepad/export/word/${job}`)).status).toBe(403);
	const { snapshots } = await (await call(admin.cookie, "/uploadMedia", "POST", { notepadRid: rid, snapshots: { chart: { snapshotImage: "aGVsbG8=" } } })).json();
	expect((await (await call(admin.cookie, `/snapshot/${snapshots.chart}`)).json()).snapshotContent.snapshotImage).toBe("aGVsbG8=");
	expect((await call(bob.cookie, `/snapshot/${snapshots.chart}`)).status).toBe(403);
}, 60_000);

test("copies own their snapshots and a user cannot adopt one they cannot read", async () => {
	const rid = await createNotepad("source");
	const { snapshots } = await (await call(admin.cookie, "/uploadMedia", "POST", { notepadRid: rid, snapshots: { chart: { snapshotImage: "aGVsbG8=" } } })).json();
	const withImage = JSON.stringify([{ type: "paragraph", snapshotRid: snapshots.chart, children: [{ text: "chart" }] }]);
	expect((await call(admin.cookie, `/notepad/${rid}/notepad-version`, "PUT", { newContents: withImage })).status).toBe(200);
	const { createdNotepadRid: copyRid } = await (await call(admin.cookie, `/notepad/${rid}/copy`, "POST", {})).json();
	const [{ snapshotRid }] = JSON.parse(await (await call(admin.cookie, `/notepad/${copyRid}/0`)).json());
	expect(snapshotRid).not.toBe(snapshots.chart);
	const owned = await (await call(admin.cookie, `/snapshot/${snapshotRid}`)).json();
	expect(owned.notepadRid).toBe(copyRid);
	expect(owned.snapshotContent.snapshotImage).toBe("aGVsbG8=");
	const { createdNotepadTemplateRid } = await (await call(admin.cookie, "/notepad/createNotepadTemplate", "PUT", { notepadTemplateName: "images", contents: withImage })).json();
	const generated = await (await call(admin.cookie, "/notepad/template/generateNotepadFromTemplate", "PUT", { notepadTemplateRid: createdNotepadTemplateRid })).json();
	const [node] = JSON.parse(await (await call(admin.cookie, `/notepad/${generated}/0`)).json());
	expect((await (await call(admin.cookie, `/snapshot/${node.snapshotRid}`)).json()).notepadRid).toBe(generated);
	const stolen = await (await call(bob.cookie, "/snapshot/copyWithNewParent", "POST", { snapshots: { node: snapshots.chart } })).json();
	expect(stolen.snapshots).toEqual({});
}, 60_000);
