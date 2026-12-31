import { chromium } from "playwright";
import { type SlideTemplate, templateSections, templateValues } from "../../web/gotham/slides-template";
import { zip } from "./xlsx-writer";

type Slide = { title: string; body: string; object?: { title: string; type: string; props: [string, string][] } };
export const MAX_EXPORT_SLIDES = 500;
export const MAX_EXPORT_TEXT = 2_000_000;
let activePdfs = 0;
const xml = (value: unknown) => String(value ?? "").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");
const header = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const ns = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const group = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const rels = (items: [string, string, string][]) => `${header}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.map(([id, type, target]) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`).join("")}</Relationships>`;

const slidesOf = (raw: unknown): Slide[] => (Array.isArray(raw) ? raw : []).map((value) => {
	const slide = value && typeof value === "object" ? value : {};
	const object = slide.object;
	const props = (Array.isArray(object?.props) ? object.props : []).filter((pair: unknown) => Array.isArray(pair) && pair.length === 2).map((pair: unknown[]) => [String(pair[0]), String(pair[1])] as [string, string]);
	const template = slide.template as SlideTemplate | undefined;
	const values = template?.definition ? templateValues(template, props) : {};
	const templateText = template?.definition ? templateSections(template, props).map((section) => [section.label, ...section.fields.map((field) => `${field.label}: ${typeof values[field.id] === "boolean" ? values[field.id] ? "Yes" : "No" : values[field.id]}`)].join("\n")).join("\n\n") : "";
	return { title: String(slide.title ?? ""), body: [String(slide.body ?? ""), templateText].filter(Boolean).join("\n\n"), ...(object && typeof object === "object" ? { object: { title: String(object.title ?? ""), type: String(object.type ?? ""), props } } : {}) };
});
const objectText = (slide: Slide) => slide.object ? [slide.object.title, slide.object.type, ...slide.object.props.map(([key, value]) => `${key}: ${value}`)].join("\n") : "";
const shape = (id: number, name: string, text: string, x: number, y: number, width: number, height: number, size: number, bold = false) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${width}" cy="${height}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr wrap="square"><a:normAutofit/></a:bodyPr><a:lstStyle/>${text.split("\n").map((line) => `<a:p><a:r><a:rPr lang="en-US" sz="${size}" b="${bold ? 1 : 0}"><a:solidFill><a:srgbClr val="1C2127"/></a:solidFill><a:latin typeface="Arial"/></a:rPr><a:t xml:space="preserve">${xml(line)}</a:t></a:r><a:endParaRPr lang="en-US" sz="${size}"/></a:p>`).join("")}</p:txBody></p:sp>`;

export const exportSize = (raw: unknown, title = "") => {
	const slides = Array.isArray(raw) ? raw : [];
	if (slides.length > MAX_EXPORT_SLIDES) return "slides" as const;
	let budget = MAX_EXPORT_TEXT - title.length * Math.max(slides.length, 1);
	const pending = [slides as unknown];
	while (pending.length) {
		const value = pending.pop();
		budget -= typeof value === "string" ? value.length + 1 : 1;
		if (budget < 0) return "text" as const;
		if (value && typeof value === "object") {
			for (const key in value) {
				if (!Object.hasOwn(value, key)) continue;
				pending.push((value as Record<string, unknown>)[key]);
				if (pending.length > budget) return "text" as const;
			}
		}
	}
	return undefined;
};

export const slidesPptx = (title: string, raw: unknown) => {
	const slides = slidesOf(raw);
	const files: Record<string, string> = {
		"_rels/.rels": rels([["rId1", "officeDocument", "ppt/presentation.xml"]]),
		"ppt/presentation.xml": `${header}<p:presentation ${ns}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="master"/></p:sldMasterIdLst><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="s${i + 1}"/>`).join("")}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000" type="screen16x9"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
		"ppt/_rels/presentation.xml.rels": rels([["master", "slideMaster", "slideMasters/slideMaster1.xml"], ...slides.map((_, i): [string, string, string] => [`s${i + 1}`, "slide", `slides/slide${i + 1}.xml`])]),
		"ppt/slideMasters/slideMaster1.xml": `${header}<p:sldMaster ${ns}><p:cSld><p:spTree>${group}</p:spTree></p:cSld><p:clrMap accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" bg1="lt1" bg2="lt2" folHlink="folHlink" hlink="hlink" tx1="dk1" tx2="dk2"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="layout"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>`,
		"ppt/slideMasters/_rels/slideMaster1.xml.rels": rels([["layout", "slideLayout", "../slideLayouts/slideLayout1.xml"], ["theme", "theme", "../theme/theme1.xml"]]),
		"ppt/slideLayouts/slideLayout1.xml": `${header}<p:sldLayout ${ns} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${group}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
		"ppt/slideLayouts/_rels/slideLayout1.xml.rels": rels([["master", "slideMaster", "../slideMasters/slideMaster1.xml"]]),
		"ppt/theme/theme1.xml": `${header}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Briefing"><a:themeElements><a:clrScheme name="Briefing">${Object.entries({ dk1: "000000", lt1: "FFFFFF", dk2: "1C2127", lt2: "F6F7F9", accent1: "215DB0", accent2: "238551", accent3: "C87619", accent4: "8F398F", accent5: "138C9E", accent6: "A66321", hlink: "215DB0", folHlink: "8F398F" }).map(([key, color]) => `<a:${key}><a:srgbClr val="${color}"/></a:${key}>`).join("")}</a:clrScheme><a:fontScheme name="Briefing"><a:majorFont><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Briefing"><a:fillStyleLst>${Array(3).fill('<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>').join("")}</a:fillStyleLst><a:lnStyleLst>${Array(3).fill('<a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/></a:ln>').join("")}</a:lnStyleLst><a:effectStyleLst>${Array(3).fill('<a:effectStyle><a:effectLst/></a:effectStyle>').join("")}</a:effectStyleLst><a:bgFillStyleLst>${Array(3).fill('<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>').join("")}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`,
	};
	for (const [i, slide] of slides.entries()) {
		files[`ppt/slides/slide${i + 1}.xml`] = `${header}<p:sld ${ns}><p:cSld><p:spTree>${group}${shape(2, "Deck title", title, 300000, 150000, 11592000, 500000, 1400)}${shape(3, "Slide title", slide.title || "Untitled slide", 500000, 900000, 11192000, 900000, 2800, true)}${shape(4, "Body", slide.body, 500000, 1900000, slide.object ? 5500000 : 11192000, 4300000, 1800)}${slide.object ? shape(5, "Object", objectText(slide), 6400000, 1900000, 5292000, 4300000, 1600) : ""}${shape(6, "Page", `${i + 1} of ${slides.length}`, 5500000, 6400000, 1500000, 400000, 1000)}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
		files[`ppt/slides/_rels/slide${i + 1}.xml.rels`] = rels([["layout", "slideLayout", "../slideLayouts/slideLayout1.xml"]]);
	}
	files["[Content_Types].xml"] = `${header}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${Object.keys(files).filter((name) => name.endsWith(".xml")).map((name) => `<Override PartName="/${name}" ContentType="${name.includes("theme/") ? "application/vnd.openxmlformats-officedocument.theme+xml" : `application/vnd.openxmlformats-officedocument.presentationml.${name === "ppt/presentation.xml" ? "presentation.main" : name.includes("slideMasters/") ? "slideMaster" : name.includes("slideLayouts/") ? "slideLayout" : "slide"}+xml`}"/>`).join("")}</Types>`;
	return zip(Object.entries(files).map(([name, data]) => ({ name, data: Buffer.from(data) })));
};

export const slidesPdf = async (title: string, raw: unknown, launch = () => chromium.launch({ headless: true })) => {
	if (activePdfs >= 2) return;
	activePdfs++;
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		const slides = slidesOf(raw);
		browser = await launch();
		const page = await browser.newPage();
		await page.route("**/*", (route) => route.abort());
		await page.setContent(`<html><head><meta charset="utf-8"><style>@page{size:12.8in 7.2in;margin:0}*{box-sizing:border-box}body{margin:0;font-family:Arial,sans-serif;color:#1c2127}section{width:12.8in;height:7.2in;position:relative;padding:.6in;break-after:page;overflow:hidden}.content{transform-origin:top left}header,h1,main{overflow-wrap:anywhere}header{font-size:14px}h1{font-size:28px}main{display:flex;gap:.4in;white-space:pre-wrap}article,aside{flex:1;min-width:0;font-size:18px}aside{padding:.2in;background:#f6f7f9}footer{position:absolute;bottom:.15in;left:0;right:0;text-align:center;font-size:12px}</style></head><body>${slides.map((slide, i) => `<section><div class="content"><header>${xml(title)}</header><h1>${xml(slide.title || "Untitled slide")}</h1><main><article>${xml(slide.body)}</article>${slide.object ? `<aside>${xml(objectText(slide))}</aside>` : ""}</main></div><footer>${i + 1} of ${slides.length}</footer></section>`).join("")}</body></html>`);
		await page.evaluate(() => {
			for (const section of document.querySelectorAll("section")) {
				const content = section.querySelector<HTMLElement>(".content");
				const footer = section.querySelector("footer");
				if (!content || !footer) continue;
				const available = footer.getBoundingClientRect().top - content.getBoundingClientRect().top - 16;
				const height = content.scrollHeight;
				const width = content.scrollWidth;
				if ((height > available || width > content.clientWidth) && available > 0) {
					const scale = Math.min(available / height, content.clientWidth / width);
					content.style.transform = `scale(${scale})`;
				}
			}
		});
		return await page.pdf({ preferCSSPageSize: true, printBackground: true });
	} finally {
		try { await browser?.close(); } finally { activePdfs--; }
	}
};
