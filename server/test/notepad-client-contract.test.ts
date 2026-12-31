import { afterAll, beforeAll, expect, test } from "bun:test";
import { loadServices } from "../router";
import { flushNotepads } from "../services/notepad";
import { accessFixture } from "./access-fixture";

const { owner, other, project, call, cleanup, suffix } = await accessFixture("notepad-contract");
const folder = project("notepads", owner);
const base = "/notepad/api";
const slate = (text: string) => [{ type: "paragraph", children: [{ text }] }];
const body = async (method: string, path: string, payload?: unknown) => {
	const { status, data } = await call(owner, method, `${base}${path}`, payload);
	expect(status).toBe(200);
	return data;
};
const createNotepad = async (nodes: unknown[], name = crypto.randomUUID()) =>
	(await body("PUT", "/notepad/createCompassNotepad", { notepadName: name, parentRid: folder, contents: JSON.stringify(nodes) })).createdNotepadRid as string;
const load = async (rid: string) => (await body("POST", `/notepad/document/v2/${rid}`, {})).document.children;
const contentsOf = async (rid: string) => JSON.parse((await body("GET", `/notepad/${rid}`)).contents);

beforeAll(loadServices);
afterAll(async () => {
	await flushNotepads();
	cleanup();
});

test("documents written by the client keep lists, links, tables, columns and images", async () => {
	const text = (value: string) => ({ type: "textBlock", textBlock: { type: "PARAGRAPH", inlines: [{ type: "text", text: { text: value } }], id: null, alignment: "LEFT" } });
	const document = {
		children: [
			{
				type: "textBlock",
				textBlock: {
					type: "PARAGRAPH",
					id: null,
					alignment: "LEFT",
					inlines: [
						{ type: "text", text: { text: "see " } },
						{ type: "inlineWidget", inlineWidget: { type: "HYPERLINK", id: null, config: { type: "hyperlink", hyperlink: { url: "https://example.com", text: [{ text: "the site", formatting: { bold: true } }] } } } },
					],
				},
			},
			{ type: "list", list: { type: "BULLETED", id: null, items: [{ nestLevel: 1, content: [{ type: "textInline", textInline: { text: "item one", formatting: { bold: true } } }], id: null, checked: null }] } },
			{ type: "blockWidget", blockWidget: { type: "IMAGE", id: null, size: { width: 320, height: 200 }, config: { type: "image", image: { name: "chart.png", snapshotRid: `ri.notepad.main.snapshot.${crypto.randomUUID()}` } } } },
			{ type: "table", table: { id: null, columnWidths: [100, 200], density: null, printConfig: null, rows: [{ id: null, rowGeneratorConfig: null, cells: [{ id: null, backgroundColor: null, children: [text("left")] }, { id: null, backgroundColor: "red", children: [text("right")] }] }] } },
			{ type: "columns", columns: { id: null, columnWidths: [1, 1], columns: [{ id: null, children: [text("first")] }, { id: null, children: [text("second")] }] } },
			{ type: "blockWidget", blockWidget: { type: "HORIZONTAL_RULE", id: null, config: { type: "horizontalRule", horizontalRule: {} } } },
		],
	};
	const { createdNotepadRid } = await body("POST", "/notepad/document", { notepadName: `document-${suffix}`, parentRid: folder, document });
	const nodes = await contentsOf(createdNotepadRid);
	expect(nodes.map((node: { type: string }) => node.type)).toEqual(["paragraph", "flat-list", "custom-section", "table", "column-layout", "custom-section"]);
	expect(nodes[0].children[1]).toMatchObject({ type: "hyperlink", url: "https://example.com", children: [{ text: "the site", bold: true }] });
	expect(nodes[1].children[0].children).toEqual([{ text: "item one", bold: true }]);
	expect(nodes[2]).toMatchObject({ sectionTypeId: "rich-text-editor.section.v1.stored-image-custom-section-plugin", sectionConfig: { version: 0, config: { name: "chart.png", sizeConfig: { width: "320", height: "200" } } } });
	const blocks = await load(createdNotepadRid);
	expect(blocks.map((block: { type: string }) => block.type)).toEqual(document.children.map((block) => block.type));
	expect(blocks[1].list.items[0].content).toEqual([{ type: "textInline", textInline: { text: "item one", formatting: { bold: true } } }]);
	expect(blocks[2].blockWidget.size).toEqual({ width: 320, height: 200 });
	expect(blocks[3].table.rows[0].cells[1]).toMatchObject({ backgroundColor: "red", children: [{ textBlock: { inlines: [{ text: { text: "right" } }] } }] });
	expect(blocks[4].columns.columns).toHaveLength(2);
});

test("a widget the document format cannot describe loads as a placeholder and survives an edit", async () => {
	const widget = { type: "custom-section", sectionTypeId: "rich-text-editor.section.v1.vertex-section-plugin", sectionConfig: { version: 0, config: { graphRid: "graph" } }, children: [{ text: "" }] };
	const rid = await createNotepad([widget, { type: "column-layout", config: { columnWidths: [1] }, children: [{ type: "grid-cell", config: {}, children: [widget] }] }]);
	const [block, columns] = await load(rid);
	expect(block.type).toBe("placeholder");
	expect(typeof block.placeholder.id).toBe("string");
	await body("POST", `/notepad/document/${rid}`, { edits: [{ type: "updateBlock", updateBlock: { updatedBlock: columns } }] });
	expect((await contentsOf(rid))[1].children[0].children[0]).toMatchObject(widget);
	const unknown = { edits: [{ type: "insertBlocks", insertBlocks: { location: { type: "start", start: {} }, newContent: [{ type: "sectionGenerator", sectionGenerator: { id: null, config: null, children: [] } }] } }] };
	expect((await call(owner, "POST", `${base}/notepad/document/${rid}`, unknown)).status).toBe(400);
});

test("a saved version is answered as the number that publishing and reverting take", async () => {
	const rid = await createNotepad(slate("first"));
	const { notepadVersion } = await body("PUT", `/notepad/${rid}/notepad-version`, { newContents: JSON.stringify(slate("converted")), versionName: "v" });
	expect(notepadVersion).toBe(1);
	await body("PUT", `/notepad/${rid}/notepad-version`, { newContents: JSON.stringify(slate("later")), versionName: "v2" });
	await body("POST", "/notepad/revert-to-version", { notepadRid: rid, version: notepadVersion });
	expect(await contentsOf(rid)).toEqual(slate("converted"));
});

test("templates publish the version they name, refuse a missing one and export to Word", async () => {
	const { createdNotepadTemplateRid: templateRid } = await body("PUT", "/notepad/createNotepadTemplate", { notepadTemplateName: `template-${suffix}`, parentRid: folder, contents: JSON.stringify(slate("published body")) });
	const { notepadRid } = await body("GET", `/notepad/template/${templateRid}`);
	const { notepadVersion } = await body("PUT", `/notepad/${notepadRid}/notepad-version`, { newContents: JSON.stringify(slate("published body")), versionName: "one" });
	await body("PUT", `/notepad/${notepadRid}/notepad-version`, { newContents: JSON.stringify(slate("draft body")), versionName: "two" });
	await body("PUT", `/notepad/publishTemplate/${templateRid}`, { notepadContentVersion: notepadVersion, versionName: "one", templatePublishVersion: 1, templateParameters: [] });
	const generate = (specifiedVersion: number) =>
		call(owner, "PUT", `${base}/notepad/template/generateTemporaryNotepadFromTemplate/v2`, { notepadTemplateRid: templateRid, templatePublishVersion: { type: "specifiedVersion", specifiedVersion }, parameters: {} });
	const missing = await generate(9);
	expect(missing.status).toBe(400);
	expect(missing.data.errorName).toBe("Notepad:UnableToGenerateNotepadFromTemplate");
	const temporaryRid = (await generate(1)).data;
	expect((await body("GET", `/temp-notepad/${temporaryRid}`)).contents).toContain("published body");
	for (const rid of [templateRid, temporaryRid]) {
		const job = await body("POST", "/notepad/export/word", { notepadRid: rid, widgetsLoadedMaxWaitTime: 60 });
		expect((await body("GET", `/notepad/export/word/status/${job}`)).status).toBe("COMPLETED");
	}
	await body("PUT", `/notepad/render/${temporaryRid}`, { renderOptions: { exportFormat: "PDF" } });
	expect((await call(other, "POST", `${base}/notepad/export/word`, { notepadRid: templateRid })).status).toBe(403);
	expect((await call(other, "POST", `${base}/notifications/mentions`, { mentionedUsers: [owner.id], source: { type: "notepad", notepad: { notepadRid } } })).status).toBe(403);
});

test("updates written for another document schema are refused by name", async () => {
	const rid = await createNotepad(slate("schema"));
	const update = (documentSchemaVersion: string) => call(owner, "POST", `${base}/notepad/${rid}/applyDocumentUpdates`, { updateId: "u", updates: [], documentSchemaVersion });
	expect((await update("SLATE_YJS_CORE_1_0_2")).status).toBe(200);
	const refused = await update("FLAT_LISTS");
	expect(refused.status).toBe(409);
	expect(refused.data.errorName).toBe("NotepadService:DocumentSchemaVersionMismatch");
});

test("markdown becomes headings, lists, links and tables", async () => {
	const markdownContents = "# Title\n\nSome **bold** and [a link](https://example.com)\n\n- one\n  - two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```\nlet x\n```";
	const { createdNotepadRid } = await body("PUT", "/notepad/createCompassNotepadFromMarkdown", { notepadName: `markdown-${suffix}`, parentRid: folder, markdownContents });
	const nodes = await contentsOf(createdNotepadRid);
	expect(nodes.map((node: { type: string }) => node.type)).toEqual(["heading-one", "paragraph", "flat-list", "table", "code-block"]);
	expect(nodes[1].children).toEqual([{ text: "Some " }, { text: "bold", bold: true }, { text: " and " }, { type: "hyperlink", url: "https://example.com", children: [{ text: "a link" }] }]);
	expect(nodes[2].children.map((item: { nestLevel: number }) => item.nestLevel)).toEqual([0, 1]);
	expect(nodes[3].children[1].children[1].children[0].children).toEqual([{ text: "2" }]);
	expect(nodes[4].children).toEqual([{ text: "let x" }]);
});
