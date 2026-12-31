import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);
import { kvGet } from "../db";
import { listNotifications } from "../services/notifications";
import notepad from "../services/notepad";
import report from "../services/report";
import { notepadBlocks, writeDocx } from "../lib/notepad-export";

const call = async (path: string, method = "GET", payload: unknown = {}) => {
 const url = new URL(`http://localhost${path.startsWith("/notepad/api/") ? path : `/notepad/api${path}`}`);
 const result = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: method === "GET" ? undefined : JSON.stringify(payload) }), url, url.pathname);
 if (!result) throw new Error(`unhandled ${path}`);
 return result;
};
const contents = (text: string) => JSON.stringify([{type: "paragraph", children: [{text}]}]);

test("notepad operations use documents, templates, attachments and notifications", async () => {
 const embedded = await (await call("/notepad/createEmbeddedNotepad", "POST", {notepadName: "embedded", contents: contents("hello")})).json();
 const rid = embedded.createdNotepadRid;
 expect((await (await call(`/notepad/document/v2/${rid}`)).json()).contents).toBe(contents("hello"));
 expect(await (await call(`/notepad/${rid}/text`, "POST")).json()).toBe("hello");
 expect((await (await call(`/notepad/metadata/${rid}`)).json()).rid).toBe(rid);
 expect((await (await call(`/notepad/settings/${rid}`)).json()).printOptions.orientation).toBe("PORTRAIT");
 expect((await call(`/notepad/permissions/missing`)).status).toBe(404);
 expect((await (await call(`/notepad/permissions/${rid}`)).json()).canEdit).toBe(true);
 expect((await call(`/notepad/${rid}/lock`, "POST")).status).toBe(200);
 expect((await (await call(`/notepad/metadata/${rid}`)).json()).isLocked).toBe(true);
 expect((await (await call(`/notepad/permissions/${rid}`)).json()).canEdit).toBe(false);
 expect((await call(`/notepad/${rid}/unlock`, "POST")).status).toBe(200);
 expect((await (await call(`/notepad/metadata/${rid}`)).json()).isLocked).toBe(false);
 expect((await (await call(`/notepad/token/${rid}`)).json()).token.length).toBe(64);
 expect((await call(`/notepad/token/missing`)).status).toBe(404);
 const converted = await (await call("/notepad/convertContent", "POST", {notepadRid: rid, notepadContents: contents("hello"), targetDocumentSchemaVersion: "SLATE_YJS_CORE_1_0_2"})).json();
 expect(JSON.parse(converted)[0].children[0].text).toBe("hello");
 const stripped = await (await call("/notepad/convertContent", "POST", {notepadRid: rid, notepadContents: JSON.stringify([{type: "paragraph", comments: ["a"], children: [{text: "different"}]}]), targetDocumentSchemaVersion: "SLATE_YJS_CORE_1_0_2", dropComments: true})).json();
 expect(JSON.parse(stripped)[0].comments).toBeUndefined();
 expect(JSON.parse(stripped)[0].children[0].text).toBe("different");
 expect((await (await call("/notepad/getCompatibleDocumentSchemaVersions", "PUT", {notepadRid: rid})).json()).documentSchemaVersions).toEqual(["SLATE_YJS_CORE_1_0_2"]);
 expect((await (await call("/notepad/getCompatibleDocumentSchemaVersions", "PUT", {targetDocumentSchemaVersion: "bad"})).json()).documentSchemaVersions).toEqual([]);
 const image = "aGVsbG8=";
 const snapshots = await (await call("/notepad/api/uploadMedia", "POST", {notepadRid: rid, snapshots: {a: {snapshotImage: image}}})).json();
 expect((await (await call(`/snapshot/${snapshots.snapshots.a}`)).json()).snapshotContent.snapshotImage).toBe(image);
 expect((await kvGet<{ snapshotContent: { snapshotImage: string } }>("notepad-snapshot", snapshots.snapshots.a))?.snapshotContent.snapshotImage).toBe(image);
 const uploaded = await (await call("/notepad/api/uploadExportMedia", "PUT", {notepadRid: rid, jobRid: "export-test", widgetSnapshots: {a: {snapshotImage: image}}})).json();
 expect((await kvGet<{ snapshots: Record<string, string> }>("notepad-export-media", "export-test"))?.snapshots.a).toBe(uploaded.snapshots.a);
 const count = listNotifications().length;
 expect((await call("/notifications/mentions", "POST", {mentionedUsers: ["78cdaabc-5f0d-49d8-a4c1-5251f635f027"], source: {type: "notepad", notepad: {notepadRid: rid}}})).status).toBe(200);
 expect(listNotifications().length).toBe(count + 1);
 const word = writeDocx("test", notepadBlocks(contents("word content")));
 const imported = await (await call("/notepad/createCompassNotepadFromWord", "POST", {notepadName: "word", fileContents: Buffer.from(word).toString("base64")})).json();
 expect(await (await call(`/notepad/${imported.createdNotepadRid}/text`, "POST")).json()).toContain("word content");
 const template = (await (await call("/notepad/createNotepadTemplate", "PUT", {notepadTemplateName: "template", contents: contents("Hello {{who}}")})).json()).createdNotepadTemplateRid;
 expect((await (await call(`/notepad/template/${template}/load`, "POST")).json()).contents).toBe(contents("Hello {{who}}"));
 const preview = await (await call(`/notepad/template/${template}/preview`, "POST", {contents: contents("new {{who}}"), parameters: []})).json();
 expect(preview.contents).toBe(contents("new {{who}}"));
 expect((await (await call(`/notepad/template/${template}/load`, "POST")).json()).contents).toBe(contents("Hello {{who}}"));
 await call(`/notepad/template/${template}/edit`, "POST", {contents: contents("new {{who}}"), parameters: []});
 expect((await (await call(`/notepad/template/${template}/load`, "POST")).json()).contents).toBe(contents("new {{who}}"));
 const savedTemplate = await kvGet<{ notepadRid: string; version: number }>("notepad-template", template);
 expect(savedTemplate?.version).toBeGreaterThan(0);
 if (!savedTemplate) throw new Error("edited template was not persisted");
 expect((await kvGet<{ contents: string }>("notepad", savedTemplate.notepadRid))?.contents).toBe(contents("new {{who}}"));
 const insertion = {type: "insertBlocks", insertBlocks: {location: {type: "start", start: {}}, newContent: [{type: "textBlock", id: "inserted", textBlock: {type: "PARAGRAPH", inlines: [{type: "text", text: {text: "inserted line"}}]}}]}};
 const editedPreview = await (await call(`/notepad/template/${template}/preview`, "POST", {edits: [insertion]})).json();
 expect(editedPreview.template.children[0].textBlock.inlines[0].text.text).toBe("inserted line");
 await call(`/notepad/template/${template}/edit`, "POST", {edits: [insertion]});
 const removal = await call(`/notepad/template/${template}/edit`, "POST", {edits: [{type: "removeBlock", removeBlock: {elementId: "inserted"}}]});
 expect(removal.status).toBe(200);
 for (const path of ["/notepad/template/generateNotepadFromTemplate", "/notepad/template/generateNotepadFromTemplate/v2"]) {
  const generated = await (await call(path, "PUT", {notepadTemplateRid: template, generatedNotepadName: "output", parameters: {who: "Ada"}})).json();
  expect(await (await call(`/notepad/${generated}/text`, "POST")).json()).toBe("new Ada");
 }
 const temporary = await (await call("/notepad/template/generateTemporaryNotepadFromTemplate", "PUT", {notepadTemplateRid: template, parameters: {who: "Ada"}})).json();
 expect((await (await call(`/temp-notepad/${temporary}`)).json()).contents).toBe(contents("new Ada"));
 const job = await (await call("/notepad/templateGenerationJob", "POST", {notepadTemplateRid: template, parameters: {who: "Grace"}})).json();
 const status = await (await call(`/notepad/templateGenerationJob/${job.jobRid}`)).json();
 expect(await (await call(`/notepad/${status.result.generatedNotepadRid}/text`, "POST")).json()).toBe("new Grace");
 expect((await kvGet<{ contents: string }>("notepad", status.result.generatedNotepadRid))?.contents).toBe(contents("new Grace"));
 const rendered = await (await call("/notepad/api/renderAndUploadAttachment", "POST", {notepadRid: rid, reportRid: "ri.report.main.report.test"})).json();
 const reportUrl = new URL(`http://localhost/foundry-report/api/attachments/upload/v2/ri.report.main.report.test?filename=picture.png&mediaType=image/png`);
 const attachment = await report.handle({req: new Request(reportUrl, {method: "POST", body: "image"}), url: reportUrl, path: reportUrl.pathname, method: "POST", body: async () => ({})});
 if (!attachment) throw new Error("attachment upload unhandled");
 const attachmentRid = (await attachment.json()).attachmentRid;
 expect(rendered.attachmentRid).toBeTruthy();
 const pdfUrl = new URL(`http://localhost/foundry-report/api/attachments/${rendered.attachmentRid}`);
 const pdf = await report.handle({req: new Request(pdfUrl), url: pdfUrl, path: pdfUrl.pathname, method: "GET", body: async () => ({})});
 expect(pdf?.status).toBe(200);
 if (!pdf) throw new Error("rendered attachment missing");
 expect(await pdf.text()).toStartWith("%PDF-");
 const copied = await (await call("/notepad/api/createSnapshotsFromReportAttachmentRids", "POST", {notepadRid: rid, reportAttachmentRids: [attachmentRid, rendered.attachmentRid]})).json();
 expect((await (await call(`/snapshot/${copied.results[attachmentRid]}`)).json()).snapshotContent.snapshotImage).toBe(Buffer.from("image").toString("base64"));
 expect(copied.results[rendered.attachmentRid]).toBeUndefined();
 expect((await kvGet<{ contents: string }>("notepad", imported.createdNotepadRid))?.contents).toContain("word content");
});

test("notepad operations do not claim sibling paths", async () => {
 for (const [path, method] of [
  ["/notepad/api/notepad/createCompassNotepadFromWord", "POST"],
  ["/notepad/api/notepad/createEmbeddedNotepad", "POST"],
  ["/notepad/api/notepad/templateGenerationJob", "POST"],
  ["/notepad/api/notifications/mentions", "POST"],
  ["/notepad/api/uploadMedia", "POST"],
  ["/notepad/api/uploadExportMedia", "PUT"],
  ["/notepad/api/renderAndUploadAttachment", "POST"],
  ["/notepad/api/createSnapshotsFromReportAttachmentRids", "POST"],
 ] as const) {
  const url = new URL(`http://localhost${path}/unknown/leaf`);
  expect(await notepad.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => ({}) })).toBeUndefined();
 }
});
