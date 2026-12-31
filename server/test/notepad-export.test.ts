import { expect, test } from "bun:test";
import { inflateRawSync } from "node:zlib";
import { dispatch, loadServices } from "../router";
import { createNotepad } from "../services/notepad";

await loadServices();

const run = async (method: string, path: string, body?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method, body: body ? JSON.stringify(body) : undefined });
	return (await dispatch(req, url, url.pathname)) as Response | undefined;
};

const contents = JSON.stringify([
	{ type: "heading-one", children: [{ text: "Quarterly <review>" }] },
	{ type: "paragraph", children: [{ text: "Revenue " }, { text: "grew", bold: true }, { text: " (fast) café" }] },
	{ type: "flat-list", children: [{ type: "flat-list-item", children: [{ text: "first item" }] }] },
]);

const exportOf = async (format: string, rid: string) => {
	const start = await run("POST", `/notepad/api/notepad/export/${format}`, { notepadRid: rid });
	expect(start?.status).toBe(200);
	const job = await start?.json();
	const res = await run("GET", `/notepad/api/notepad/export/${format}/${job}`);
	expect(res?.status).toBe(200);
	return res as Response;
};

const unzipEntry = (zip: Buffer, name: string) => {
	let at = 0;
	while (zip.readUInt32LE(at) === 0x04034b50) {
		const size = zip.readUInt32LE(at + 18);
		const nameLength = zip.readUInt16LE(at + 26);
		const extra = zip.readUInt16LE(at + 28);
		const entry = zip.subarray(at + 30, at + 30 + nameLength).toString();
		const start = at + 30 + nameLength + extra;
		if (entry === name) return inflateRawSync(zip.subarray(start, start + size)).toString();
		at = start + size;
	}
	return undefined;
};

test("word export is a docx package with headings and formatting", async () => {
	const rid = createNotepad("Export test", undefined, contents);
	const res = await exportOf("word", rid);
	expect(res.headers.get("content-type")).toBe(
		"application/vnd.openxmlformats-officedocument.wordprocessingml.document",
	);
	expect(res.headers.get("content-disposition")).toContain("Export test.docx");
	const zip = Buffer.from(await res.arrayBuffer());
	expect(unzipEntry(zip, "[Content_Types].xml")).toContain("wordprocessingml.document.main+xml");
	const doc = unzipEntry(zip, "word/document.xml") ?? "";
	expect(doc).toContain('<w:pStyle w:val="Heading1"/>');
	expect(doc).toContain("Quarterly &lt;review&gt;");
	expect(doc).toContain('<w:rPr><w:b/></w:rPr><w:t xml:space="preserve">grew</w:t>');
	expect(doc).toContain("first item");
});

test("pdf export is a valid paginated pdf", async () => {
	const rid = createNotepad("Export test", undefined, contents);
	const res = await exportOf("pdf", rid);
	expect(res.headers.get("content-type")).toBe("application/pdf");
	const pdf = Buffer.from(await res.arrayBuffer()).toString("latin1");
	expect(pdf.startsWith("%PDF-1.4")).toBe(true);
	expect(pdf.trimEnd().endsWith("%%EOF")).toBe(true);
	expect(pdf).toContain("(Quarterly <review>) Tj");
	expect(pdf).toContain("\\(fast\\) caf\\351");
	const xref = Number(/startxref\n(\d+)/.exec(pdf)?.[1]);
	expect(pdf.slice(xref, xref + 4)).toBe("xref");
	const long = JSON.stringify(
		Array.from({ length: 200 }, (_, i) => ({ type: "paragraph", children: [{ text: `line ${i}` }] })),
	);
	const big = await exportOf("pdf", createNotepad("Long", undefined, long));
	const text = Buffer.from(await big.arrayBuffer()).toString("latin1");
	expect(Number(/\/Count (\d+)/.exec(text)?.[1])).toBeGreaterThan(1);
});

test("print-to-pdf render path downloads the formatted pdf", async () => {
	const rid = createNotepad("Render test", undefined, contents);
	const submit = await run("PUT", `/notepad/api/notepad/render/${rid}`, { renderOptions: {} });
	const preview = await submit?.json();
	const res = await run("GET", `/resource-renderer/api/render/${preview}/download`);
	expect(res?.status).toBe(200);
	const pdf = Buffer.from(await (res as Response).arrayBuffer()).toString("latin1");
	expect(pdf).toContain("(Render test) Tj");
	expect(pdf).toContain("/Helvetica-Bold");
	expect(pdf).toContain("(first item) Tj");
});
