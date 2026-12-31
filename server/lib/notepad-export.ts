import { pdfTextWidth } from "./pdf-font-widths";
import { zip } from "./xlsx-writer";

type Node = {
	type?: string;
	text?: string;
	bold?: boolean;
	italic?: boolean;
	underline?: boolean;
	children?: Node[];
};
type Run = { text: string; href?: string; bold?: boolean; italic?: boolean; underline?: boolean };
type Block = { level: number; runs: Run[] };

const headingLevel = (type = "") => {
	const match = /(?:heading|h)[-_]?(one|two|three|[1-6])/i.exec(type);
	if (match) return { one: 1, two: 2, three: 3 }[match[1].toLowerCase()] ?? Number(match[1]);
	return /title/i.test(type) ? 1 : 0;
};

const runsOf = (node: Node): Run[] =>
	typeof node.text === "string"
		? [{ text: node.text, bold: node.bold, italic: node.italic, underline: node.underline }]
		: (node.children ?? []).flatMap(runsOf);

const blocksOf = (nodes: Node[]): Block[] =>
	nodes.flatMap((node) => {
		const kids = node.children ?? [];
		if (kids.some((kid) => typeof kid.text !== "string")) {
			const nested = blocksOf(kids.filter((kid) => typeof kid.text !== "string"));
			const inline = kids.filter((kid) => typeof kid.text === "string");
			return inline.some((kid) => kid.text)
				? [{ level: headingLevel(node.type), runs: inline.flatMap(runsOf) }, ...nested]
				: nested;
		}
		return [{ level: headingLevel(node.type), runs: runsOf(node) }];
	});

export const notepadBlocks = (contents: string): Block[] => {
	try {
		const parsed = JSON.parse(contents);
		return Array.isArray(parsed) ? blocksOf(parsed) : [];
	} catch {
		return [];
	}
};

const xml = (text: string) =>
	[...text]
		.filter((ch) => {
			const code = ch.codePointAt(0) ?? 0;
			return code === 9 || code === 10 || code === 13 || (code >= 32 && code <= 0xd7ff) || (code >= 0xe000 && code <= 0xfffd) || (code >= 0x10000 && code <= 0x10ffff);
		})
		.join("")
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;");

const docxRun = (value: string) =>
	value
		.replace(/\r\n?/g, "\n")
		.split(/([\t\n])/)
		.filter(Boolean)
		.map((part) => (part === "\t" ? "<w:tab/>" : part === "\n" ? "<w:br/>" : `<w:t xml:space="preserve">${xml(part)}</w:t>`))
		.join("");

export const writeDocx = (title: string, blocks: Block[]) => {
	const links = new Map<string, string>();
	const paragraphs = [{ level: 1, runs: [{ text: title }] }, ...blocks]
		.map(({ level, runs }) => {
			const style = level ? `<w:pPr><w:pStyle w:val="Heading${Math.min(level, 3)}"/></w:pPr>` : "";
			const body = runs
				.map((run) => {
					const props = `${run.bold ? "<w:b/>" : ""}${run.italic ? "<w:i/>" : ""}${run.underline ? '<w:u w:val="single"/>' : ""}`;
					const content = docxRun(run.text);
					const text = `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ""}${content || '<w:t xml:space="preserve"/>'}</w:r>`;
					const href = exportUrl(run.href);
					if (!href) return text;
					const id = links.get(href) ?? `rId${links.size + 2}`;
					links.set(href, id);
					return `<w:hyperlink r:id="${id}">${text}</w:hyperlink>`;
				})
				.join("");
			return `<w:p>${style}${body}</w:p>`;
		})
		.join("");
	const heading = (n: number, size: number) =>
		`<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${size}"/></w:rPr></w:style>`;
	const ns = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
	const relationships = [...links].map(([href, id]) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${xml(href).replace(/"/g, "&quot;")}" TargetMode="External"/>`).join("");
	const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
	const files: Record<string, string> = {
		"[Content_Types].xml": `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`,
		"_rels/.rels": `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
		"word/_rels/document.xml.rels": `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${relationships}</Relationships>`,
		"word/styles.xml": `${head}<w:styles ${ns}><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:pPr><w:spacing w:after="120"/></w:pPr><w:rPr><w:sz w:val="22"/></w:rPr></w:style>${heading(1, 36)}${heading(2, 30)}${heading(3, 26)}</w:styles>`,
		"word/document.xml": `${head}<w:document ${ns}${links.size ? ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"' : ""}><w:body>${paragraphs}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`,
	};
	return zip(Object.entries(files).map(([name, data]) => ({ name, data: Buffer.from(data) })));
};

const exportUrl = (value: string | undefined) => {
	if (!value) return undefined;
	try {
		const url = new URL(value);
		if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
		return url.href.replace(/%(?![0-9a-f]{2})/gi, "%25").replace(/^(https?:\/\/)([^/?#]+)(.*)$/, (_, scheme: string, authority: string, rest: string) => {
			const [path, ...fragment] = rest.split("#");
			const encode = (value: string, pattern = /[\\[\]|^`{}]/g) => value.replace(pattern, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
			return scheme + encode(authority, /["`{}]/g) + encode(path + (fragment.length ? `#${fragment.join("%23")}` : ""));
		});
	} catch {
		return undefined;
	}
};

const winAnsi = (text: string) =>
	[...text]
		.map((ch) => {
			const code = ch.charCodeAt(0);
			if (ch === "(" || ch === ")" || ch === "\\") return `\\${ch}`;
			if (code >= 32 && code < 127) return ch;
			if (code >= 160 && code < 256) return `\\${code.toString(8).padStart(3, "0")}`;
			return "?";
		})
		.join("");

export const writePdf = (title: string, blocks: Block[]) => {
	const width = 595;
	const height = 842;
	const margin = 56;
	const lines: { text: string; size: number; bold: boolean; gap: number; links: { start: number; length: number; href: string }[] }[] = [];
	for (const { level, runs } of [{ level: 1, runs: [{ text: title }] }, ...blocks]) {
		const size = [11, 20, 16, 13][Math.min(level, 3)];
		const bold = level > 0 || (runs.length > 0 && runs.every((run) => run.bold || !run.text));
		const maxWidth = width - margin * 2;
		const text = runs.map((run) => run.text).join("");
		const destinations = new Map<number, string>();
		let offset = 0;
		for (const run of runs) {
			const href = exportUrl(run.href);
			if (href) for (let i = 0; i < run.text.length; i++) destinations.set(offset + i, href);
			offset += run.text.length;
		}
		let current = "";
		let currentWidth = 0;
		let links: { start: number; length: number; href: string }[] = [];
		let gap = level ? size * 0.8 : 0;
		const push = () => {
			lines.push({ text: current, size, bold, gap, links });
			gap = 0;
			current = "";
			currentWidth = 0;
			links = [];
		};
		const append = (ch: string, source: number) => {
			const charWidth = pdfTextWidth(ch, size, bold);
			if (current && currentWidth + charWidth > maxWidth) push();
			const href = destinations.get(source);
			if (href) {
				const last = links.at(-1);
				if (last?.href === href && last.start + last.length === current.length) last.length += ch.length;
				else links.push({ start: current.length, length: ch.length, href });
			}
			current += ch;
			currentWidth += charWidth;
		};
		for (const match of text.matchAll(/\S+/g)) {
			const word = match[0];
			if (current && currentWidth + pdfTextWidth(` ${word}`, size, bold) > maxWidth) push();
			if (current) append(" ", match.index - 1);
			let position = match.index;
			for (const ch of word) {
				append(ch, position);
				position += ch.length;
			}
		}
		push();
		lines.push({ text: "", size: 6, bold: false, gap: 0, links: [] });
	}
	const pages: { content: string; links: { x1: number; y1: number; x2: number; y2: number; href: string }[] }[] = [];
	let ops: string[] = [];
	let pageLinks: { x1: number; y1: number; x2: number; y2: number; href: string }[] = [];
	let y = height - margin;
	for (const line of lines) {
		const step = line.size * 1.35 + line.gap;
		if (y - step < margin && ops.length) {
			pages.push({ content: ops.join("\n"), links: pageLinks });
			ops = [];
			pageLinks = [];
			y = height - margin;
		}
		y -= step;
		if (line.text) {
			ops.push(`BT /${line.bold ? "F2" : "F1"} ${line.size} Tf ${margin} ${y.toFixed(1)} Td (${winAnsi(line.text)}) Tj ET`);
			for (const link of line.links) {
				const x1 = margin + pdfTextWidth(line.text.slice(0, link.start), line.size, line.bold);
				pageLinks.push({ x1, y1: y - line.size * 0.2, x2: x1 + pdfTextWidth(line.text.slice(link.start, link.start + link.length), line.size, line.bold), y2: y + line.size, href: link.href });
			}
		}
	}
	pages.push({ content: ops.join("\n"), links: pageLinks });
	const objects: string[] = [
		"<< /Type /Catalog /Pages 2 0 R >>",
		"",
		"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
		"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
	];
	const kids: number[] = [];
	for (const page of pages) {
		const stream = Buffer.from(page.content, "latin1");
		objects.push(`<< /Length ${stream.length} >>\nstream\n${page.content}\nendstream`);
		const contentId = objects.length;
		const annotationIds: number[] = [];
		for (const link of page.links) {
			objects.push(`<< /Type /Annot /Subtype /Link /Rect [${link.x1.toFixed(2)} ${link.y1.toFixed(2)} ${link.x2.toFixed(2)} ${link.y2.toFixed(2)}] /Border [0 0 0] /A << /S /URI /URI (${winAnsi(link.href)}) >> >>`);
			annotationIds.push(objects.length);
		}
		objects.push(
			`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R${annotationIds.length ? ` /Annots [${annotationIds.map((id) => `${id} 0 R`).join(" ")}]` : ""} >>`,
		);
		kids.push(objects.length);
	}
	objects[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;
	let out = "%PDF-1.4\n";
	const offsets = objects.map((body, i) => {
		const at = Buffer.byteLength(out, "latin1");
		out += `${i + 1} 0 obj\n${body}\nendobj\n`;
		return at;
	});
	const xref = Buffer.byteLength(out, "latin1");
	out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
	return Buffer.from(out, "latin1");
};
