import { expect, test } from "bun:test";
import { inflateRawSync } from "node:zlib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { exportDossier } from "../lib/gotham-dossier";
import { writeDocx, writePdf } from "../lib/notepad-export";

const entriesOf = (archive: Buffer) => {
	const entries: Record<string, string> = {};
	for (let at = 0; archive.readUInt32LE(at) === 0x04034b50; ) {
		const size = archive.readUInt32LE(at + 18);
		const length = archive.readUInt16LE(at + 26);
		const name = archive.subarray(at + 30, at + 30 + length).toString();
		const start = at + 30 + length + archive.readUInt16LE(at + 28);
		entries[name] = inflateRawSync(archive.subarray(start, start + size)).toString();
		at = start + size;
	}
	return entries;
};

test("Word export preserves linked evidence and formatting through external relationships", () => {
	const entries = entriesOf(exportDossier("Evidence", [
		{ type: "p", spans: [{ text: "Source page", href: "https://example.org/report?id=2&view=full", bold: true }, { text: " continuation", href: "https://example.org/report?id=2&view=full", italic: true }] },
		{ type: "p", spans: [{ text: "Second source", href: 'https://example.org/?q="quoted"' }, { object: "inv_people/P1", label: "Anja Vold" }] },
	], "word"));
	const doc = entries["word/document.xml"];
	const rels = entries["word/_rels/document.xml.rels"];
	expect(doc).toContain('xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"');
	expect(doc.match(/<w:hyperlink r:id="rId2"/g)).toHaveLength(2);
	expect(doc).toContain('<w:b/>');
	expect(doc).toContain('<w:i/>');
	expect(doc).toContain('Anja Vold');
	expect(rels).toContain('Target="https://example.org/report?id=2&amp;view=full" TargetMode="External"');
	expect(rels).toContain('Target="https://example.org/?q=%22quoted%22"');
	expect(rels.match(/relationships\/hyperlink/g)).toHaveLength(2);
});

test("Word writer escapes relationship attributes and excludes unsafe or relative URLs", () => {
	const archive = writeDocx("Safety", [{ level: 0, runs: [
		{ text: "Safe", href: 'https://example.org/?q="quoted"&next=<value>' },
		{ text: "Unsafe", href: "javascript:alert(1)" },
		{ text: "Relative", href: "/workspace/dossier" },
	] }]);
	const entries = entriesOf(archive);
	const rels = entries["word/_rels/document.xml.rels"];
	expect(rels).toContain('Target="https://example.org/?q=%22quoted%22&amp;next=%3Cvalue%3E"');
	expect(rels).not.toContain("javascript:");
	expect(rels).not.toContain("/workspace/dossier");
	expect(entries["word/document.xml"].match(/<w:hyperlink /g)).toHaveLength(1);
	expect(entries["word/document.xml"]).toContain("Unsafe");
	expect(entries["word/document.xml"]).toContain("Relative");
});

test("Word hyperlink targets encode literal percent signs without double encoding valid escapes", () => {
	const entries = entriesOf(exportDossier("Percent escapes", [{ type: "p", spans: [
		{ text: "Literal percent", href: "https://example.org/report%draft?q=25%&path=%2F" },
		{ text: "Already encoded", href: "https://example.org/report%25draft?q=25%25&path=%2F" },
	] }], "word"));
	const rels = entries["word/_rels/document.xml.rels"];
	expect(rels).toContain('Target="https://example.org/report%25draft?q=25%25&amp;path=%2F"');
	expect(rels.match(/relationships\/hyperlink/g)).toHaveLength(1);
	expect(entries["word/document.xml"].match(/<w:hyperlink r:id="rId2"/g)).toHaveLength(2);
});

test("Word hyperlink targets encode raw delimiters that browsers leave in URLs", () => {
	const entries = entriesOf(writeDocx("Strict URI", [{ level: 0, runs: [
		{ text: "Raw delimiters", href: "https://example.org/a[b]c?q=one|two#frag^ment" },
		{ text: "Encoded delimiters", href: "https://example.org/a%5Bb%5Dc?q=one%7Ctwo#frag%5Ement" },
		{ text: "IPv6 host", href: "https://[::1]/a[b]#first#second" },
	] }]));
	const rels = entries["word/_rels/document.xml.rels"];
	expect(rels).toContain('Target="https://example.org/a%5Bb%5Dc?q=one%7Ctwo#frag%5Ement"');
	expect(rels).toContain('Target="https://[::1]/a%5Bb%5D#first%23second"');
	expect(rels.match(/relationships\/hyperlink/g)).toHaveLength(2);
	expect(entries["word/document.xml"].match(/<w:hyperlink r:id="rId2"/g)).toHaveLength(2);
});

test("documents without URLs retain ordinary runs and no hyperlink relationships", () => {
	const entries = entriesOf(writeDocx("Plain", [{ level: 0, runs: [{ text: "Text", underline: true }] }]));
	expect(entries["word/document.xml"]).toContain('<w:rPr><w:u w:val="single"/></w:rPr><w:t xml:space="preserve">Text</w:t>');
	expect(entries["word/document.xml"]).not.toContain("<w:hyperlink");
	expect(entries["word/_rels/document.xml.rels"]).not.toContain("relationships/hyperlink");
});

test("PDF export emits positioned external link annotations and omits unsafe schemes", async () => {
	const pdf = exportDossier("PDF links", [
		{ type: "p", spans: [{ text: "Before " }, { text: "source link", href: "https://example.org/a[b]?id=(2)" }, { text: " after" }] },
		...Array.from({ length: 45 }, (_, i) => ({ type: "p" as const, spans: [{ text: `Line ${i}` }] })),
		{ type: "p", spans: [{ text: "Second page", href: "https://example.org/page-two" }] },
	], "pdf");
	const doc = await getDocument({ data: new Uint8Array(pdf) }).promise;
	expect(doc.numPages).toBeGreaterThan(1);
	const firstAnnotations = await (await doc.getPage(1)).getAnnotations();
	expect(firstAnnotations).toHaveLength(1);
	expect(firstAnnotations[0]?.url).toBe("https://example.org/a%5Bb%5D?id=(2)");
	expect(firstAnnotations[0]?.rect[0]).toBeGreaterThan(80);
	expect(firstAnnotations[0]?.rect[2]).toBeGreaterThan(firstAnnotations[0]?.rect[0] + 40);
	const lastAnnotations = await (await doc.getPage(doc.numPages)).getAnnotations();
	expect(lastAnnotations.map((a: { url?: string }) => a.url)).toEqual(["https://example.org/page-two"]);
	const wraps = writePdf("Wraps", [{ level: 0, runs: [
		{ text: "a".repeat(110), href: "https://example.org/long" },
		{ text: " and " },
		{ text: "part one", href: "https://example.org/split" },
		{ text: " part two", href: "https://example.org/split" },
	] }]);
	const wrapDoc = await getDocument({ data: new Uint8Array(wraps) }).promise;
	const wrapLinks = await (await wrapDoc.getPage(1)).getAnnotations();
	expect(wrapLinks.filter((link: { url?: string }) => link.url === "https://example.org/long")).toHaveLength(2);
	expect(wrapLinks.filter((link: { url?: string }) => link.url === "https://example.org/split")).toHaveLength(1);
	const wide = writePdf("Wide", [{ level: 0, runs: [{ text: "W".repeat(60) + " " }, { text: "Evidence", href: "https://example.org/visible" }] }]);
	const wideDoc = await getDocument({ data: new Uint8Array(wide) }).promise;
	const wideLink = (await (await wideDoc.getPage(1)).getAnnotations())[0];
	expect(wideLink?.url).toBe("https://example.org/visible");
	expect(wideLink?.rect[0]).toBeGreaterThanOrEqual(56);
	expect(wideLink?.rect[2]).toBeLessThanOrEqual(539);
	const authority = writeDocx("Authority", [{ level: 0, runs: [{ text: "Host", href: "https://a{b}.example/report" }, { text: "Quote", href: 'https://a"b.example/?q=a\\b#frag\\back' }] }]);
	expect(entriesOf(authority)["word/_rels/document.xml.rels"]).toContain('Target="https://a%7Bb%7D.example/report"');
	expect(entriesOf(authority)["word/_rels/document.xml.rels"]).toContain('Target="https://a%22b.example/?q=a%5Cb#frag%5Cback"');
	const unsafe = writePdf("Unsafe", [{ level: 0, runs: [{ text: "Blocked", href: "javascript:alert(1)" }, { text: " relative", href: "/workspace/dossier" }] }]);
	const unsafeDoc = await getDocument({ data: new Uint8Array(unsafe) }).promise;
	expect(await (await unsafeDoc.getPage(1)).getAnnotations()).toEqual([]);
	expect(unsafe.toString("latin1")).not.toContain("/Annots");
});

test("Word export preserves flattened table separators and supplementary characters", () => {
	const entries = entriesOf(exportDossier("Table report", [{ type: "p", spans: [{ text: "Col A\tCol B\nRow 2\t🛰️ & <draft>", bold: true, href: "https://example.org/table" }] }], "word"));
	const doc = entries["word/document.xml"];
	expect(doc).toContain('<w:hyperlink r:id="rId2"><w:r><w:rPr><w:b/></w:rPr>');
	expect(doc).toContain('<w:t xml:space="preserve">Col A</w:t><w:tab/><w:t xml:space="preserve">Col B</w:t><w:br/><w:t xml:space="preserve">Row 2</w:t><w:tab/><w:t xml:space="preserve">🛰️ &amp; &lt;draft&gt;</w:t>');
});
