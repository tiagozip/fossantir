import { expect, test } from "bun:test";
import { kvGet } from "../db";
import notepad, { flushNotepads } from "../services/notepad";

const call = async (path: string, method = "GET", payload: unknown = {}) => {
	const fullPath = path.startsWith("/notepad/api/") ? path : `/notepad/api${path}`;
	const url = new URL(`http://localhost${fullPath}`);
	const response = await notepad.handle({ path: fullPath, url, method, req: new Request(url, { method }), body: async () => payload });
	expect(response?.status).toBe(200);
	return response!.json();
};
const contents = (text: string) => JSON.stringify([{ type: "paragraph", children: [{ text }] }]);

test("autosaved documents, markdown and template creation retain input", async () => {
	const created = await call("/notepad/createAutosavedCompassNotepad", "PUT", { notepadName: "autosaved", contents: contents("draft content") });
	expect((await call(`/notepad/${created.createdNotepadRid}`)).contents).toBe(contents("draft content"));
	const markdown = await call("/notepad/createCompassNotepadFromMarkdown", "PUT", { notepadName: "markdown", markdownContents: "first line\nsecond line" });
	expect(await call(`/notepad/${markdown.createdNotepadRid}/text`, "POST")).toBe("first line\nsecond line");
	for (const [path, method] of [
		["/notepad/createAutosavedNotepadTemplate", "PUT"],
		["/notepad/createAutosavedNotepadTemplateV2", "PUT"],
		["/notepad/template/create", "POST"],
	] as const) {
		const template = await call(path, method, { notepadName: path, contents: contents(`content for ${path}`) });
		const metadata = await call(`/notepad/template/${template.createdNotepadTemplateRid}`);
		expect((await call(`/notepad/${metadata.notepadRid}`)).contents).toBe(contents(`content for ${path}`));
	}
	await flushNotepads();
	expect((await kvGet<{ contents: string }>("notepad", created.createdNotepadRid))?.contents).toBe(contents("draft content"));
});

test("namespace defaults ignore the persisted override and deletion removes it", async () => {
	const namespace = crypto.randomUUID();
	const config = { namespaceConfig: { rowGeneratorConfig: { maxInTopLevelGenerator: 3 } } };
	const defaults = await call(`/notepad/config/namespace/defaults/${namespace}`);
	expect(defaults.rowGeneratorConfig.maxInTopLevelGenerator).toBe(100);
	await call(`/notepad/config/namespace/${namespace}`, "PUT", config);
	expect(await call(`/notepad/config/namespace/defaults/${namespace}`)).toEqual(defaults);
	expect((await call(`/notepad/config/namespace/${namespace}`)).namespaceConfig).toEqual(config.namespaceConfig);
	await call(`/notepad/config/namespace/${namespace}`, "DELETE");
	expect((await call(`/notepad/config/namespace/${namespace}`)).namespaceConfig).toEqual({});
	expect(await kvGet("notepad-namespace-config", namespace)).toBeUndefined();
});

test("snapshot creation retains image bytes and source metadata", async () => {
	const created = await call("/notepad/api/snapshot", "PUT", { snapshots: { chart: { sourceRid: "chart-source", snapshotImage: "aGk=", dataUriPrefix: "data:image/png;base64" } } });
	const snapshot = await call(`/snapshot/${created.snapshots.chart}`);
	expect(snapshot.sourceRid).toBe("chart-source");
	expect(snapshot.snapshotContent.snapshotImage).toBe("aGk=");
	await flushNotepads();
	expect((await kvGet<{ sourceRid: string }>("notepad-snapshot", created.snapshots.chart))?.sourceRid).toBe("chart-source");
});
