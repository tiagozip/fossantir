import { writeDocx, writePdf } from "./notepad-export";

type Entry = Record<string, unknown>;

export type DossierSpan = { text: string; href?: string; bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean; color?: string; highlight?: string; placeholder?: boolean } | { object: string; label: string };

export const dossierColor = (value: unknown): string | undefined => {
	if (typeof value !== "string" || !/^#[0-9a-f]{6}$/i.test(value)) return undefined;
	return value.toLowerCase();
};
export type DossierBlock = { type: "h1" | "h2" | "h3" | "p" | "ul" | "ol"; spans: DossierSpan[] };

const blockTypes = new Set(["h1", "h2", "h3", "p", "ul", "ol"]);
const MAX_OBJECTS = 500;
const objectRef = /^[A-Za-z0-9_.-]+\/.+$/;

const safeDossierUrl = (value: string) => {
	try {
		const url = new URL(value);
		return url.protocol === "https:" || url.protocol === "http:" ? url.href : undefined;
	} catch {
		return undefined;
	}
};

const cleanSpan = (raw: unknown): DossierSpan | undefined => {
	if (!raw || typeof raw !== "object") return undefined;
	const s = raw as Entry;
	if (typeof s.object === "string" && objectRef.test(s.object)) return { object: s.object, label: String(s.label ?? s.object).slice(0, 500) };
	if (typeof s.text !== "string") return undefined;
	const marks = (["bold", "italic", "underline", "strike", "placeholder"] as const).filter((m) => s[m] === true);
	const href = typeof s.href === "string" ? safeDossierUrl(s.href) : undefined;
	const color = dossierColor(s.color);
	const highlight = dossierColor(s.highlight);
	return { text: s.text, ...(href ? { href } : {}), ...Object.fromEntries(marks.map((m) => [m, true])), ...(color ? { color } : {}), ...(highlight ? { highlight } : {}) };
};

const cleanBlocks = (raw: unknown): DossierBlock[] =>
	(Array.isArray(raw) ? raw : []).flatMap((b) => {
		if (!b || typeof b !== "object") return [];
		const type = String((b as Entry).type);
		if (!blockTypes.has(type)) return [];
		const spans = (Array.isArray((b as Entry).spans) ? ((b as Entry).spans as unknown[]) : []).map(cleanSpan).filter((s): s is DossierSpan => !!s);
		return [{ type: type as DossierBlock["type"], spans }];
	});

export const cleanDossier = (input: Entry): Entry => {
	const out: Entry = {};
	if ("content" in input) out.content = cleanBlocks(input.content);
	if ("objects" in input) {
		const refs = Array.isArray(input.objects) ? (input.objects as unknown[]).filter((o): o is string => typeof o === "string" && objectRef.test(o)) : [];
		out.objects = [...new Set(refs)].slice(0, MAX_OBJECTS);
	}
	return { ...input, ...out };
};

export const exportDossier = (title: string, content: unknown, format: "word" | "pdf") => {
	let ordered = 0;
	const blocks = cleanBlocks(content).map(({ type, spans }) => {
		ordered = type === "ol" ? ordered + 1 : 0;
		return {
			level: type === "h1" ? 1 : type === "h2" ? 2 : type === "h3" ? 3 : 0,
			runs: [
				...(type === "ul" || type === "ol" ? [{ text: type === "ul" ? (format === "word" ? "• " : "- ") : `${ordered}. ` }] : []),
				...spans.map((span) => ("object" in span ? { text: span.label } : { text: span.text, href: span.href, bold: span.bold, italic: span.italic, underline: span.underline })),
			],
		};
	});
	return format === "word" ? writeDocx(title, blocks) : writePdf(title, blocks);
};

export const upgradeDossier = (data: Entry): Entry => {
	if (Array.isArray(data.objects)) return data;
	const { object, objectType, notes, ...rest } = data;
	const text = typeof notes === "string" ? notes : "";
	const content: DossierBlock[] = text
		.split(/\n{2,}/)
		.map((p) => p.trim())
		.filter(Boolean)
		.map((p) => ({ type: "p", spans: [{ text: p }] }));
	return { ...rest, objects: typeof object === "string" && object ? [object] : [], content: Array.isArray(data.content) ? data.content : content };
};
