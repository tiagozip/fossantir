import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { byRid, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { notepadSocketRefusal } from "../services/notepad";

const suffix = crypto.randomUUID().slice(0, 8);
const project = `ri.compass.main.folder.np-${suffix}`;
const scratch = `ri.compass.main.folder.np-scratch-${suffix}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let owner: CurrentUser;
let viewer: CurrentUser;
let outsider: CurrentUser;
let admin: CurrentUser;

const as = (user: { id: string; username: string }, isAdmin = false): CurrentUser => ({ id: user.id, username: user.username, displayName: user.username, email: "", isAdmin });

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost/notepad/api${path}`);
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: data === undefined ? undefined : JSON.stringify(data) });
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}", { status: 501 }));
};
const read = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const response = await call(user, method, path, data);
	expect(response.status).toBe(200);
	return response.json();
};
const contents = (text: string) => JSON.stringify([{ type: "paragraph", children: [{ text }] }]);
const paragraph = (text: string, id: string | null = null) => ({ type: "textBlock", textBlock: { type: "PARAGRAPH", inlines: [{ type: "text", text: { text } }], id, alignment: "LEFT" } });
const newNotepad = async (text: string) => (await read(owner, "PUT", "/notepad/createCompassNotepad", { notepadName: crypto.randomUUID(), parentRid: project, contents: contents(text) })).createdNotepadRid as string;
const textOf = (rid: string) => read(owner, "POST", `/notepad/${rid}/text`, {});

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	const [o, v, x, a] = await Promise.all(["owner", "viewer", "outsider", "admin"].map((name) => createUser({ username: `np-${name}-${suffix}`, isAdmin: name === "admin" })));
	owner = as(o);
	viewer = as(v);
	outsider = as(x);
	admin = as(a, true);
	setOrganizationMembers(createOrganization(`np-a-${suffix}`).rid, [o.id, v.id]);
	setOrganizationMembers(createOrganization(`np-b-${suffix}`).rid, [x.id]);
	const stamp = new Date().toISOString();
	resources.push({ rid: project, name: `np-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: o.id, createdAt: stamp, updatedAt: stamp });
	resources.push({ rid: scratch, name: `np-scratch-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: v.id, createdAt: stamp, updatedAt: stamp });
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: o.id } },
		{ role: "compass:view", principal: { type: "USER", id: v.id } },
	];
	state.roleGrants[scratch] = [{ role: "compass:manage", principal: { type: "USER", id: v.id } }];
	await loadServices();
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("document edits address the loaded blocks and are applied", async () => {
	const rid = await newNotepad("first");
	const loaded = await read(viewer, "POST", `/notepad/document/v2/${rid}`, {});
	const id = loaded.document.children[0].textBlock.id;
	expect(id).toBeString();
	const edits = [
		{ type: "updateBlock", updateBlock: { updatedBlock: paragraph("changed", id) } },
		{ type: "insertBlocks", insertBlocks: { location: { type: "afterId", afterId: id }, newContent: [paragraph("second")] } },
	];
	const preview = await read(owner, "POST", `/notepad/document/preview/${rid}`, { edits });
	expect(preview.document.children.map((block: ReturnType<typeof paragraph>) => block.textBlock.inlines[0].text.text)).toEqual(["changed", "second"]);
	expect(await textOf(rid)).toBe("first");
	await read(owner, "POST", `/notepad/document/${rid}`, { edits });
	expect(await textOf(rid)).toBe("changed\nsecond");
	const again = await read(owner, "POST", `/notepad/document/v2/${rid}`, {});
	expect(again.document.children[0].textBlock.id).toBe(id);
	await read(owner, "POST", `/notepad/document/${rid}`, { edits: [{ type: "removeBlock", removeBlock: { elementId: again.document.children[1].textBlock.id } }] });
	expect(await textOf(rid)).toBe("changed");
	expect((await call(owner, "POST", `/notepad/document/${rid}`, { edits: [{ type: "removeBlock", removeBlock: { elementId: "absent" } }] })).status).toBe(400);
	expect((await call(viewer, "POST", `/notepad/document/${rid}`, { edits })).status).toBe(403);
	expect((await call(outsider, "POST", `/notepad/document/${rid}`, { edits })).status).toBe(404);
});

test("lists and text styles survive a document round trip in the shape the client reads", async () => {
	const list = { type: "list", list: { type: "CHECKED", id: null, items: [{ nestLevel: 1, content: [{ type: "text", text: { text: "done", formatting: { bold: true } } }], id: null, checked: true }] } };
	const quote = { type: "textBlock", textBlock: { type: "BLOCKQUOTE", inlines: [{ type: "text", text: { text: "quoted" } }], id: null, alignment: "CENTER" } };
	const created = await read(owner, "POST", "/notepad/document", { notepadName: crypto.randomUUID(), parentRid: project, document: { children: [list, quote] } });
	const { document } = await read(owner, "POST", `/notepad/document/v2/${created.createdNotepadRid}`, {});
	expect(document.children[0]).toMatchObject({ type: "list", list: { type: "CHECKED", items: [{ nestLevel: 1, checked: true, content: [{ type: "textInline", textInline: { text: "done", formatting: { bold: true } } }] }] } });
	expect(document.children[1]).toMatchObject({ type: "textBlock", textBlock: { type: "BLOCKQUOTE", alignment: "CENTER", inlines: [{ text: { text: "quoted" } }] } });
});

test("a locked notepad refuses document edits", async () => {
	const rid = await newNotepad("locked");
	await read(owner, "POST", `/notepad/${rid}/lock`);
	expect((await call(owner, "POST", `/notepad/document/${rid}`, { contents: contents("changed") })).status).toBe(403);
	expect(await textOf(rid)).toBe("locked");
});

test("templates are created from the template document and loaded as one", async () => {
	const template = { parameters: [{ name: "who", parameterType: "STRING", defaultValue: null }], children: [paragraph("Hello {{who}}")] };
	const { createdNotepadTemplateRid: rid } = await read(owner, "POST", "/notepad/template/create", { template, notepadName: crypto.randomUUID(), parentRid: project });
	const loaded = await read(viewer, "POST", `/notepad/template/${rid}/load`, {});
	expect(loaded.template.parameters).toEqual(template.parameters);
	expect(loaded.template.children[0].textBlock.inlines[0].text.text).toBe("Hello {{who}}");
	const edits = [{ type: "updateBlock", updateBlock: { updatedBlock: paragraph("Bye {{who}}", loaded.template.children[0].textBlock.id) } }];
	const preview = await read(owner, "POST", `/notepad/template/${rid}/preview`, { parameters: template.parameters, edits });
	expect(preview.template.children[0].textBlock.inlines[0].text.text).toBe("Bye {{who}}");
	await read(owner, "POST", `/notepad/template/${rid}/edit`, { parameters: template.parameters, edits });
	const parameters = { who: { type: "string", string: { value: "Ada" } } };
	const generated = await read(viewer, "PUT", "/notepad/template/generateNotepadFromTemplate/v3", { notepadTemplateRid: rid, parameters, parentRid: scratch, templatePublishVersion: { type: "latestContents", latestContents: {} } });
	expect(await read(viewer, "POST", `/notepad/${generated}/text`, {})).toBe("Bye Ada");
	const temporary = await read(viewer, "PUT", "/notepad/template/generateTemporaryNotepadFromTemplate/v2", { notepadTemplateRid: rid, parameters: { who: { type: "number", number: { value: 7 } } } });
	expect((await read(viewer, "GET", `/temp-notepad/${temporary}`)).contents).toContain("Bye 7");
	const count = resources.length;
	expect((await call(viewer, "PUT", "/notepad/template/generateNotepadFromTemplate/v3", { notepadTemplateRid: rid, parameters, parentRid: project })).status).toBe(403);
	expect(resources.length).toBe(count);
	expect((await call(outsider, "PUT", "/notepad/template/generateNotepadFromTemplate/v3", { notepadTemplateRid: rid, parameters })).status).toBe(404);
});

test("latest contents generate from the draft rather than the last publish", async () => {
	const { createdNotepadTemplateRid: rid } = await read(owner, "PUT", "/notepad/createNotepadTemplate", { notepadTemplateName: crypto.randomUUID(), parentRid: project, contents: contents("published") });
	await read(owner, "PUT", `/notepad/publishTemplate/${rid}`, { versionName: "one", templatePublishVersion: 1 });
	await read(owner, "POST", `/notepad/template/${rid}/edit`, { contents: contents("draft") });
	const generate = async (templatePublishVersion: unknown) => textOf(await read(owner, "PUT", "/notepad/template/generateNotepadFromTemplate/v3", { notepadTemplateRid: rid, parameters: {}, parentRid: project, templatePublishVersion }));
	expect(await generate({ type: "latestContents", latestContents: {} })).toBe("draft");
	expect(await generate({ type: "specifiedVersion", specifiedVersion: 1 })).toBe("published");
});

test("viewers can export and copy elsewhere without write access to the source", async () => {
	const rid = await newNotepad("exported");
	expect((await call(viewer, "POST", "/notepad/export/word", { notepadRid: rid })).status).toBe(200);
	expect((await call(viewer, "PUT", `/notepad/render/${rid}`, { renderOptions: { exportFormat: "PDF" } })).status).toBe(200);
	const copy = await read(viewer, "POST", `/notepad/${rid}/copy`, { notepadName: crypto.randomUUID(), parentRid: scratch });
	expect(byRid(copy.createdNotepadRid)?.parent).toBe(scratch);
	expect((await call(viewer, "POST", `/notepad/${rid}/copy`, {})).status).toBe(403);
	expect((await call(outsider, "POST", "/notepad/export/word", { notepadRid: rid })).status).toBe(404);
	expect((await call(outsider, "POST", `/notepad/${rid}/copy`, { parentRid: scratch })).status).toBe(404);
});

test("a revert keeps the contents it replaces as a version", async () => {
	const rid = await newNotepad("one");
	await read(owner, "PUT", `/notepad/${rid}/notepad-version`, { newContents: contents("one"), versionName: "first" });
	await read(owner, "POST", `/notepad/document/${rid}`, { contents: contents("unsaved") });
	await read(owner, "POST", "/notepad/revert-to-version", { notepadRid: rid, version: 1, currentContents: contents("unsaved"), clearCollaborativeHistory: false });
	expect(await textOf(rid)).toBe("one");
	expect(await read(owner, "GET", `/notepad/${rid}/2`)).toBe(contents("unsaved"));
	await read(owner, "POST", "/notepad/revert-to-version", { notepadRid: rid, version: 1, currentContents: null, clearCollaborativeHistory: true });
	expect(await read(owner, "GET", `/notepad-versions/${rid}`)).toHaveLength(2);
});

test("links for an object name the notepad and its author", async () => {
	const rid = await newNotepad("linked");
	const objectId = crypto.randomUUID();
	await read(owner, "PUT", "/notepad/updateNotepadLinks", { notepadRid: rid, links: [{ objectId }] });
	const { notepadLinks } = await read(viewer, "GET", `/notepad/getNotepadLinksWithMetadata/${objectId}`);
	expect(notepadLinks).toHaveLength(1);
	expect(notepadLinks[0]).toMatchObject({ rid, versionMetadata: { author: owner.id } });
	expect((await read(outsider, "GET", `/notepad/getNotepadLinksWithMetadata/${objectId}`)).notepadLinks).toEqual([]);
});

test("namespace limits use the client union, are range checked and need an admin", async () => {
	const path = `/notepad/config/namespace/ns-${suffix}`;
	const namespaceConfig = { rowGeneratorConfig: { maxInTopLevelGenerator: 12 } };
	expect(await read(admin, "PUT", path, { namespaceConfig })).toEqual({ type: "namespaceConfig", namespaceConfig });
	expect(await read(owner, "GET", path)).toEqual({ type: "namespaceConfig", namespaceConfig });
	expect(await read(admin, "GET", `/notepad/config/namespace/defaults/ns-${suffix}`)).toEqual({
		sectionGeneratorConfig: { maxInTopLevelGenerator: 30, maxInNestedGenerator: 100 },
		rowGeneratorConfig: { maxInTopLevelGenerator: 100, maxInNestedGenerator: 100 },
	});
	expect((await read(admin, "PUT", path, { namespaceConfig: { rowGeneratorConfig: { maxInTopLevelGenerator: 1001 } } })).error.type).toBe("valueOutOfRangeError");
	expect((await call(owner, "PUT", path, { namespaceConfig: {} })).status).toBe(403);
	expect((await call(owner, "DELETE", path)).status).toBe(403);
	expect(await read(admin, "GET", path)).toEqual({ type: "namespaceConfig", namespaceConfig });
});

test("snapshots of a notepad cannot be read or copied by someone who cannot read it", async () => {
	const rid = await newNotepad("pictures");
	const { snapshots } = await read(owner, "POST", "/uploadMedia", { notepadRid: rid, snapshots: { a: { snapshotImage: "aGk=" } } });
	const target = (await read(outsider, "PUT", "/notepad/createCompassNotepad", { notepadName: crypto.randomUUID() })).createdNotepadRid;
	expect((await call(outsider, "GET", `/snapshot/${snapshots.a}`)).status).toBe(404);
	const copied = await read(outsider, "POST", "/snapshot/copyWithNewParent", { notepadRid: target, snapshots: { a: snapshots.a } });
	expect(copied.snapshots).toEqual({});
	expect((await read(viewer, "GET", `/snapshot/${snapshots.a}`)).snapshotContent.snapshotImage).toBe("aGk=");
});

test("the notepad behind a template follows the access of the template", async () => {
	const { createdNotepadTemplateRid: rid } = await read(owner, "PUT", "/notepad/createNotepadTemplate", { notepadTemplateName: crypto.randomUUID(), parentRid: project, contents: contents("original") });
	const { notepadRid } = await read(viewer, "GET", `/notepad/template/${rid}`);
	expect(await read(viewer, "POST", `/notepad/${notepadRid}/text`, {})).toBe("original");
	const attempts = [
		["POST", `/notepad/document/${notepadRid}`, { contents: contents("defaced") }],
		["PUT", `/notepad/${notepadRid}/notepad-version`, { newContents: contents("defaced") }],
		["POST", `/notepad/${notepadRid}/lock`, {}],
		["PUT", `/notepad/settings/${notepadRid}`, { settings: { printOptions: { orientation: "LANDSCAPE" } } }],
		["PUT", "/notepad/updateNotepadLinks", { notepadRid, links: [] }],
	] as const;
	for (const [method, path, data] of attempts) {
		expect((await call(viewer, method, path, data)).status).toBe(403);
		expect((await call(outsider, method, path, data)).status).toBe(404);
	}
	expect((await call(outsider, "GET", `/notepad/${notepadRid}`)).status).toBe(404);
	expect(await textOf(notepadRid)).toBe("original");
	await read(owner, "PUT", `/notepad/${notepadRid}/notepad-version`, { newContents: contents("edited") });
	expect(await textOf(notepadRid)).toBe("edited");
	expect((await userContext.run(outsider, () => notepadSocketRefusal(notepadRid)))?.status).toBe(404);
	expect(await userContext.run(viewer, () => notepadSocketRefusal(notepadRid))).toBeUndefined();
});
