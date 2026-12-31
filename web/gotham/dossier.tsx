import { Button, ButtonGroup, Card, Dialog, DialogBody, DialogFooter, hideContextMenu, HTMLSelect, InputGroup, Menu, MenuDivider, MenuItem, NonIdealState, Popover, showContextMenu, Spinner, Tab, Tabs, Tag } from "@blueprintjs/core";
import type { IconName } from "@blueprintjs/icons";
import { getIconPaths } from "@blueprintjs/icons/lib/esm/allPaths";
import { type DragEvent, type FormEvent, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { DossierBlock, DossierSpan } from "../../server/lib/gotham-dossier";
import { fileKinds } from "../../server/lib/gotham-kinds";
import { dossierActivity, type DossierActivity, type DossierActivityThread, getObject, linkedObjects, type LinkType, linkTypes, type Obj, type ObjectType, objectTypes, propertiesOf, type Saved, saved, titleOf } from "./api";
import { FileContext, focusTitle } from "./files";
import { useDossierTriggerKeys } from "./dossier-trigger-keys";
import { homeArtifactDrag } from "./gaia-home-drag";
import { ObjectSearch } from "./object-search";
import { gothamHref } from "./paths";
import { formatValue, humanize, IconFor, navigate, PersonAvatar, sendTo, useArtifactTitle, useCommands, usePeople, visualOf } from "./ui";
import { readOnly } from "./public-mode";
import "./dossier.css";
import "./dossier-frame.css";

type Section = { link: LinkType; objs: Obj[] };
type Marks = { bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean; color?: string; highlight?: string; placeholder?: boolean };

const safeDossierUrl = (value: string) => {
	try {
		const url = new URL(value);
		return url.protocol === "https:" || url.protocol === "http:" ? url.href : undefined;
	} catch {
		return undefined;
	}
};

const refOf = (o: Obj) => `${o.__apiName}/${o.__primaryKey}`;
const objectPath = (ref: string) => {
	const slash = ref.indexOf("/");
	return `/workspace/dossier?object=${ref.slice(0, slash)}/${encodeURIComponent(ref.slice(slash + 1))}`;
};
const dossierPath = (id: string) => `/workspace/dossier?dossier=${encodeURIComponent(id)}`;
const objectsOf = (d?: Saved) => (Array.isArray(d?.objects) ? (d.objects as string[]) : []);
const blocksOf = (d?: Saved) => (Array.isArray(d?.content) ? (d.content as DossierBlock[]) : []);
const readUrl = () => {
	const params = new URLSearchParams(location.search);
	return { object: params.get("object") ?? "", dossier: params.get("dossier") ?? "" };
};

const dateOf = (o: Obj) => {
	const value = o.occurred_on ?? o.date ?? o.occurred_at ?? o.ordered_at;
	return typeof value === "string" ? value.slice(0, 10) : undefined;
};

const propIcon = (key: string, dataType: string): IconName => {
	if (/name|title/.test(key)) return "person";
	if (/phone/.test(key)) return "phone";
	if (/email/.test(key)) return "envelope";
	if (/address|city|country|location|lat|lon/.test(key)) return "home";
	if (dataType === "date" || dataType === "timestamp" || /date|_on|_at/.test(key)) return "calendar";
	if (["integer", "long", "double", "float", "decimal"].includes(dataType)) return "numerical";
	return "tag";
};

const Square = ({ icon, color, size = 30 }: { icon: IconName; color?: string; size?: number }) => (
	<span className="gx-ov-square" style={{ width: size, height: size, background: color, color: color ? "#fff" : undefined }}>
		<IconFor name={icon} size={size >= 40 ? 20 : 16} />
	</span>
);

const svgIcon = (name: IconName, color: string) => {
	const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
	svg.setAttribute("viewBox", "0 0 16 16");
	svg.setAttribute("width", "14");
	svg.setAttribute("height", "14");
	svg.setAttribute("aria-hidden", "true");
	svg.setAttribute("fill", color);
	for (const d of getIconPaths(name, 16) ?? []) {
		const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
		path.setAttribute("d", d);
		path.setAttribute("fill-rule", "evenodd");
		svg.append(path);
	}
	return svg;
};

const chip = (ref: string, label: string, types: ObjectType[]) => {
	const typeName = ref.slice(0, ref.indexOf("/"));
	const v = visualOf(typeName, types.find((t) => t.apiName === typeName));
	const el = document.createElement("span");
	el.className = "gx-ds-chip";
	el.contentEditable = "false";
	el.dataset.object = ref;
	el.dataset.label = label;
	el.title = label;
	el.tabIndex = 0;
	el.setAttribute("role", "link");
	const text = document.createElement("span");
	text.className = "gx-ds-chip-label";
	text.textContent = label;
	el.append(svgIcon(v.icon, v.color), text);
	return el;
};

const renderSpans = (parent: HTMLElement, spans: DossierSpan[], types: ObjectType[]) => {
	for (const s of spans) {
		if ("object" in s) {
			parent.append(chip(s.object, s.label, types));
			continue;
		}
		let node: Node = document.createTextNode(s.text);
		for (const [mark, tag] of [["strike", "s"], ["underline", "u"], ["italic", "i"], ["bold", "b"]] as const) {
			if (!s[mark]) continue;
			const wrap = document.createElement(tag);
			wrap.append(node);
			node = wrap;
		}
		if (s.color || s.highlight) {
			const wrap = document.createElement("span");
			if (s.color) wrap.style.color = s.color;
			if (s.highlight) wrap.style.backgroundColor = s.highlight;
			wrap.append(node);
			node = wrap;
		}
		if (s.placeholder) {
			const wrap = document.createElement("span");
			wrap.className = "gx-ds-placeholder";
			wrap.dataset.placeholder = s.text;
			wrap.append(node);
			node = wrap;
		}
		if (s.href && safeDossierUrl(s.href)) {
			const link = document.createElement("a");
			link.href = s.href;
			link.tabIndex = 0;
			link.target = "_blank";
			link.rel = "noopener noreferrer";
			link.append(node);
			node = link;
		}
		parent.append(node);
	}
	if (!parent.childNodes.length) parent.append(document.createElement("br"));
};

const renderBlocks = (root: HTMLElement, blocks: DossierBlock[], types: ObjectType[]) => {
	const out: HTMLElement[] = [];
	for (const b of blocks.length ? blocks : [{ type: "p", spans: [] } as DossierBlock]) {
		if (b.type === "ul" || b.type === "ol") {
			const last = out.at(-1);
			const list = last?.tagName.toLowerCase() === b.type ? last : document.createElement(b.type);
			if (list !== last) out.push(list);
			const li = document.createElement("li");
			renderSpans(li, b.spans, types);
			list.append(li);
			continue;
		}
		const el = document.createElement(b.type);
		renderSpans(el, b.spans, types);
		out.push(el);
	}
	root.replaceChildren(...out);
};

const markTags: Record<string, keyof Marks> = { B: "bold", STRONG: "bold", I: "italic", EM: "italic", U: "underline", S: "strike", STRIKE: "strike", DEL: "strike" };

const rgbToHex = (value: string) => {
	if (/^#[0-9a-f]{6}$/i.test(value)) return value.toLowerCase();
	const parts = value.match(/^rgb\(\s*(\d+),\s*(\d+),\s*(\d+)\s*\)$/);
	if (!parts) return undefined;
	return `#${parts.slice(1).map((part) => Number(part).toString(16).padStart(2, "0")).join("")}`;
};

const tableSections = new Set(["THEAD", "TBODY", "TFOOT"]);
const cellBlocks = new Set(["P", "DIV", "LI", "UL", "OL", "BLOCKQUOTE", "PRE", "H1", "H2", "H3", "H4", "H5", "H6"]);
const cellSemanticBlocks = new Set(["SECTION", "ARTICLE", "ASIDE", "HEADER", "FOOTER", "MAIN", "NAV", "ADDRESS", "FIGURE", "FIGCAPTION", "DL", "DT", "DD"]);

const appendText = (text: string, marks: Marks, out: DossierSpan[], href?: string) => {
	const prev = out.at(-1);
	const same = prev && "text" in prev && prev.href === href && (["bold", "italic", "underline", "strike", "placeholder", "color", "highlight"] as const).every((m) => m === "color" || m === "highlight" ? prev[m] === marks[m] : !!prev[m] === !!marks[m]);
	if (same) prev.text += text;
	else out.push({ text, ...(href ? { href } : {}), ...marks });
};

type CellText = { text: string; marks: Marks; href?: string };
type CellFlow = { pendingBreak?: CellText; spaces: CellText[]; endsInBreak: boolean };

const inlineFlow = (context?: "cell" | "caption") => {
	const cell: CellFlow | undefined = context === "cell" ? { spaces: [], endsInBreak: false } : undefined;
	return { cell, blockBoundaries: !!context, hasContent: false, breakPending: false };
};

const separateInline = (flow: ReturnType<typeof inlineFlow>) => {
	flow.breakPending = true;
	if (flow.cell) {
		flow.cell.pendingBreak = undefined;
		flow.cell.spaces.length = 0;
	}
};

const beginInline = (flow: ReturnType<typeof inlineFlow>, out: DossierSpan[], text = "") => {
	const prev = out.at(-1);
	const cell = flow.cell;
	if (flow.breakPending && flow.hasContent && (cell?.endsInBreak || (!text.startsWith("\n") && !(prev && "text" in prev && prev.text.endsWith("\n"))))) {
		appendText("\n", {}, out);
	}
	if (cell) {
		const br = cell.pendingBreak;
		if (br) appendText(br.text, br.marks, out, br.href);
		for (const space of cell.spaces) appendText(space.text, space.marks, out, space.href);
		cell.pendingBreak = undefined;
		cell.spaces.length = 0;
		cell.endsInBreak = false;
	}
	flow.breakPending = false;
	flow.hasContent = true;
};

const inline = (node: Node, marks: Marks, out: DossierSpan[], href?: string, flow = inlineFlow()) => {
	if (node.nodeType === Node.TEXT_NODE) {
		const text = node.textContent ?? "";
		if (!text) return;
		if (flow.cell && /^[\t\n\f\r ]+$/.test(text) && !node.parentElement?.closest("pre")) {
			if (!flow.breakPending) flow.cell.spaces.push({ text, marks, href });
			return;
		}
		beginInline(flow, out, text);
		appendText(text, marks, out, href);
		return;
	}
	if (!(node instanceof HTMLElement)) return;
	if (node.dataset.object) {
		beginInline(flow, out);
		out.push({ object: node.dataset.object, label: node.dataset.label ?? node.textContent ?? "" });
		return;
	}
	if (node.tagName === "BR") {
		if (flow.cell) {
			beginInline(flow, out);
			flow.cell.pendingBreak = { text: "\n", marks, href };
			flow.cell.endsInBreak = true;
		} else if (node.nextSibling) {
			beginInline(flow, out, "\n");
			appendText("\n", marks, out, href);
		}
		return;
	}
	const mark = markTags[node.tagName];
	const style = node.style;
	const next = {
		...marks,
		...(mark ? { [mark]: true } : {}),
		...(node.dataset.placeholder !== undefined ? { placeholder: true } : {}),
		...(style?.fontWeight === "bold" || Number(style?.fontWeight) >= 600 ? { bold: true } : {}),
		...(style?.fontStyle === "italic" ? { italic: true } : {}),
		...(style?.color && style.color !== "inherit" ? { color: rgbToHex(style.color) } : {}),
		...(style?.backgroundColor && style.backgroundColor !== "transparent" ? { highlight: rgbToHex(style.backgroundColor) } : {}),
	};
	const nextHref = node.tagName === "A" ? safeDossierUrl((node as HTMLAnchorElement).href) : href;
	const tag = node.tagName;
	if (tag === "TABLE" || tag === "TR" || tableSections.has(tag)) {
		const parts = [...node.children].filter((child) => {
			if (tag === "TR") return child.tagName === "TD" || child.tagName === "TH";
			if (child.tagName === "TR") return true;
			return tag === "TABLE" && (child.tagName === "CAPTION" || (tableSections.has(child.tagName) && [...child.children].some((row) => row.tagName === "TR")));
		});
		if (tag === "TABLE" && parts.length) {
			separateInline(flow);
			beginInline(flow, out);
		}
		for (const [index, part] of parts.entries()) {
			if (index) appendText(tag === "TR" ? "\t" : "\n", next, out, nextHref);
			const partFlow = inlineFlow(tag === "TR" ? "cell" : part.tagName === "CAPTION" ? "caption" : undefined);
			inline(part, next, out, nextHref, partFlow);
			if (partFlow.cell && !partFlow.cell.pendingBreak) {
				for (const space of partFlow.cell.spaces) appendText(space.text, space.marks, out, space.href);
			}
		}
		if (tag === "TABLE" && parts.length) separateInline(flow);
		return;
	}
	const block = flow.blockBoundaries && (cellBlocks.has(tag) || (flow.cell && cellSemanticBlocks.has(tag)));
	if (block) separateInline(flow);
	for (const child of node.childNodes) inline(child, next, out, nextHref, flow);
	if (block) separateInline(flow);
};

const serialize = (root: HTMLElement): DossierBlock[] => {
	const blocks: DossierBlock[] = [];
	const loose: DossierSpan[] = [];
	let looseFlow = inlineFlow();
	const flush = () => {
		if (loose.length) blocks.push({ type: "p", spans: loose.splice(0) });
		looseFlow = inlineFlow();
	};
	for (const node of root.childNodes) {
		const tag = node instanceof HTMLElement ? node.tagName : "";
		if (tag === "UL" || tag === "OL") {
			flush();
			for (const li of node.childNodes) {
				const spans: DossierSpan[] = [];
				inline(li, {}, spans);
				blocks.push({ type: tag === "UL" ? "ul" : "ol", spans });
			}
			continue;
		}
		if (["H1", "H2", "H3", "P", "DIV", "BLOCKQUOTE", "PRE"].includes(tag)) {
			flush();
			const spans: DossierSpan[] = [];
			inline(node, {}, spans);
			blocks.push({ type: ["H1", "H2", "H3"].includes(tag) ? (tag.toLowerCase() as "h1") : "p", spans });
			continue;
		}
		inline(node, {}, loose, undefined, looseFlow);
	}
	flush();
	return blocks;
};

const plain = (b: DossierBlock) => b.spans.map((s) => ("object" in s ? s.label : s.text)).join("");
const mentionsOf = (blocks: DossierBlock[]) => blocks.flatMap((b) => b.spans.flatMap((s) => ("object" in s ? [s.object] : [])));

const styles = [
	{ value: "p", label: "Normal text" },
	{ value: "h1", label: "Large header" },
	{ value: "h2", label: "Medium header" },
	{ value: "h3", label: "Small header" },
];

const positionLength = (range: Range) => {
	const content = range.cloneContents();
	for (const mention of content.querySelectorAll(".gx-ds-chip")) mention.replaceWith("\ufffc");
	return (content.textContent ?? "").length;
};

const positionOf = (root: HTMLElement, node: Node | null, offset: number) => {
	if (!node) return undefined;
	const blocks = [...root.children];
	const block = blocks.find((child) => child.contains(node));
	if (!block) return undefined;
	const head = document.createRange();
	head.selectNodeContents(block);
	head.setEnd(node, offset);
	const text = block.textContent;
	const unique = !blocks.some((other) => other !== block && other.tagName === block.tagName && other.textContent === text);
	const item = [...block.children].find((child) => child.tagName === "LI" && child.contains(node));
	const itemHead = item && document.createRange();
	if (itemHead && item) {
		itemHead.selectNodeContents(item);
		itemHead.setEnd(node, offset);
	}
	return { index: blocks.indexOf(block), offset: positionLength(head), tag: block.tagName, text: unique ? text : undefined, item: item ? [...block.children].indexOf(item) : undefined, itemOffset: itemHead && positionLength(itemHead) };
};

const resolvePosition = (root: HTMLElement, caret: NonNullable<ReturnType<typeof positionOf>>) => {
	const matches = caret.text !== undefined ? [...root.children].filter((child) => child.tagName === caret.tag && child.textContent === caret.text) : [];
	const block = matches.length === 1 ? matches[0] : root.children[Math.min(caret.index, root.children.length - 1)];
	if (!block) return;
	const item = caret.item === undefined ? undefined : block.children[caret.item];
	const unit = item?.tagName === "LI" ? item : block;
	let left = unit === item ? (caret.itemOffset ?? 0) : caret.offset;
	let last: { node: Node; offset: number } = { node: unit, offset: 0 };
	const scan = (parent: Element): typeof last | undefined => {
		for (const [index, node] of [...parent.childNodes].entries()) {
			if (node instanceof HTMLElement && node.classList.contains("gx-ds-chip")) {
				if (!left) return { node: parent, offset: index };
				left--;
				last = { node: parent, offset: index + 1 };
				if (!left) return last;
			} else if (node.nodeType === Node.TEXT_NODE) {
				const length = node.textContent?.length ?? 0;
				if (left <= length) return { node, offset: left };
				left -= length;
				last = { node, offset: length };
			} else if (node instanceof Element) {
				const point = scan(node);
				if (point) return point;
			}
		}
	};
	return scan(unit) ?? last;
};

const readFormatting = () => Object.fromEntries(["bold", "italic", "underline", "strikeThrough", "insertUnorderedList", "insertOrderedList"].map((name) => [name, document.queryCommandState(name)]));

const DossierPicker = ({ currentId, onPick }: { currentId: string; onPick: (d: Saved) => void }) => {
	const [list, setList] = useState<Saved[] | null>();
	const [query, setQuery] = useState("");
	useEffect(() => {
		let live = true;
		saved
			.list("dossiers")
			.then((items) => live && setList(items.filter((d) => !d.template && d.id !== currentId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))))
			.catch(() => live && setList(null));
		return () => {
			live = false;
		};
	}, [currentId]);
	const needle = query.trim().toLowerCase();
	const shown = (list ?? []).filter((d) => !needle || String(d.title).toLowerCase().includes(needle)).slice(0, 8);
	return (
		<div className="gx-ds-insert-dossiers" role="group" aria-label="Link a dossier">
			<InputGroup leftIcon="document" placeholder="Link another dossier" aria-label="Search dossiers to link" value={query} onValueChange={setQuery} />
			{list === undefined && <output aria-label="Loading dossiers"><Spinner size={16} /></output>}
			{list === null && <p role="alert">Could not load dossiers.</p>}
			{list && shown.length === 0 && <p className="gx-ds-insert-empty">{needle ? "No matching dossiers" : "No other dossiers"}</p>}
			{shown.map((d) => (
				<Button key={d.id} fill alignText="left" variant="minimal" icon="document" text={String(d.title)} onMouseDown={(event) => event.preventDefault()} onClick={() => onPick(d)} />
			))}
		</div>
	);
};

const dossierIdOf = (href: string) => {
	try {
		const url = new URL(href, location.origin);
		if (url.origin !== location.origin || url.pathname !== "/workspace/dossier") return undefined;
		return url.searchParams.get("dossier") || undefined;
	} catch {
		return undefined;
	}
};

const attachKinds = { maps: { app: "gaia", param: "map", icon: "map" as IconName }, graphs: { app: "graph", param: "graph", icon: "graph" as IconName }, decks: { app: "slides", param: "deck", icon: "presentation" as IconName } } as const;

const attachmentKind = (url: URL) => (Object.keys(attachKinds) as (keyof typeof attachKinds)[]).find((kind) => {
	const info = attachKinds[kind];
	return url.pathname === gothamHref(info.app) && url.searchParams.get(info.param);
});

const attachedPath = (href: string) => {
	try {
		const url = new URL(href, location.origin);
		if (url.origin !== location.origin) return undefined;
		return attachmentKind(url) ? `${url.pathname}${url.search}` : undefined;
	} catch {
		return undefined;
	}
};

const AttachPicker = ({ onPick }: { onPick: (kind: keyof typeof attachKinds, item: Saved) => void }) => {
	const [kind, setKind] = useState<keyof typeof attachKinds>("maps");
	const [list, setList] = useState<Saved[] | null>();
	const [query, setQuery] = useState("");
	useEffect(() => {
		let live = true;
		setList(undefined);
		saved
			.list(kind)
			.then((items) => live && setList(items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))))
			.catch(() => live && setList(null));
		return () => {
			live = false;
		};
	}, [kind]);
	const needle = query.trim().toLowerCase();
	const shown = (list ?? []).filter((d) => !needle || String(d.title).toLowerCase().includes(needle)).slice(0, 8);
	return (
		<div className="gx-ds-insert-attach" role="group" aria-label="Attach">
			<div className="gx-ds-attach-kinds" role="tablist" aria-label="Attachment type" onKeyDown={(event) => {
				if (event.nativeEvent.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
				const kinds = Object.keys(attachKinds) as (keyof typeof attachKinds)[];
				const index = kinds.indexOf(kind);
				const next = event.key === "Home" ? 0 : event.key === "End" ? kinds.length - 1 : event.key === "ArrowRight" ? (index + 1) % kinds.length : event.key === "ArrowLeft" ? (index + kinds.length - 1) % kinds.length : -1;
				if (next < 0) return;
				event.preventDefault();
				setKind(kinds[next]);
				event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
			}}>
				{(Object.keys(attachKinds) as (keyof typeof attachKinds)[]).map((k) => (
					<Button key={k} role="tab" aria-selected={kind === k} tabIndex={kind === k ? 0 : -1} variant="minimal" className={`gx-ds-tool${kind === k ? " gx-on" : ""}`} icon={attachKinds[k].icon} text={k === "maps" ? "Maps" : k === "graphs" ? "Graphs" : "Slide decks"} onMouseDown={(event) => event.preventDefault()} onClick={() => setKind(k)} />
				))}
			</div>
			<InputGroup leftIcon="search" placeholder={`Attach a ${kind === "maps" ? "map" : kind === "graphs" ? "graph" : "slide deck"}`} aria-label="Search attachments" value={query} onValueChange={setQuery} />
			{list === undefined && <output aria-label="Loading attachments"><Spinner size={16} /></output>}
			{list === null && <p role="alert">Could not load attachments.</p>}
			{list && shown.length === 0 && <p className="gx-ds-insert-empty">No matching items</p>}
			{shown.map((d) => (
				<Button key={d.id} fill alignText="left" variant="minimal" icon={attachKinds[kind].icon} text={String(d.title)} onMouseDown={(event) => event.preventDefault()} onClick={() => onPick(kind, d)} />
			))}
		</div>
	);
};

const activityTime = (value: string) => new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(value));

const ActivityPanel = ({ dossierId, panelId, onClose }: { dossierId: string; panelId: string; onClose: () => void }) => {
	const [activity, setActivity] = useState<DossierActivity>();
	const [failed, setFailed] = useState(false);
	const [loadAttempt, setLoadAttempt] = useState(0);
	const activityHeading = useRef<HTMLElement>(null);
	const [comment, setComment] = useState("");
	type ThreadId = DossierActivityThread["id"];
	type ReplyDraft = { threadId: ThreadId; body: string };
	const [replies, setReplies] = useState<{ active?: ThreadId; drafts: Map<ThreadId, ReplyDraft> }>(() => ({ drafts: new Map() }));
	const reply = replies.active === undefined ? undefined : replies.drafts.get(replies.active);
	const replyInput = useRef<HTMLTextAreaElement>(null);
	useEffect(() => {
		if (replies.active !== undefined) replyInput.current?.focus();
	}, [replies.active]);
	const [pendingSave, setPendingSave] = useState<"comment" | "thread" | ReplyDraft>();
	const saving = pendingSave !== undefined;
	const savingRef = useRef(false);
	useEffect(() => {
		let live = true;
		setActivity(undefined);
		setFailed(false);
		if (loadAttempt > 0) activityHeading.current?.focus();
		dossierActivity.get(dossierId).then((value) => live && setActivity(value), () => live && setFailed(true));
		return () => { live = false; };
	}, [dossierId, loadAttempt]);
	const save = async (draft: NonNullable<typeof pendingSave>, operation: () => Promise<DossierActivity>, done?: () => void) => {
		if (savingRef.current) return;
		savingRef.current = true;
		setPendingSave(draft);
		try {
			const next = await operation();
			setActivity((current) => ({ ...next, readAt: current?.readAt }));
			done?.();
			setFailed(false);
		} catch {
			setFailed(true);
		} finally {
			savingRef.current = false;
			setPendingSave(undefined);
		}
	};
	const submitComment = (event: FormEvent) => {
		event.preventDefault();
		if (!activity || savingRef.current) return;
		const body = comment.trim();
		if (!body) return;
		if ((event.nativeEvent as SubmitEvent).submitter === document.activeElement) event.currentTarget.querySelector("textarea")?.focus();
		void save("comment", () => dossierActivity.comment(dossierId, body), () => setComment(""));
	};
	const clearReply = (threadId: ThreadId, submitted?: ReplyDraft) => {
		setReplies((current) => {
			if (submitted && current.drafts.get(threadId) !== submitted) return current;
			const drafts = new Map(current.drafts);
			drafts.delete(threadId);
			return { active: current.active === threadId ? undefined : current.active, drafts };
		});
	};
	const submitReply = (event: FormEvent) => {
		event.preventDefault();
		const body = reply?.body.trim();
		if (!reply || !body || savingRef.current) return;
		if (event.currentTarget.contains(document.activeElement)) event.currentTarget.closest("article")?.querySelector<HTMLElement>(".gx-ds-reply-trigger")?.focus();
		void save(reply, () => dossierActivity.reply(dossierId, reply.threadId, body), () => clearReply(reply.threadId, reply));
	};
	const setResolved = (event: React.MouseEvent<HTMLElement>, threadId: ThreadId, resolved: boolean) => {
		if (savingRef.current) return;
		const article = event.currentTarget.closest("article");
		if (article?.contains(document.activeElement)) article.focus();
		void save("thread", () => dossierActivity.resolve(dossierId, threadId, resolved), resolved ? () => clearReply(threadId) : undefined);
	};
	const readAt = activity?.readAt;
	const firstNew = readAt ? activity.threads.findIndex((thread) => thread.updatedAt > readAt) : -1;
	return (
		<aside id={panelId} className="gx-ds-activity" aria-label="Activity" onKeyDown={(event) => {
			if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) return;
			event.preventDefault();
			onClose();
		}}>
			<header className="gx-ds-activity-head"><strong ref={activityHeading} tabIndex={-1}>Activity</strong><Button variant="minimal" icon="cross" aria-label="Close activity" onClick={onClose} /></header>
			{!readOnly && <form className="gx-ds-activity-compose" onSubmit={submitComment}><textarea aria-label="Add a comment" placeholder="Add a comment…" value={comment} readOnly={pendingSave === "comment"} onChange={(event) => setComment(event.target.value)} /><Button type="submit" intent="primary" text="Comment" disabled={!activity || !comment.trim()} loading={saving} /></form>}
			{failed && <div className="gx-ds-activity-error" role="alert">{activity ? "Could not update activity. Try again." : <>Could not load activity. <Button variant="minimal" small text="Retry" onClick={() => { setFailed(false); setLoadAttempt((value) => value + 1); }} /></>}</div>}
			{!activity && !failed && <output className="gx-ds-activity-loading"><Spinner size={20} /> Loading activity</output>}
			<div className="gx-ds-activity-list">
				{activity?.threads.length === 0 && <NonIdealState icon="comment" description="No comments yet." />}
				{activity?.threads.map((thread, index) => (
					<div key={thread.id}>
						{index === firstNew && <div className="gx-ds-activity-new"><span>New</span></div>}
						<article tabIndex={-1} className={`gx-ds-thread${thread.resolvedAt ? " gx-resolved" : ""}`}>
							<div className="gx-ds-thread-meta"><PersonAvatar fallback={thread.author?.displayName ?? "User"} size={24} /><strong>{thread.author?.displayName ?? "User"}</strong><time dateTime={thread.createdAt}>{activityTime(thread.createdAt)}</time></div>
							<p>{thread.body}</p>
							{thread.replies.map((item) => <div className="gx-ds-reply" key={item.id}><div className="gx-ds-thread-meta"><PersonAvatar fallback={item.author?.displayName ?? "User"} size={20} /><strong>{item.author?.displayName ?? "User"}</strong><time dateTime={item.createdAt}>{activityTime(item.createdAt)}</time></div><p>{item.body}</p></div>)}
							<div className="gx-ds-thread-actions">{thread.resolvedAt ? <><span className="gx-ds-resolved"><IconFor name="tick-circle" size={14} /> Resolved</span>{!readOnly && <Button variant="minimal" small text="Reopen" loading={saving} onClick={(event) => setResolved(event, thread.id, false)} />}</> : !readOnly && <><Button className="gx-ds-reply-trigger" variant="minimal" small icon="reply" text="Reply…" onClick={() => {
								if (replies.active === thread.id) replyInput.current?.focus();
								else setReplies((current) => ({ ...current, active: thread.id }));
							}} /><Button variant="minimal" small text="Resolve" loading={saving} onClick={(event) => setResolved(event, thread.id, true)} /></>}</div>
							{replies.active === thread.id && <form className="gx-ds-reply-form" onSubmit={submitReply}><textarea ref={replyInput} aria-label={`Reply to ${thread.author?.displayName ?? "comment"}`} placeholder="Reply…" value={reply?.body ?? ""} readOnly={pendingSave === reply && reply !== undefined} onChange={(event) => {
								const draft = { threadId: thread.id, body: event.target.value };
								setReplies((current) => ({ ...current, drafts: new Map(current.drafts).set(thread.id, draft) }));
							}} /><Button type="submit" intent="primary" small text="Reply" disabled={!reply?.body.trim()} loading={saving} /></form>}
						</article>
					</div>
				))}
			</div>
		</aside>
	);
};

const dossierDrains = new Map<string, Promise<void>>();
type FailedDossierDraft = { base: Record<string, unknown>; patch: Record<string, unknown> };
const dossierDrafts = new Map<string, FailedDossierDraft[]>();
const dirtyDossierEditors = new Set<symbol>();
let warnsOnUnload = false;
const warnOfUnsavedDossiers = (event: BeforeUnloadEvent) => {
	event.preventDefault();
	event.returnValue = "";
};
const syncDossierUnloadWarning = () => {
	const shouldWarn = !readOnly && (dirtyDossierEditors.size > 0 || dossierDrafts.size > 0);
	if (shouldWarn === warnsOnUnload) return;
	warnsOnUnload = shouldWarn;
	if (shouldWarn) window.addEventListener("beforeunload", warnOfUnsavedDossiers);
	else window.removeEventListener("beforeunload", warnOfUnsavedDossiers);
};

const DraftRecovery = ({ id, focusAfterDiscard }: { id: string; focusAfterDiscard: () => void }) => {
	const recovery = useRef<HTMLElement>(null);
	const [drafts, setDrafts] = useState(() => dossierDrafts.get(id) ?? []);
	const [feedback, setFeedback] = useState("");
	if (!drafts.length) return null;
	const json = JSON.stringify({ id, drafts }, null, 2);
	return (
		<section ref={recovery} aria-label="Unsaved draft recovery">
			<p role="alert">A save failed when you left this dossier. Your unsaved draft is retained in this tab only. Drafts are never restored or saved automatically. Copy the draft before closing or reloading this tab.</p>
			<details>
				<summary>View unsaved drafts</summary>
				<textarea aria-label="Unsaved drafts text" readOnly value={drafts.map(({ patch }, index) => {
					const text = blocksOf(patch as Saved).map(plain).join("\n");
					const preview = !text.trim() && Array.isArray(patch.objects) ? `Linked objects:\n${objectsOf(patch as Saved).join("\n") || "(none)"}` : text;
					return `Draft ${index + 1}\n${preview}`;
				}).join("\n\n")} />
				<textarea aria-label="Unsaved drafts JSON" readOnly value={json} />
			</details>
			<Button text="Copy draft JSON" onClick={async () => {
				try {
					await navigator.clipboard.writeText(json);
					setFeedback("Draft copied.");
				} catch {
					setFeedback("Could not copy. Open View unsaved drafts and select the JSON to copy manually.");
				}
			}} />
			<Button text="Discard retained drafts" onClick={() => {
				if (!confirm("Discard these unsaved drafts? This cannot be undone. The server version will not change.")) return;
				dossierDrafts.delete(id);
				syncDossierUnloadWarning();
				if (recovery.current?.contains(document.activeElement)) focusAfterDiscard();
				setDrafts([]);
			}} />
			<output aria-live="polite">{feedback}</output>
		</section>
	);
};

const Editor = ({ doc, types, onChange }: { doc: Saved; types: ObjectType[]; onChange: (update: Partial<Saved>) => void }) => {
	const editor = useRef<HTMLElement>(null);
	const colorActive = useRef<string | undefined>(undefined);
	const range = useRef<Range>(undefined);
	const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
	const pending = useRef<Record<string, unknown>>({});
	const acknowledged = useRef<Record<string, unknown>>(doc);
	const revision = useRef(0);
	const queued = useRef(0);
	const writes = useRef(Promise.resolve());
	const inflight = useRef(0);
	const dirtyToken = useRef(Symbol()).current;
	const leaving = useRef(false);
	const composing = useRef(false);
	const leaveRetry = useRef(false);
	const [blocks, setBlocks] = useState<DossierBlock[]>(() => blocksOf(doc));
	const latest = useRef(blocks);
	latest.current = blocks;
	const [objects, setObjects] = useState<string[]>(() => objectsOf(doc));
	const currentObjects = useRef(objects);
	currentObjects.current = objects;
	const [labels, setLabels] = useState<Record<string, Obj | null>>({});
	const loadingLabels = useRef(new Set<string>());
	const [style, setStyle] = useState("p");
	const [marks, setMarks] = useState<Record<string, boolean>>({});
	const [active, setActive] = useState(0);
	const [panel, setPanel] = useState<false | "linked" | "activity">(false);
	const panelId = useId();
	const activityId = useId();
	const panelTrigger = useRef<HTMLButtonElement>(null);
	const activityTrigger = useRef<HTMLButtonElement>(null);
	const [insertOpen, setInsertOpen] = useState(false);
	const insertLive = useRef(false);
	const insertTriggerKeys = useDossierTriggerKeys();
	insertLive.current = insertOpen;
	const [openColor, setOpenColor] = useState<string>();
	const [linkOpen, setLinkOpen] = useState(false);
	const [linkValue, setLinkValue] = useState("https://");
	const [linkError, setLinkError] = useState(false);
	const linkRange = useRef<Range>(undefined);
	const linkInput = useRef<HTMLInputElement>(null);
	const linkTriggerKeys = useDossierTriggerKeys();
	const [status, setStatus] = useState("");
	const id = doc.id;
	const find = usePeople([doc.createdBy, doc.updatedBy]);

	useEffect(() => {
		if (!insertOpen) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.isComposing || e.keyCode === 229 || e.key !== "Escape" || (e.target instanceof Element && e.target.closest('[role="combobox"][aria-expanded="true"]'))) return;
			setInsertOpen(false);
			editor.current?.closest(".gx-ds")?.querySelector<HTMLElement>(".gx-ds-toolbar .gx-ds-text")?.focus();
		};
		addEventListener("keydown", onKey, true);
		return () => removeEventListener("keydown", onKey, true);
	}, [insertOpen]);

	useEffect(() => {
		if (!openColor) return;
		const close = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
			event.preventDefault();
			event.stopPropagation();
			const trigger = editor.current?.closest(".gx-ds")?.querySelector<HTMLElement>(`[aria-label="${openColor === "foreColor" ? "Text color" : "Highlight color"}"]`);
			colorActive.current = undefined;
			setOpenColor(undefined);
			trigger?.focus();
		};
		addEventListener("keydown", close, true);
		return () => removeEventListener("keydown", close, true);
	}, [openColor]);

	useEffect(() => {
		if (editor.current) renderBlocks(editor.current, latest.current, types);
	}, [types]);

	useEffect(() => {
		const missing = [...new Set([...objects, ...mentionsOf(blocks)])].filter((r) => !(r in labels) && !loadingLabels.current.has(r));
		for (const ref of missing) {
			loadingLabels.current.add(ref);
			const slash = ref.indexOf("/");
			getObject(ref.slice(0, slash), ref.slice(slash + 1))
				.then(
					(object) => setLabels((current) => ({ ...current, [ref]: object })),
					() => setLabels((current) => ({ ...current, [ref]: null })),
				)
				.finally(() => loadingLabels.current.delete(ref));
		}
	}, [objects, blocks, labels]);

	useEffect(() => {
		editor.current?.querySelectorAll<HTMLElement>(".gx-ds-chip").forEach((el) => {
			const ref = el.dataset.object;
			const object = ref ? labels[ref] : undefined;
			if (!ref || !object || (el.dataset.label?.length ?? 0) >= 500) return;
			const label = titleOf(object, types.find((t) => t.apiName === object.__apiName));
			if (el.dataset.label === label) return;
			el.dataset.label = label;
			el.title = label;
			el.replaceChildren(...chip(ref, label, types).childNodes);
		});
	}, [labels, types]);

	useEffect(() => {
		const track = () => {
			const sel = getSelection();
			if (!sel?.rangeCount || !editor.current?.contains(sel.anchorNode)) return;
			range.current = sel.getRangeAt(0).cloneRange();
			const block = (sel.anchorNode instanceof HTMLElement ? sel.anchorNode : sel.anchorNode?.parentElement)?.closest("h1,h2,h3,p,div,li");
			const tag = block && block !== editor.current ? block.tagName.toLowerCase() : "p";
			setStyle(["h1", "h2", "h3"].includes(tag) ? tag : "p");
			setMarks(readFormatting());
			const headings = [...editor.current.querySelectorAll("h1,h2,h3")];
			const n = headings.findLastIndex((heading) => heading === block || !!(block && heading.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING));
			if (n >= 0) setActive(n);
		};
		document.addEventListener("selectionchange", track);
		return () => document.removeEventListener("selectionchange", track);
	}, []);

	const flush = () => {
		clearTimeout(timer.current);
		if (readOnly || !Object.keys(pending.current).length) return;
		const ticket = ++queued.current;
		writes.current = writes.current.then(async () => {
			if (ticket !== queued.current || !Object.keys(pending.current).length) return;
			const body = pending.current;
			pending.current = {};
			inflight.current++;
			try {
				const result = await saved.update("dossiers", id, body);
				const { title: _title, ...changes } = result;
				acknowledged.current = changes;
				if (String(result.updatedAt) > String(knownAt.current)) knownAt.current = String(result.updatedAt);
				if (!leaving.current) {
					onChange(changes);
					if (ticket === queued.current && !Object.keys(pending.current).length) setStatus("Saved");
				}
			} catch (e) {
				pending.current = { ...body, ...pending.current };
				if (leaving.current && !leaveRetry.current) {
					leaveRetry.current = true;
					flush();
				} else if (ticket === queued.current) setStatus((e as Error).message);
			} finally {
				inflight.current--;
				if (inflight.current === 0 && !Object.keys(pending.current).length) {
					dirtyDossierEditors.delete(dirtyToken);
					syncDossierUnloadWarning();
				}
			}
		});
	};

	const knownAt = useRef(doc.updatedAt);
	knownAt.current = doc.updatedAt > knownAt.current ? doc.updatedAt : knownAt.current;
	const pullRemote = useRef(async () => {});
	pullRemote.current = async () => {
		const root = editor.current;
		const idle = () => !leaving.current && !composing.current && !Object.keys(pending.current).length && inflight.current === 0;
		if (!root || !idle()) return;
		const version = revision.current;
		const remote = await saved.get("dossiers", id).catch(() => undefined);
		if (!remote || !idle() || version !== revision.current || !editor.current) return;
		if (String(remote.updatedAt) <= String(knownAt.current)) return;
		knownAt.current = String(remote.updatedAt);
		acknowledged.current = remote;
		const incoming = blocksOf(remote);
		const current = serialize(root);
		const linked = objectsOf(remote);
		if (JSON.stringify(incoming) !== JSON.stringify(current)) {
			const sel = document.activeElement === root ? getSelection() : null;
			const anchor = sel && positionOf(root, sel.anchorNode, sel.anchorOffset);
			const focus = sel && positionOf(root, sel.focusNode, sel.focusOffset);
			const positionRange = (saved: Range | undefined) => saved && {
				start: positionOf(root, saved.startContainer, saved.startOffset),
				end: positionOf(root, saved.endContainer, saved.endOffset),
			};
			const cached = positionRange(range.current);
			const link = positionRange(linkRange.current);
			renderBlocks(root, incoming, types);
			setBlocks(incoming);
			const start = anchor && resolvePosition(root, anchor);
			const end = focus && resolvePosition(root, focus);
			if (start && end) sel?.setBaseAndExtent(start.node, start.offset, end.node, end.offset);
			const restoreRange = (saved: ReturnType<typeof positionRange>) => {
				const restoredStart = saved?.start && resolvePosition(root, saved.start);
				const restoredEnd = saved?.end && resolvePosition(root, saved.end);
				if (!restoredStart || !restoredEnd) return undefined;
				const restored = document.createRange();
				restored.setStart(restoredStart.node, restoredStart.offset);
				restored.setEnd(restoredEnd.node, restoredEnd.offset);
				return restored;
			};
			if (cached) range.current = restoreRange(cached);
			if (link) {
				const restored = restoreRange(link);
				linkRange.current = restored?.collapsed ? undefined : restored;
			}
		}
		currentObjects.current = linked;
		setObjects(linked);
		onChange(remote);
		setStatus(`Updated by ${find(String(remote.updatedBy ?? ""))?.displayName ?? "another editor"}`);
	};
	useEffect(() => {
		if (readOnly) return;
		const pull = () => void pullRemote.current();
		const timer = setInterval(pull, 3000);
		const visible = () => document.visibilityState === "visible" && pull();
		addEventListener("focus", pull);
		document.addEventListener("visibilitychange", visible);
		return () => {
			clearInterval(timer);
			removeEventListener("focus", pull);
			document.removeEventListener("visibilitychange", visible);
		};
	}, []);

	const flushLatest = useRef(flush);
	flushLatest.current = flush;
	useLayoutEffect(() => {
		leaving.current = false;
		leaveRetry.current = false;
		return () => {
			leaving.current = true;
			flushLatest.current();
			const drain = (async () => {
				let tail: Promise<void>;
				do {
					tail = writes.current;
					await tail;
				} while (tail !== writes.current);
				if (Object.keys(pending.current).length) {
					const patch = pending.current;
					const base = Object.fromEntries(Object.keys(patch).map((key) => [key, acknowledged.current[key]]));
					dossierDrafts.set(id, [...(dossierDrafts.get(id) ?? []), structuredClone({ base, patch })]);
				}
			})();
			dossierDrains.set(id, drain);
			const clear = () => {
				dirtyDossierEditors.delete(dirtyToken);
				syncDossierUnloadWarning();
				if (dossierDrains.get(id) === drain) dossierDrains.delete(id);
			};
			void drain.then(clear, clear);
		};
	}, [id, dirtyToken]);
	const save = () => {
		if (!leaving.current) flush();
	};
	const exportFile = async (format: "word" | "pdf") => {
		if (leaving.current) return;
		while (true) {
			const version = revision.current;
			flush();
			const write = writes.current;
			await write;
			if (leaving.current) return;
			if (write !== writes.current || version !== revision.current) continue;
			if (!Object.keys(pending.current).length) break;
			setStatus("Save failed. Save your changes before exporting.");
			return;
		}
		try {
			const response = await fetch(`/gotham/api/v1/dossiers/${encodeURIComponent(id)}/export/${format}`);
			if (!response.ok) throw new Error(`Export failed (${response.status})`);
			const blob = await response.blob();
			if (leaving.current) return;
			const url = URL.createObjectURL(blob);
			const link = document.createElement("a");
			link.href = url;
			link.download = `${String(doc.title ?? "Dossier").replace(/[^\w .-]+/g, "_").trim() || "dossier"}.${format === "word" ? "docx" : "pdf"}`;
			link.click();
			setTimeout(() => URL.revokeObjectURL(url), 30_000);
		} catch (e) {
			setStatus((e as Error).message);
		}
	};
	useCommands({ save, "export-word": () => void exportFile("word"), "export-pdf": () => void exportFile("pdf") });

	const persist = (patch: Record<string, unknown>) => {
		if (readOnly || leaving.current) return;
		revision.current++;
		pending.current = { ...pending.current, ...patch };
		dirtyDossierEditors.add(dirtyToken);
		syncDossierUnloadWarning();
		setStatus("Saving");
		clearTimeout(timer.current);
		timer.current = setTimeout(flush, 600);
	};

	const sync = () => {
		if (!editor.current) return;
		for (const el of editor.current.querySelectorAll<HTMLElement>('.gx-ds-chip[data-object]:not([contenteditable="false"])')) {
			const ref = el.dataset.object;
			if (!ref) continue;
			const restored = chip(ref, el.dataset.label ?? el.textContent ?? "", types);
			el.contentEditable = "false";
			el.replaceChildren(...restored.childNodes);
		}
		const next = serialize(editor.current);
		setBlocks(next);
		const linked = [...new Set([...currentObjects.current, ...mentionsOf(next)])];
		const changed = linked.length !== currentObjects.current.length;
		if (changed) {
			currentObjects.current = linked;
			setObjects(linked);
		}
		persist({ content: next, ...(changed ? { objects: linked } : {}) });
	};

	const exec = (command: string, value?: string, at?: Range) => {
		const root = editor.current;
		if (readOnly || leaving.current || !root) return;
		const r = at ?? range.current;
		const sel = getSelection();
		const inside = document.activeElement === root && !!sel?.rangeCount && root.contains(sel.anchorNode);
		root.focus();
		if (r && sel && (at || !inside) && root.contains(r.commonAncestorContainer)) {
			sel.removeAllRanges();
			sel.addRange(r);
		}
		const colorCommand = command === "foreColor" || command === "hiliteColor";
		const css = document.queryCommandState("styleWithCSS");
		if (colorCommand) document.execCommand("styleWithCSS", false, "true");
		document.execCommand(command, false, value);
		if (colorCommand) document.execCommand("styleWithCSS", false, String(css));
		setMarks(readFormatting());
		sync();
	};

	const closeLink = (focusEditor = false) => {
		setLinkOpen(false);
		setLinkError(false);
		const saved = linkRange.current;
		linkRange.current = undefined;
		if (focusEditor) {
			const sel = getSelection();
			editor.current?.focus();
			if (saved && sel && editor.current?.contains(saved.commonAncestorContainer)) {
				sel.removeAllRanges();
				sel.addRange(saved);
			}
			return;
		}
		editor.current?.closest(".gx-ds")?.querySelector<HTMLElement>('.gx-ds-toolbar [aria-label="Add link"]')?.focus();
	};

	const linkSelection = () => {
		const selection = range.current;
		if (!selection || selection.collapsed || !editor.current?.contains(selection.commonAncestorContainer)) return;
		linkRange.current = selection.cloneRange();
		setLinkValue("https://");
		setLinkError(false);
		setLinkOpen(true);
	};

	const applyLink = () => {
		const saved = linkRange.current;
		if (!saved || saved.collapsed || !editor.current?.contains(saved.commonAncestorContainer)) {
			closeLink();
			setStatus("Reselect the text you want to link.");
			return;
		}
		const href = safeDossierUrl(linkValue);
		if (!href) {
			setLinkError(true);
			linkInput.current?.focus();
			return;
		}
		setLinkOpen(false);
		setLinkError(false);
		linkRange.current = undefined;
		exec("createLink", href, saved);
		editor.current?.querySelectorAll<HTMLAnchorElement>(`a[href="${CSS.escape(href)}"]`).forEach((link) => {
			link.target = "_blank";
			link.rel = "noopener noreferrer";
		});
	};

	const chipMenu = useRef((_ref: string, _x: number, _y: number) => {});
	const handlers = useRef({ sync, exec, save, linkSelection });
	handlers.current = { sync, exec, save, linkSelection };
	useEffect(() => {
		const root = editor.current;
		if (!root) return;
		const input = (event: Event) => {
			if (readOnly) return;
			const inputType = event instanceof InputEvent ? event.inputType : undefined;
			const preserveHistory = inputType === "insertFromPaste" || inputType === "historyUndo" || inputType === "historyRedo";
			root.querySelectorAll<HTMLAnchorElement>("a[href]").forEach((link) => {
				if (!safeDossierUrl(link.getAttribute("href") ?? "")) {
					if (preserveHistory) {
						link.removeAttribute("href");
						link.removeAttribute("tabindex");
					} else link.replaceWith(...link.childNodes);
					return;
				}
				link.tabIndex = 0;
				link.target = "_blank";
				link.rel = "noopener noreferrer";
			});
			root.querySelectorAll<HTMLElement>(".gx-ds-placeholder").forEach((span) => {
				if (span.textContent === span.dataset.placeholder) return;
				const sel = getSelection();
				const keep = sel?.rangeCount && span.contains(sel.anchorNode) && sel.anchorNode?.nodeType === Node.TEXT_NODE ? { node: sel.anchorNode, offset: sel.anchorOffset } : undefined;
				span.replaceWith(...span.childNodes);
				if (!keep?.node.isConnected) return;
				const caret = document.createRange();
				caret.setStart(keep.node, keep.offset);
				caret.collapse(true);
				sel?.removeAllRanges();
				sel?.addRange(caret);
			});
			handlers.current.sync();
		};
		const click = (e: MouseEvent) => {
			const placeholder = (e.target as HTMLElement).closest<HTMLElement>(".gx-ds-placeholder");
			if (placeholder) {
				const whole = document.createRange();
				whole.selectNodeContents(placeholder);
				getSelection()?.removeAllRanges();
				getSelection()?.addRange(whole);
				return;
			}
			const anchor = (e.target as HTMLElement).closest<HTMLAnchorElement>("a[href]");
			const unmodified = anchor && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0;
			const nested = unmodified ? dossierIdOf(anchor.href) : undefined;
			if (nested) {
				e.preventDefault();
				navigate(dossierPath(nested));
				return;
			}
			const attached = unmodified && anchor ? attachedPath(anchor.href) : undefined;
			if (attached) {
				e.preventDefault();
				navigate(attached);
				return;
			}
			const target = (e.target as HTMLElement).closest<HTMLElement>(".gx-ds-chip");
			if (target?.dataset.object) navigate(objectPath(target.dataset.object));
		};
		const key = (e: KeyboardEvent) => {
			if (e.isComposing || e.keyCode === 229) return;
			if ((e.key === "Enter" || e.key === " ") && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
				const chip = (e.target as HTMLElement).closest<HTMLElement>(".gx-ds-chip");
				if (chip?.dataset.object) {
					e.preventDefault();
					navigate(objectPath(chip.dataset.object));
					return;
				}
				const anchor = (e.target as HTMLElement).closest<HTMLAnchorElement>("a[href]");
				const nested = anchor ? dossierIdOf(anchor.href) : undefined;
				if (nested) {
					e.preventDefault();
					navigate(dossierPath(nested));
					return;
				}
				const attached = anchor ? attachedPath(anchor.href) : undefined;
				if (attached) {
					e.preventDefault();
					navigate(attached);
					return;
				}
				if (e.key === "Enter" && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && anchor && anchor === document.activeElement && safeDossierUrl(anchor.href)) {
					e.preventDefault();
					window.open(anchor.href, "_blank", "noopener,noreferrer");
					return;
				}
			}
			if (readOnly || !(e.metaKey || e.ctrlKey)) return;
			if (e.key.toLowerCase() === "s") {
				e.preventDefault();
				handlers.current.save();
				return;
			}
			if (e.key.toLowerCase() === "k" && !e.shiftKey && !e.altKey) {
				e.preventDefault();
				handlers.current.linkSelection();
				return;
			}
			const command = ({ b: "bold", i: "italic", u: "underline" } as Record<string, string>)[e.key.toLowerCase()];
			if (!command) return;
			e.preventDefault();
			handlers.current.exec(command);
		};
		const previews = new Map<string, Promise<string>>();
		const previewRequests = new WeakMap<HTMLAnchorElement, Promise<string>>();
		const preview = (e: Event) => {
			const anchor = (e.target as HTMLElement).closest<HTMLAnchorElement>("a[href]");
			const nested = anchor ? dossierIdOf(anchor.href) : undefined;
			if (!anchor || !nested || anchor.dataset.previewFresh === "true") return;
			const known = previews.get(nested) ?? saved.get("dossiers", nested).then((target) => {
				const opening = blocksOf(target).map(plain).find((text) => text.trim()) ?? "";
				return `${String(target.title ?? "Untitled dossier")}${opening ? `: ${opening.trim().slice(0, 160)}` : ""}`;
			}).catch(() => "");
			previews.set(nested, known);
			previewRequests.set(anchor, known);
			known.then((text) => {
				if (previewRequests.get(anchor) !== known) return;
				if (!text) {
					if (previews.get(nested) === known) previews.delete(nested);
					return;
				}
				if (!anchor.isConnected) return;
				anchor.title = text;
				anchor.dataset.previewFresh = "true";
			});
		};
		const stalePreview = (e: Event) => {
			const anchor = (e.target as HTMLElement).closest<HTMLAnchorElement>("a[href]");
			const nested = anchor ? dossierIdOf(anchor.href) : undefined;
			if (!anchor || !nested || (e instanceof MouseEvent && e.relatedTarget instanceof Node && anchor.contains(e.relatedTarget))) return;
			previews.delete(nested);
			previewRequests.delete(anchor);
			delete anchor.dataset.previewFresh;
			anchor.removeAttribute("title");
		};
		const startComposition = () => { composing.current = true; };
		const endComposition = () => { composing.current = false; };
		root.addEventListener("compositionstart", startComposition);
		root.addEventListener("compositionend", endComposition);
		root.addEventListener("input", input);
		const menu = (e: MouseEvent) => {
			const target = (e.target as HTMLElement).closest<HTMLElement>(".gx-ds-chip");
			const ref = target?.dataset.object;
			if (!ref) return;
			e.preventDefault();
			chipMenu.current(ref, e.clientX, e.clientY);
		};
		root.addEventListener("contextmenu", menu);
		root.addEventListener("click", click);
		root.addEventListener("keydown", key);
		root.addEventListener("mouseover", preview);
		root.addEventListener("focusin", preview);
		root.addEventListener("mouseout", stalePreview);
		root.addEventListener("focusout", stalePreview);
		return () => {
			root.removeEventListener("compositionstart", startComposition);
			root.removeEventListener("compositionend", endComposition);
			root.removeEventListener("input", input);
			root.removeEventListener("contextmenu", menu);
			root.removeEventListener("click", click);
			root.removeEventListener("keydown", key);
			root.removeEventListener("mouseover", preview);
			root.removeEventListener("focusin", preview);
			root.removeEventListener("mouseout", stalePreview);
			root.removeEventListener("focusout", stalePreview);
		};
	}, []);

	const insertObject = (o: Obj, at?: Range) => {
		const root = editor.current;
		if (!root) return;
		const type = types.find((t) => t.apiName === o.__apiName);
		const ref = refOf(o);
		const r = (at && root.contains(at.startContainer) ? at : undefined) ?? (range.current && root.contains(range.current.startContainer) ? range.current : undefined);
		const target = r ?? document.createRange();
		if (!r) {
			const last = root.lastElementChild ?? root;
			target.selectNodeContents(last);
			target.collapse(false);
		}
		const label = titleOf(o, type);
		const el = chip(ref, label, types);
		el.removeAttribute("contenteditable");
		el.textContent = label;
		setInsertOpen(false);
		exec("insertHTML", `${el.outerHTML}&nbsp;`, target);
		setLabels((l) => ({ ...l, [ref]: o }));
	};

	const insertLink = (href: string, label: string, at?: Range) => {
		const root = editor.current;
		if (!root) return;
		if (at) range.current = at;
		const anchor = document.createElement("a");
		anchor.href = new URL(href, location.origin).href;
		anchor.textContent = label;
		const r = range.current;
		if (!r || !root.contains(r.startContainer)) {
			const end = document.createRange();
			end.selectNodeContents(root.lastElementChild ?? root);
			end.collapse(false);
			range.current = end;
		}
		setInsertOpen(false);
		exec("insertHTML", `${anchor.outerHTML}&nbsp;`, at);
	};

	const linkDossier = (target: Saved, at?: Range) => insertLink(dossierPath(target.id), String(target.title ?? "Untitled dossier"), at);

	const attach = (kind: keyof typeof attachKinds, item: Saved, at?: Range) => {
		const info = attachKinds[kind];
		const path = `${gothamHref(info.app) ?? "/"}?${info.param}=${encodeURIComponent(item.id)}`;
		insertLink(path, String(item.title ?? fileKinds[kind].untitled), at);
	};

	const insertPlaceholder = () => {
		const root = editor.current;
		if (!root) return;
		const selected = range.current && !range.current.collapsed && root.contains(range.current.commonAncestorContainer) ? range.current.toString().trim() : "";
		const span = document.createElement("span");
		span.className = "gx-ds-placeholder";
		span.dataset.placeholder = selected || "Placeholder";
		span.textContent = selected || "Placeholder";
		if (!range.current || !root.contains(range.current.startContainer)) {
			const end = document.createRange();
			end.selectNodeContents(root.lastElementChild ?? root);
			end.collapse(false);
			range.current = end;
		}
		setInsertOpen(false);
		exec("insertHTML", `${span.outerHTML}&nbsp;`);
	};

	const dropObject = async (event: DragEvent<HTMLElement>) => {
		if (!event.dataTransfer.types.includes("text/uri-list")) return;
		event.preventDefault();
		if (readOnly) return;
		const raw = event.dataTransfer.getData("text/uri-list").split(/\r?\n/).find((line) => line && !line.startsWith("#"));
		const href = raw && safeDossierUrl(raw);
		if (!href) return;
		const url = new URL(href);
		if (url.username || url.password) return;
		const point = document.caretRangeFromPoint(event.clientX, event.clientY);
		const root = editor.current;
		const at = point && root?.contains(point.startContainer) ? point.cloneRange() : undefined;
		const originalNode = at?.startContainer;
		const position = root && at && positionOf(root, at.startContainer, at.startOffset);
		const dropPosition = () => {
			if (!at || !root || !originalNode || root.contains(originalNode)) return at;
			const restored = position && resolvePosition(root, position);
			if (!restored) return undefined;
			const next = document.createRange();
			next.setStart(restored.node, restored.offset);
			next.collapse(true);
			return next;
		};
		const kind = url.origin === location.origin ? attachmentKind(url) : undefined;
		if (!kind && (url.origin !== location.origin || url.pathname !== "/workspace/dossier" || (!url.searchParams.has("dossier") && !url.searchParams.has("object")))) {
			insertLink(href, href, at);
			return;
		}
		if (kind) {
			const itemId = url.searchParams.get(attachKinds[kind].param);
			if (!itemId || itemId === "." || itemId === "..") return;
			try {
				const item = await saved.get(kind, encodeURIComponent(itemId));
				if (!leaving.current) attach(kind, item, dropPosition());
			} catch {
				if (!leaving.current) setStatus("Could not insert attachment. Try again.");
			}
			return;
		}
		const nested = url.searchParams.get("dossier");
		if (nested) {
			if (nested === id) return;
			try {
				const target = await saved.get("dossiers", nested);
				if (!leaving.current) linkDossier(target, dropPosition());
			} catch {
				setStatus("Could not insert dossier link. Try again.");
			}
			return;
		}
		const ref = url.searchParams.get("object");
		if (!ref || !/^[A-Za-z0-9_.-]+\/.+$/.test(ref)) return;
		try {
			const slash = ref.indexOf("/");
			const object = await getObject(ref.slice(0, slash), ref.slice(slash + 1));
			if (!leaving.current) insertObject(object, dropPosition());
		} catch {
			setStatus("Could not insert object. Try again.");
		}
	};

	const link = (o: Obj) => {
		const ref = refOf(o);
		setLabels((l) => ({ ...l, [ref]: o }));
		if (currentObjects.current.includes(ref)) return;
		const next = [...currentObjects.current, ref];
		currentObjects.current = next;
		setObjects(next);
		persist({ objects: next });
	};

	const unlink = (ref: string) => {
		const next = currentObjects.current.filter((r) => r !== ref);
		currentObjects.current = next;
		editor.current?.querySelectorAll<HTMLElement>(".gx-ds-chip").forEach((el) => {
			if (el.dataset.object === ref) el.replaceWith(document.createTextNode(el.dataset.label ?? el.textContent ?? ""));
		});
		const content = editor.current ? serialize(editor.current) : blocks;
		setBlocks(content);
		setObjects(next);
		persist({ objects: next, content });
	};

	chipMenu.current = (ref, x, y) => {
		const object = labels[ref];
		const origin = `${location.origin}${objectPath(ref)}`;
		const done = (action: () => void) => () => {
			hideContextMenu();
			action();
		};
		showContextMenu({
			isDarkTheme: true,
			popoverClassName: "gx-ds-chip-menu",
			targetOffset: { left: x, top: y },
			content: (
				<Menu>
					<MenuItem icon="document-open" text="Open object" onClick={done(() => navigate(objectPath(ref)))} />
					{!readOnly && object && <MenuItem icon="graph" text="Add to graph" onClick={done(() => sendTo("graph", [object]))} />}
					{!readOnly && object && <MenuItem icon="globe-network" text="Add to map" onClick={done(() => sendTo("gaia", [object]))} />}
					<MenuItem icon="link" text="Copy link" onClick={done(() => void navigator.clipboard?.writeText(origin).catch(() => undefined))} />
					{!readOnly && <MenuDivider />}
					{!readOnly && <MenuItem icon="unlink" text="Unlink object" intent="danger" onClick={done(() => unlink(ref))} />}
				</Menu>
			),
		});
	};

	const headings = blocks.map((b, i) => ({ b, i })).filter(({ b }) => b.type === "h1" || b.type === "h2" || b.type === "h3");
	const selectedHeading = Math.min(active, Math.max(0, headings.length - 1));
	const jump = (n: number) => {
		setActive(n);
		editor.current?.querySelectorAll("h1,h2,h3")[n]?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", block: "start" });
	};
	const mentioned = new Set(mentionsOf(blocks));
	const colorTool = (icon: IconName, label: string, command: string, colors: readonly string[]) => (
		<Popover minimal placement="bottom-start" popoverClassName="gx-ds-color-popover" portalClassName={`gx-ds-color-${command}`} isOpen={openColor === command} canEscapeKeyClose={false} autoFocus={false} enforceFocus={false} onInteraction={(open) => { if (!open && colorActive.current === command) colorActive.current = undefined; setOpenColor((current) => open ? command : current === command ? undefined : current); }} shouldReturnFocusOnClose={false} onOpening={() => { colorActive.current = command; const portal = document.querySelector(`.gx-ds-color-${command}`); portal?.removeAttribute("inert"); portal?.querySelector<HTMLElement>(".gx-ds-colors")?.focus(); }} onClosing={() => document.querySelector(`.gx-ds-color-${command}`)?.setAttribute("inert", "")} content={
			<div className="gx-ds-colors" role="group" tabIndex={-1} aria-label={label} onKeyDownCapture={(event) => {
				if (event.key !== "Tab") return;
				const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
				const edge = event.shiftKey ? buttons[0] : buttons.at(-1);
				if (document.activeElement !== edge && !(event.shiftKey && document.activeElement === event.currentTarget)) return;
				colorActive.current = undefined;
				setOpenColor(undefined);
				const trigger = editor.current?.closest(".gx-ds")?.querySelector<HTMLElement>(`[aria-label="${label}"]`);
				trigger?.focus();
			}} onClickCapture={(event) => {
				if (colorActive.current === command) return;
				event.preventDefault();
				event.stopPropagation();
			}}>
				{colors.map((color) => <Button key={color} variant="minimal" className="bp6-popover-dismiss" aria-label={`${label} ${color}`} title={color} onMouseDown={(event) => event.preventDefault()} onClick={() => { colorActive.current = undefined; setOpenColor(undefined); exec(command, color); editor.current?.focus(); }}><span className="gx-ds-swatch" style={{ backgroundColor: color }} /></Button>)}
			</div>
		}>
			<Button variant="minimal" className="gx-ds-tool" aria-label={label} title={label} onMouseDown={(event) => event.preventDefault()}>
				{icon === "font" ? (
					<svg className="gx-icon" width={14} height={14} viewBox="0 0 16 16" aria-hidden="true">
						{getIconPaths("font", 16)?.map((d) => <path key={d} d={d} fillRule="evenodd" transform="translate(0 -1) scale(1 .85)" />)}
						<rect y={13} width={16} height={2} />
					</svg>
				) : <IconFor name={icon} size={14} />}
			</Button>
		</Popover>
	);
	const tool = (icon: IconName, label: string, run: () => void, command?: string) => (
		<Button variant="minimal" className={`gx-ds-tool${command && marks[command] ? " gx-on" : ""}`} aria-label={label} aria-pressed={command ? !!marks[command] : undefined} title={label} onMouseDown={(e) => e.preventDefault()} onClick={run}>
			<IconFor name={icon} size={14} />
		</Button>
	);

	return (
		<div className="gx-ds">
			<div
				className="gx-ds-toolbar"
				role="toolbar"
				aria-label="Formatting"
				onKeyDown={(event) => {
					if (event.nativeEvent.isComposing || event.keyCode === 229 || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
					if (!(event.target instanceof HTMLElement) || !event.currentTarget.contains(event.target) || event.target instanceof HTMLSelectElement) return;
					const stops = [...event.currentTarget.querySelectorAll<HTMLElement>("button:enabled, select:enabled")].filter((el) => el.getClientRects().length);
					const at = stops.indexOf(event.target);
					if (at < 0) return;
					const next = event.key === "Home" ? 0 : event.key === "End" ? stops.length - 1 : (at + (event.key === "ArrowRight" ? 1 : stops.length - 1)) % stops.length;
					event.preventDefault();
					stops[next]?.focus();
				}}
			>
				{!readOnly && (
				<>
				{tool("undo", "Undo", () => exec("undo"))}
				{tool("redo", "Redo", () => exec("redo"))}
				<span className="gx-ds-sep" />
				<div className="gx-ds-style" data-style={style}>
					<IconFor name={style === "h1" ? "header-one" : style === "h2" ? "header-two" : style === "h3" ? "header-three" : "paragraph"} size={14} />
					<HTMLSelect minimal iconName="caret-down" aria-label="Text style" value={style} options={styles} onChange={(e) => exec("formatBlock", e.target.value)} />
				</div>
				<span className="gx-ds-sep" />
				{tool("bold", "Bold", () => exec("bold"), "bold")}
				{tool("italic", "Italic", () => exec("italic"), "italic")}
				{tool("underline", "Underline", () => exec("underline"), "underline")}
				{tool("strikethrough", "Strikethrough", () => exec("strikeThrough"), "strikeThrough")}
				{colorTool("font", "Text color", "foreColor", ["#1c2127", "#c23030", "#c87619", "#238551", "#215db0", "#8f398f"])}
				{colorTool("highlight", "Highlight color", "hiliteColor", ["#ffffff", "#fff1b8", "#f8c6da", "#d2e8cc", "#c9e2ff", "#e4d4f4"])}
				<span className="gx-ds-sep" />
				{tool("properties", "Bulleted list", () => exec("insertUnorderedList"), "insertUnorderedList")}
				{tool("numbered-list", "Numbered list", () => exec("insertOrderedList"), "insertOrderedList")}
				<Popover
					minimal
					placement="bottom-start"
					isOpen={linkOpen}
					canEscapeKeyClose={false}
					autoFocus={false}
					enforceFocus={false}
					shouldReturnFocusOnClose={false}
					portalClassName="gx-ds-link-portal"
					className="gx-ds-link-target"
					onInteraction={(open) => {
						if (!open && linkOpen) closeLink(true);
					}}
					onOpening={() => {
						document.querySelector(".gx-ds-link-portal")?.removeAttribute("inert");
						linkInput.current?.focus();
						linkInput.current?.select();
					}}
					onClosing={() => document.querySelector(".gx-ds-link-portal")?.setAttribute("inert", "")}
					content={
						<form className="gx-ds-link" aria-label="Add link" onSubmit={(event) => {
							event.preventDefault();
							applyLink();
						}} onKeyDown={(event) => {
							if (event.nativeEvent.isComposing || event.keyCode === 229) {
								if (event.key === "Enter") event.preventDefault();
								return;
							}
							if (event.key !== "Escape") return;
							event.preventDefault();
							event.stopPropagation();
							closeLink();
						}}>
							<InputGroup leftIcon="link" aria-label="Link URL" aria-invalid={linkError} intent={linkError ? "danger" : "none"} inputRef={linkInput} value={linkValue} onValueChange={(value) => {
								setLinkValue(value);
								setLinkError(false);
							}} />
							<Button type="submit" intent="primary" text="Apply" />
							{linkError && <p className="gx-ds-link-error" role="alert">Enter a web address that starts with http:// or https://.</p>}
						</form>
					}
				>
					<Button variant="minimal" className={`gx-ds-tool${linkOpen ? " gx-on" : ""}`} aria-label="Add link" aria-expanded={linkOpen} title="Add link" onMouseDown={(e) => e.preventDefault()} onClick={() => (linkOpen ? closeLink(true) : linkSelection())} {...linkTriggerKeys}>
						<IconFor name="link" size={14} />
					</Button>
				</Popover>
				<span className="gx-ds-sep" />
				<Popover
					minimal
					placement="bottom-start"
					isOpen={insertOpen}
					canEscapeKeyClose={false}
					onInteraction={setInsertOpen}
					portalClassName="gx-ds-insert-portal"
					onOpening={() => {
						document.querySelector(".gx-ds-insert-portal")?.removeAttribute("inert");
						requestAnimationFrame(() => document.querySelector<HTMLInputElement>(".gx-ds-insert-portal input")?.focus());
					}}
					onClosing={() => document.querySelector(".gx-ds-insert-portal")?.setAttribute("inert", "")}
					enforceFocus={false}
					shouldReturnFocusOnClose={false}
					content={
						<div className="gx-ds-insert" role="dialog" aria-label="Insert into dossier" onKeyDown={(event) => {
							if (event.key !== "Tab" || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return;
							const stops = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("button:enabled,input:enabled,a[href],[tabindex]")).filter((el) => el.tabIndex >= 0 && el.getClientRects().length);
							if (event.target !== (event.shiftKey ? stops[0] : stops.at(-1))) return;
							const next = event.shiftKey ? editor.current?.closest(".gx-ds")?.querySelector<HTMLElement>('.gx-ds-toolbar [aria-label="Add link"]') : panelTrigger.current;
							if (!next) return;
							event.preventDefault();
							setInsertOpen(false);
							next.focus();
						}} onClickCapture={(event) => {
							if (insertLive.current) return;
							event.preventDefault();
							event.stopPropagation();
						}}>
							<ObjectSearch placeholder="Search objects to mention" onPick={(object) => insertObject(object)} />
							<DossierPicker currentId={id} onPick={linkDossier} />
							<AttachPicker onPick={attach} />
							{doc.template === true && <Button fill alignText="left" variant="minimal" icon="new-text-box" text="Placeholder" onMouseDown={(event) => event.preventDefault()} onClick={insertPlaceholder} />}
						</div>
					}
				>
					<Button variant="minimal" className={`gx-ds-tool gx-ds-text${insertOpen ? " gx-on" : ""}`} aria-pressed={insertOpen} icon={<IconFor name="plus" size={14} />} rightIcon={<IconFor name="caret-down" size={14} />} text="Insert" onMouseDown={(e) => e.preventDefault()} {...insertTriggerKeys} />
				</Popover>
				</>
				)}
				<span className="gx-toolbar-spacer" />
				<output className="gx-ds-status">{status || `Edited ${new Date(doc.updatedAt).toLocaleString()}${doc.updatedBy ? ` by ${find(String(doc.updatedBy))?.displayName ?? ""}` : ""}`}</output>
				{!readOnly && <Button ref={activityTrigger} variant="minimal" className={`gx-ds-tool gx-ds-text${panel === "activity" ? " gx-on" : ""}`} aria-expanded={panel === "activity"} aria-controls={panel === "activity" ? activityId : undefined} icon={<IconFor name="comment" size={16} />} text="Activity" onClick={() => setPanel(panel === "activity" ? false : "activity")} />}
				<Button ref={panelTrigger} variant="minimal" className={`gx-ds-tool gx-ds-text${panel === "linked" ? " gx-on" : ""}`} aria-expanded={panel === "linked"} aria-controls={panel === "linked" ? panelId : undefined} icon={<IconFor name="link" size={16} />} text={`Linked objects ${objects.length}`} onClick={() => setPanel(panel === "linked" ? false : "linked")} />
			</div>
			<div className="gx-ds-body">
				<nav
					className="gx-ds-outline"
					aria-label="Outline"
					onKeyDown={(event) => {
						if (event.nativeEvent.isComposing || event.keyCode === 229 || !["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
						if (!(event.target instanceof HTMLElement)) return;
						const items = [...event.currentTarget.querySelectorAll<HTMLElement>(".gx-ds-outline-item")];
						const at = items.indexOf(event.target);
						if (at < 0) return;
						const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (at + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length;
						event.preventDefault();
						items[next]?.focus();
					}}
				>
					<span className="gx-ds-outline-title" title={String(doc.title ?? "Untitled dossier")}>{String(doc.title ?? "Untitled dossier")}</span>
					{headings.map(({ b, i }, n) => (
						<Button key={i} variant="minimal" className={`gx-ds-outline-item gx-ds-${b.type}${n === selectedHeading ? " gx-on" : ""}`} aria-current={n === selectedHeading ? "location" : undefined} title={plain(b) || "Untitled section"} onClick={() => jump(n)}>
							{plain(b) || "Untitled section"}
						</Button>
					))}
				</nav>
				<div className="gx-ds-page">
					<DraftRecovery id={id} focusAfterDiscard={() => editor.current?.focus()} />
					<section ref={editor} className="gx-ds-doc" tabIndex={readOnly ? -1 : undefined} contentEditable={!readOnly} suppressContentEditableWarning aria-label="Dossier text" onDragOver={(event) => { if (event.dataTransfer.types.includes("text/uri-list")) event.preventDefault(); }} onDrop={dropObject} />
				</div>
				{panel === "activity" && <ActivityPanel dossierId={id} panelId={activityId} onClose={() => { setPanel(false); activityTrigger.current?.focus(); }} />}
				{panel === "linked" && (
					<aside id={panelId} className="gx-ds-panel" aria-label="Linked objects" onKeyDown={(event) => {
						if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229 || !(event.target instanceof Element)) return;
						if (!event.currentTarget.contains(event.target) || event.target.closest('[role="combobox"][aria-expanded="true"]')) return;
						event.preventDefault();
						event.stopPropagation();
						setPanel(false);
						panelTrigger.current?.focus();
					}}>
						<header className="gx-ds-panel-head">
							<span>Linked objects</span>
							<Tag round minimal className="gx-oe-count">
								{objects.length}
							</Tag>
						</header>
						{!readOnly && (
							<div className="gx-ds-panel-search">
								<ObjectSearch placeholder="Link an object" onPick={link} />
							</div>
						)}
						<div className="gx-ds-panel-list">
							{objects.length === 0 && <NonIdealState className="gx-ov-empty" icon="link" description={readOnly ? "No linked objects." : "Mention an object or link one here."} />}
							{objects.map((ref) => {
								const typeName = ref.slice(0, ref.indexOf("/"));
								const t = types.find((x) => x.apiName === typeName);
								const v = visualOf(typeName, t);
								const o = labels[ref];
								return (
									<div
										key={ref}
										className="gx-ds-obj"
										onContextMenu={(event) => {
											event.preventDefault();
											chipMenu.current(ref, event.clientX, event.clientY);
										}}
									>
										<Button variant="minimal" className="gx-ds-obj-open" draggable={!readOnly} onDragStart={(event) => { event.dataTransfer.setData("text/uri-list", new URL(objectPath(ref), location.origin).href); event.dataTransfer.effectAllowed = "copy"; }} onClick={() => navigate(objectPath(ref))}>
											<Square icon={v.icon} color={v.color} size={24} />
											<span className="gx-ds-obj-text">
												<span className="gx-oe-ellipsis">{o ? titleOf(o, t) : ref.slice(ref.indexOf("/") + 1)}</span>
												<span className="gx-ds-obj-sub">
													<span className="gx-ds-obj-type">{t?.displayName ?? typeName}</span>
													{mentioned.has(ref) && <span className="gx-ds-mentioned">• mentioned</span>}
												</span>
											</span>
										</Button>
										{!readOnly && <Button variant="minimal" className="gx-ds-tool" aria-label="Unlink object" title="Unlink object" onClick={(event) => {
											const row = event.currentTarget.closest(".gx-ds-obj");
											const next = row?.nextElementSibling ?? row?.previousElementSibling;
											const target = next?.querySelector<HTMLElement>('[aria-label="Unlink object"]') ?? row?.closest(".gx-ds-panel")?.querySelector<HTMLInputElement>(".gx-ds-panel-search input");
											unlink(ref);
											target?.focus();
										}}>
											<IconFor name="cross" size={16} />
										</Button>}
									</div>
								);
							})}
						</div>
					</aside>
				)}
			</div>
		</div>
	);
};

const newDossier = async (title: string, objs: Obj[], types: ObjectType[], template?: Saved, asTemplate = false) => {
	const origin = location.href;
	const navigation = new AbortController();
	addEventListener("popstate", () => navigation.abort(), { once: true, signal: navigation.signal });
	try {
		const created = await saved.create("dossiers", {
			title,
			objects: template ? objectsOf(template) : objs.map(refOf),
			content: template
				? blocksOf(template).map((block) => ({ ...block, spans: block.spans.map((span) => ({ ...span })) }))
				: !objs.length && !asTemplate
					? [{ type: "p", spans: [] }]
					: [
							{ type: "h1", spans: [{ text: title }] },
							...(objs.length ? [{ type: "p", spans: objs.flatMap((o) => [{ object: refOf(o), label: titleOf(o, types.find((t) => t.apiName === o.__apiName)) }, { text: " " }]) }] : []),
							{ type: "h2", spans: [{ text: "Summary" }] },
							{ type: "p", spans: [] },
						],
			...(asTemplate ? { template: true } : {}),
		});
		if (!navigation.signal.aborted && location.href === origin) {
			navigate(dossierPath(created.id));
			focusTitle();
		}
	} finally {
		navigation.abort();
	}
};

const Home = ({ types }: { types: ObjectType[] }) => {
	const [list, setList] = useState<Saved[]>();
	const [query, setQuery] = useState("");
	const [failed, setFailed] = useState(false);
	const [templatesOpen, setTemplatesOpen] = useState(false);
	const templateActive = useRef(false);
	const chooserSession = useRef(0);
	const closeChooser = () => {
		chooserSession.current++;
		templateActive.current = false;
		setTemplateError("");
		setTemplatesOpen(false);
		(moreCreate.current ?? newDossierButton.current)?.focus();
	};
	useEffect(() => {
		if (!templatesOpen) return;
		const escapeChooser = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
			event.preventDefault();
			event.stopPropagation();
			chooserSession.current++;
			templateActive.current = false;
			setTemplateError("");
			setTemplatesOpen(false);
			(moreCreate.current ?? newDossierButton.current)?.focus();
		};
		addEventListener("keydown", escapeChooser, true);
		return () => removeEventListener("keydown", escapeChooser, true);
	}, [templatesOpen]);
	const templateSearch = useRef<HTMLInputElement>(null);
	const newDossierButton = useRef<HTMLButtonElement>(null);
	const moreCreate = useRef<HTMLButtonElement>(null);
	const [templateQuery, setTemplateQuery] = useState("");
	const [templateError, setTemplateError] = useState("");
	const [creatingFromTemplate, setCreatingFromTemplate] = useState(false);
	const [creationError, setCreationError] = useState("");
	const creating = useRef(false);
	const create = async (template?: Saved, asTemplate = false) => {
		if (creating.current) return;
		const session = chooserSession.current;
		creating.current = true;
		setCreatingFromTemplate(true);
		if (template) templateSearch.current?.focus();
		setTemplateError("");
		setCreationError("");
		try {
			await newDossier(asTemplate ? "Untitled template" : "Untitled dossier", [], types, template, asTemplate);
		} catch {
			if (template) {
				if (session === chooserSession.current) setTemplateError("Could not create dossier. Try again.");
			} else setCreationError("Could not create dossier. Try again.");
		} finally {
			creating.current = false;
			setCreatingFromTemplate(false);
		}
	};
	const filterInput = useRef<HTMLInputElement>(null);
	const removing = useRef(new Set<string>());
	const [removingIds, setRemovingIds] = useState<string[]>([]);
	const [removeError, setRemoveError] = useState("");
	const remove = async (doc: Saved) => {
		if (removing.current.has(doc.id)) return;
		removing.current.add(doc.id);
		setRemovingIds([...removing.current]);
		setRemoveError("");
		try {
			await saved.remove("dossiers", doc.id);
			setList((list) => list?.filter((item) => item.id !== doc.id));
		} catch {
			setRemoveError(`Could not move ${String(doc.title)} to the trash. Try again.`);
		} finally {
			removing.current.delete(doc.id);
			setRemovingIds([...removing.current]);
		}
	};
	const [attempt, setAttempt] = useState(0);
	useEffect(() => {
		let live = true;
		if (attempt) {
			setFailed(false);
			setList(undefined);
		}
		saved
			.list("dossiers")
			.then((l) => {
				if (live) setList(l.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
			})
			.catch(() => {
				if (live) setFailed(true);
			});
		return () => {
			live = false;
		};
	}, [attempt]);
	const people = usePeople((list ?? []).flatMap((d) => [d.updatedBy, d.createdBy]));
	const needle = query.trim().toLowerCase();
	const dossiers = list?.filter((d) => !d.template);
	const shown = (dossiers ?? []).filter((d) => !needle || String(d.title).toLowerCase().includes(needle));
	const templateNeedle = templateQuery.trim().toLowerCase();
	const availableTemplates = (list ?? []).filter((d) => d.template === true);
	const templates = availableTemplates
		.map((doc) => ({ doc, title: String(doc.title), author: people(doc.createdBy ?? "")?.displayName ?? "" }))
		.filter(({ title, author }) => [title, author].some((value) => value.toLowerCase().includes(templateNeedle)));
	const shownTemplates = availableTemplates.filter((d) => !needle || [String(d.title), people(d.createdBy ?? "")?.displayName ?? ""].some((value) => value.toLowerCase().includes(needle)));
	const row = (d: Saved) => {
			const by = people(String(d.updatedBy ?? d.createdBy ?? ""));
			return (
				<div
					key={d.id}
					className="gx-ds-home-row" role="listitem"
					onContextMenu={(event) => {
						event.preventDefault();
						const href = `${location.origin}${dossierPath(d.id)}`;
						const done = (action: () => void) => () => {
							hideContextMenu();
							action();
						};
						showContextMenu({
							isDarkTheme: true,
							popoverClassName: "gx-ds-row-menu",
							targetOffset: { left: event.clientX, top: event.clientY },
							content: (
								<Menu>
									<MenuItem icon="document-open" text="Open" onClick={done(() => navigate(dossierPath(d.id)))} />
									<MenuItem icon="share" text="Open in new tab" onClick={done(() => window.open(href, "_blank", "noopener"))} />
									<MenuItem icon="link" text="Copy link" onClick={done(() => void navigator.clipboard?.writeText(href).catch(() => undefined))} />
									{!readOnly && (d.template ? <MenuItem icon="duplicate" text="New dossier from template" onClick={done(() => void create(d))} /> : <MenuItem icon="new-text-box" text="Save copy as template" onClick={done(() => void create(d, true))} />)}
									{!readOnly && <MenuDivider />}
									{!readOnly && <MenuItem icon="trash" intent="danger" text="Move to trash" onClick={done(() => void remove(d))} />}
								</Menu>
							),
						});
					}}
				>
					<Button variant="minimal" className="gx-ds-home-open" draggable={!d.template} onDragStart={(event) => homeArtifactDrag(event.dataTransfer, dossierPath(d.id), location.origin)} onClick={() => navigate(dossierPath(d.id))}>
						<IconFor name="document" size={16} />
						<span className="gx-oe-ellipsis gx-ds-home-title">{String(d.title)}</span>
						<span className="gx-ds-home-meta">
							{objectsOf(d).length} linked {objectsOf(d).length === 1 ? "object" : "objects"}
						</span>
						<span className="gx-ds-home-meta gx-ds-home-when">
							{new Date(d.updatedAt).toLocaleDateString()}
							{by ? ` • ${by.displayName}` : ""}
						</span>
					</Button>
					<Button variant="minimal" className="gx-ds-tool" aria-label={`Move ${String(d.title)} to the trash`} title="Move to trash" loading={removingIds.includes(d.id)} onClick={(event) => {
							if (document.activeElement === event.currentTarget) {
								const row = event.currentTarget.closest(".gx-ds-home-row");
								const next = row?.nextElementSibling?.querySelector<HTMLButtonElement>("button.gx-ds-tool:not(:disabled)");
								const previous = row?.previousElementSibling?.querySelector<HTMLButtonElement>("button.gx-ds-tool:not(:disabled)");
								(next ?? previous ?? filterInput.current)?.focus();
							}
							void remove(d);
						}}>
						<IconFor name="trash" size={16} />
					</Button>
				</div>
			);
		};
	return (
		<div className="gx-dossier-home">
			<div className="gx-dossier-home-inner">
				<div className="gx-ds-home-head">
					<h1 className="gx-oe-title">Dossiers</h1>
					<span className="gx-toolbar-spacer" />
					<ButtonGroup>
						<Button ref={newDossierButton} intent="primary" icon="add" text="New dossier" loading={creatingFromTemplate} onClick={(event) => {
							if (document.activeElement === event.currentTarget) moreCreate.current?.focus();
							void create();
						}} />
						<Popover
							placement="bottom-end"
							portalClassName="gx-ds-create-portal"
							content={
								<Menu>
									<MenuItem icon="duplicate" text="New dossier from template…" onClick={() => setTemplatesOpen(true)} />
									<MenuItem icon="new-text-box" text="New template" disabled={creatingFromTemplate} onClick={() => create(undefined, true)} />
								</Menu>
							}
						>
							<Button ref={moreCreate} intent="primary" icon="caret-down" aria-label="More ways to create" />
						</Popover>
					</ButtonGroup>
				</div>
				{creationError && <p role="alert">{creationError}</p>}
				<InputGroup leftIcon="search" placeholder="Filter dossiers by title" aria-label="Filter dossiers by title" inputRef={filterInput} value={query} onValueChange={setQuery} />
				<div className="gx-oe-group-head">
					<span className="gx-oe-heading">Recent dossiers</span>
					{list && (
						<Tag round minimal className="gx-oe-count">
							{shown.length}
						</Tag>
					)}
				</div>
				{!list && !failed && (
					<output aria-label="Loading dossiers">
						<Spinner size={20} />
					</output>
				)}
				{failed && (
					<output>
						Could not load dossiers.
						<Button text="Retry" onClick={() => {
							filterInput.current?.focus();
							setAttempt((current) => current + 1);
						}} />
					</output>
				)}
				{dossiers?.length === 0 && <NonIdealState icon="document" title="No dossiers yet" description="A dossier is where you write up a case and link the objects it is about." action={<Button icon="add" text="New dossier" onClick={() => create()} />} />}
				{!!dossiers?.length && shown.length === 0 && (
					<NonIdealState
						icon="search"
						title="No matching dossiers"
						action={<Button text="Clear filter" onClick={() => {
							setQuery("");
							filterInput.current?.focus();
						}} />}
					/>
				)}
				{removeError && <p role="alert">{removeError}</p>}
				<div className="gx-ds-home-list" role="list" aria-label="Recent dossiers">{shown.map(row)}</div>
				{!!shownTemplates.length && (
					<>
						<div className="gx-oe-group-head">
							<span className="gx-oe-heading">Templates</span>
							<Tag round minimal className="gx-oe-count">
								{shownTemplates.length}
							</Tag>
						</div>
						<div className="gx-ds-home-list" role="list" aria-label="Templates">{shownTemplates.map(row)}</div>
					</>
				)}
				<div className="gx-oe-group-head">
					<span className="gx-oe-heading">Object profiles</span>
				</div>
				<ObjectSearch placeholder="Find an object to see its profile and dossiers" onPick={(o) => navigate(objectPath(refOf(o)))} />
			</div>
			<Dialog isOpen={templatesOpen} canEscapeKeyClose={false} shouldReturnFocusOnClose={false} enforceFocus={templatesOpen} onClose={closeChooser} onOpening={() => { templateActive.current = true; document.querySelector(".gx-ds-templates")?.closest(".bp6-portal")?.removeAttribute("inert"); }} onOpened={() => templateSearch.current?.focus()} onClosing={() => document.querySelector(".gx-ds-templates")?.closest(".bp6-portal")?.setAttribute("inert", "")} title="Choose a template" icon="duplicate" className="bp6-dark gx-ds-templates">
				<DialogBody onClickCapture={(event) => {
					if (templateActive.current) return;
					event.preventDefault();
					event.stopPropagation();
				}}>
					<InputGroup leftIcon="search" aria-label="Search templates" inputRef={templateSearch} placeholder="Search templates by name or author" value={templateQuery} onValueChange={setTemplateQuery} />
					{templateError && <p role="alert">{templateError}</p>}
					{!list && !failed && (
						<output aria-label="Loading templates">
							<Spinner size={20} />
						</output>
					)}
					{failed && (
						<p role="alert">
							Could not load templates.
							<Button text="Retry" onClick={() => {
								templateSearch.current?.focus();
								setAttempt((current) => current + 1);
							}} />
						</p>
					)}
					{list && availableTemplates.length === 0 && <NonIdealState icon="document" title="No templates found" />}
					{availableTemplates.length > 0 && templates.length === 0 && (
						<NonIdealState icon="search" title="No matching templates" action={<Button text="Clear search" onClick={() => {
							setTemplateQuery("");
							templateSearch.current?.focus();
						}} />} />
					)}
					{templates.map(({ doc, title, author }) => (
						<Button key={doc.id} fill alignText="left" variant="minimal" icon="document" disabled={creatingFromTemplate} text={author ? `${title} · ${author}` : title} onClick={() => create(doc)} />
					))}
				</DialogBody>
				<DialogFooter actions={<Button text="Cancel" onClick={closeChooser} />} />
			</Dialog>
		</div>
	);
};

const ObjectView = ({ ref_, types }: { ref_: string; types: ObjectType[] }) => {
	const [obj, setObj] = useState<Obj | null>();
	const profileRetry = useRef<string>(undefined);
	const profileLoading = useRef<HTMLOutputElement>(null);
	const profileRetryButton = useRef<HTMLButtonElement>(null);
	const profileTitle = useRef<HTMLHeadingElement>(null);
	useLayoutEffect(() => {
		if (profileRetry.current !== ref_) {
			profileRetry.current = undefined;
			return;
		}
		if (obj === undefined) {
			profileLoading.current?.focus();
			return;
		}
		profileRetry.current = undefined;
		if (obj && refOf(obj) !== ref_) return;
		if (document.activeElement === document.body) (profileTitle.current ?? profileRetryButton.current)?.focus();
	}, [obj, ref_]);
	const [creating, setCreating] = useState(false);
	const [createError, setCreateError] = useState("");
	const [copyError, setCopyError] = useState("");
	const createPending = useRef(false);
	const createRequest = useRef(0);
	const profile = useRef(ref_);
	const copyRequest = useRef(0);
	profile.current = ref_;
	const [sections, setSections] = useState<Section[] | null>();
	const [dossiers, setDossiers] = useState<Saved[] | null>();
	const [tab, setTab] = useState("overview");
	const [collapsed, setCollapsed] = useState(false);
	const sectionsNav = useRef<HTMLElement>(null);
	const moreTrigger = useRef<HTMLButtonElement>(null);
	const moreActive = useRef(false);
	const moreKeyRelease = useRef(false);
	const [moreOpen, setMoreOpen] = useState(false);
	useEffect(() => {
		if (!moreOpen) return;
		const closeMore = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
			event.preventDefault();
			event.stopPropagation();
			moreActive.current = false;
			setMoreOpen(false);
			moreTrigger.current?.focus();
		};
		addEventListener("keydown", closeMore, true);
		return () => removeEventListener("keydown", closeMore, true);
	}, [moreOpen]);
	const typeOf = (name: string) => types.find((t) => t.apiName === name);
	const type = obj ? typeOf(obj.__apiName) : undefined;
	useArtifactTitle(obj ? titleOf(obj, type) : "Dossier");

	useEffect(() => {
		setObj((current) => (current && refOf(current) === ref_ ? current : undefined));
		createRequest.current++;
		createPending.current = false;
		setCreating(false);
		setCreateError("");
		copyRequest.current++;
		setCopyError("");
		moreActive.current = false;
		setMoreOpen(false);
		setSections(undefined);
		setDossiers(undefined);
		setTab("overview");
	}, [ref_]);

	useEffect(() => {
		if (obj !== undefined) return;
		const slash = ref_.indexOf("/");
		if (slash < 0) {
			setObj(null);
			return;
		}
		const typeName = ref_.slice(0, slash);
		const pk = ref_.slice(slash + 1);
		let live = true;
		getObject(typeName, pk)
			.then((o) => {
				if (live) setObj(o);
			})
			.catch(() => {
				if (live) setObj(null);
			});
		return () => {
			live = false;
		};
	}, [obj, ref_]);

	useEffect(() => {
		if (!obj || refOf(obj) !== ref_ || sections !== undefined) return;
		let live = true;
		const typeName = obj.__apiName;
		const pk = String(obj.__primaryKey);
		linkTypes(typeName, true)
			.then((links) => live && Promise.all(links.map(async (link) => ({ link, objs: await linkedObjects(typeName, pk, link.apiName, true) }))))
			.then((loaded) => {
				if (live && loaded) setSections(loaded);
			})
			.catch(() => {
				if (live) setSections(null);
			});
		return () => {
			live = false;
		};
	}, [obj, ref_, sections]);

	useEffect(() => {
		if (!obj || refOf(obj) !== ref_ || dossiers !== undefined) return;
		let live = true;
		saved
			.list("dossiers")
			.then((list) => {
				if (live) setDossiers(list.filter((d) => !d.template && objectsOf(d).includes(ref_)));
			})
			.catch(() => {
				if (live) setDossiers(null);
			});
		return () => {
			live = false;
		};
	}, [obj, ref_, dossiers]);

	if (obj === undefined) return <output ref={profileLoading} tabIndex={-1} aria-label="Loading object" onBlur={() => { profileRetry.current = undefined; }}><Spinner size={24} className="gx-pad" /></output>;
	if (obj === null)
		return (
			<NonIdealState
				className="gx-ov-empty"
				icon="issue"
				title="Could not load object"
				action={
					<>
						{ref_.includes("/") && <Button ref={profileRetryButton} text="Retry" onClick={(event) => {
							if (event.currentTarget === document.activeElement) profileRetry.current = ref_;
							setObj(undefined);
						}} />}
						<Button text="All dossiers" onClick={() => navigate("/workspace/dossier")} />
					</>
				}
			/>
		);

	const copy = async (text: string) => {
		const source = ref_;
		const request = ++copyRequest.current;
		try {
			if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
			await navigator.clipboard.writeText(text);
			if (profile.current === source && request === copyRequest.current) setCopyError("");
		} catch {
			if (profile.current === source && request === copyRequest.current) setCopyError("Could not copy. Try again.");
		}
	};
	const v = visualOf(type?.apiName, type);
	const timeline = (sections ?? [])
		.flatMap((s) => s.objs.map((o) => ({ o, date: dateOf(o) })))
		.filter((x): x is { o: Obj; date: string } => !!x.date)
		.sort((a, b) => b.date.localeCompare(a.date));
	const props = propertiesOf(obj);
	const active = sections?.find((s) => s.link.apiName === tab);
	const create = async () => {
		if (createPending.current) return;
		const source = ref_;
		const request = ++createRequest.current;
		createPending.current = true;
		setCreating(true);
		setCreateError("");
		try {
			await newDossier(titleOf(obj, type), [obj], types);
		} catch {
			if (profile.current === source && request === createRequest.current) setCreateError("Could not create dossier. Try again.");
		} finally {
			if (request === createRequest.current) {
				createPending.current = false;
				setCreating(false);
			}
		}
	};

	const linkRow = (o: Obj) => {
		const t = typeOf(o.__apiName);
		const lv = visualOf(t?.apiName, t);
		return (
			<Button variant="minimal" key={`${o.__apiName}:${o.__primaryKey}`} className="gx-ov-row" onClick={() => navigate(objectPath(refOf(o)))}>
				<Square icon={lv.icon} color={lv.color} size={22} />
				<span className="gx-oe-ellipsis">{titleOf(o, t)}</span>
				<span className="gx-ov-row-meta">{dateOf(o) ?? t?.displayName}</span>
			</Button>
		);
	};

	return (
		<div className={`gx-ov${collapsed ? " gx-collapsed" : ""}`}>
			<aside ref={sectionsNav} className="gx-ov-nav" aria-label="Sections" tabIndex={-1}>
				<header className="gx-ov-nav-head">
					<Square icon={v.icon} color={v.color} size={34} />
					{!collapsed && <span className="gx-ov-nav-title">{type?.displayName}</span>}
					<Button variant="minimal" className="gx-ov-icon-btn" aria-label={collapsed ? "Expand sections" : "Collapse sections"} aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>
						<IconFor name={collapsed ? "menu-open" : "menu-closed"} size={16} />
					</Button>
				</header>
				{!collapsed && (
					<Tabs id="gx-ov-tabs" vertical animate={false} className="gx-ov-tabs" selectedTabId={tab} onChange={(id) => setTab(String(id))}>
						<Tab id="overview" className={`gx-ov-tab${tab === "overview" ? " gx-on" : ""}`} title="Overview" />
						{sections?.map((s) => (
							<Tab
								id={s.link.apiName}
								key={s.link.apiName}
								className={`gx-ov-tab${tab === s.link.apiName ? " gx-on" : ""}`}
								title={
									<>
										{s.link.displayName}
										<Tag round minimal className="gx-oe-count">
											{s.objs.length}
										</Tag>
									</>
								}
							/>
						))}
					</Tabs>
				)}
			</aside>
			<div className="gx-ov-page">
				<header className="gx-ov-head">
					<Square icon={v.icon} color={v.color} size={40} />
					<div className="gx-ov-head-text">
						<h1 ref={profileTitle} tabIndex={-1} className="gx-ov-title">{titleOf(obj, type)}</h1>
						<span className="gx-ov-pk">
							{type?.displayName} • {String(obj.__primaryKey)}
						</span>
					</div>
					<span className="gx-toolbar-spacer" />
					<Button variant="minimal" className="gx-ov-btn" onClick={() => sendTo("graph", [obj])}>
						<IconFor name="graph" size={16} />
						Add to graph
					</Button>
					<Button variant="minimal" className="gx-ov-btn" onClick={() => sendTo("gaia", [obj])}>
						<IconFor name="globe-network" size={16} />
						Add to map
					</Button>
					<Button variant="minimal" className="gx-ov-btn gx-primary" disabled={creating} onClick={create}>
						<IconFor name="add" size={16} />
						New dossier
					</Button>
					<Popover
						placement="bottom-end"
						isOpen={moreOpen}
						enforceFocus={false}
						canEscapeKeyClose={false}
						shouldReturnFocusOnClose={false}
						portalClassName="gx-ds-more-portal"
						onInteraction={(open) => { if (!open) moreActive.current = false; setMoreOpen(open); }}
						onOpening={() => { moreActive.current = true; moreKeyRelease.current = false; const portal = document.querySelector(".gx-ds-more-portal"); portal?.removeAttribute("inert"); portal?.querySelector<HTMLElement>('[role="menu"]')?.focus(); }}
						onClosing={() => document.querySelector(".gx-ds-more-portal")?.setAttribute("inert", "")}
						content={
							<Menu tabIndex={-1} onKeyDownCapture={(event) => {
								moreKeyRelease.current = event.key === "Enter" || event.key === " ";
								const { key } = event;
								if (!["ArrowUp", "ArrowDown", "Home", "End", "Tab"].includes(key)) return;
								const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])'));
								if (items.length === 0) return;
								if (key !== "Tab") {
									event.preventDefault();
									const current = items.indexOf(document.activeElement as HTMLElement);
									const last = items.length - 1;
									const next = key === "Home" ? 0 : key === "End" ? last : key === "ArrowDown" ? (current + 1) % items.length : current <= 0 ? last : current - 1;
									items[next]?.focus();
									return;
								}
								const edge = event.shiftKey ? items[0] : items.at(-1);
								if (document.activeElement !== edge && !(event.shiftKey && document.activeElement === event.currentTarget)) return;
								moreActive.current = false;
								setMoreOpen(false);
								moreTrigger.current?.focus();
							}} onClickCapture={(event) => {
								if (moreActive.current) return;
								event.preventDefault();
								event.stopPropagation();
							}}>
								<MenuItem icon="link" text="Copy link" onClick={() => { moreActive.current = false; setMoreOpen(false); moreTrigger.current?.focus(); void copy(location.href); }} />
								<MenuItem icon="key" text="Copy primary key" onClick={() => { moreActive.current = false; setMoreOpen(false); moreTrigger.current?.focus(); void copy(String(obj.__primaryKey)); }} />
								<MenuItem icon="clipboard" text="Copy properties as JSON" onClick={() => { moreActive.current = false; setMoreOpen(false); moreTrigger.current?.focus(); void copy(JSON.stringify(Object.fromEntries(props), null, 2)); }} />
								<MenuDivider />
								<MenuItem icon="folder-open" text="All dossiers" onClick={() => { moreActive.current = false; setMoreOpen(false); navigate("/workspace/dossier"); }} />
							</Menu>
						}
					>
						<Button ref={moreTrigger} onKeyUpCapture={(event) => { if (moreKeyRelease.current && (event.key === "Enter" || event.key === " ")) { moreKeyRelease.current = false; event.preventDefault(); event.stopPropagation(); } }} variant="minimal" className="gx-ov-icon-btn" aria-label="More actions">
							<IconFor name="more" size={16} />
						</Button>
					</Popover>
				</header>
				<div className="gx-ov-scroll">
					{createError && <p role="alert">{createError}</p>}
					{copyError && <p role="alert">{copyError}</p>}
					{tab === "overview" && (
						<div className="gx-ov-grid">
							<div className="gx-ov-metrics">
								{(sections ?? []).map((s) => {
									const t = typeOf(s.link.objectTypeApiName);
									return (
										<button type="button" key={s.link.apiName} className="bp6-card gx-ov-card gx-ov-metric" aria-label={`${s.objs.length} ${s.link.displayName}`} onClick={(event) => {
											setTab(s.link.apiName);
											const tab = event.currentTarget.closest(".gx-ov")?.querySelector<HTMLElement>(`[role="tab"][data-tab-id="${CSS.escape(s.link.apiName)}"]`);
											(tab ?? sectionsNav.current)?.focus();
										}}>
											<Square icon={visualOf(t?.apiName, t).icon} size={60} />
											<span className="gx-ov-metric-n">{s.objs.length}</span>
											<span className="gx-ov-metric-label">{s.link.displayName}</span>
										</button>
									);
								})}
								{sections === undefined && <output aria-label="Loading linked objects"><Spinner size={20} /></output>}
							</div>
							<Card className="gx-ov-card gx-ov-props">
								<header className="gx-ov-card-head">
									<div>
										<h2 className="gx-ov-card-title">Properties</h2>
										<span className="gx-ov-card-sub">{props.length} values on this object</span>
									</div>
								</header>
								<div className="gx-ov-kv">
									{props.length === 0 && <NonIdealState className="gx-ov-empty" icon="properties" description="No properties on this object." />}
									{props.map(([key, value]) => (
										<div key={key} className="gx-ov-kv-row">
											<Square icon={propIcon(key, type?.properties[key]?.dataType.type ?? "")} size={26} />
											<span className="gx-ov-k">{type?.properties[key]?.displayName ?? humanize(key)}</span>
											<span className="gx-ov-v">{formatValue(value)}</span>
										</div>
									))}
								</div>
							</Card>
							<Card className="gx-ov-card gx-ov-recent">
								<header className="gx-ov-card-head">
									<div>
										<h2 className="gx-ov-card-title" tabIndex={-1}>Timeline</h2>
										<span className="gx-ov-card-sub">Dated linked objects, newest first</span>
									</div>
								</header>
								<div className="gx-ov-list">
									{sections === null && (
										<div role="alert" className="gx-pad">
											<p>Could not load linked objects.</p>
											<Button text="Retry" onClick={(event) => { event.currentTarget.closest(".gx-ov-card")?.querySelector<HTMLElement>("h2")?.focus(); setSections(undefined); }} />
										</div>
									)}
									{sections && timeline.length === 0 && <NonIdealState className="gx-ov-empty" icon="timeline-events" description="No dated linked objects." />}
									{timeline.map(({ o }) => linkRow(o))}
								</div>
							</Card>
							<Card className="gx-ov-card gx-ov-notes">
								<header className="gx-ov-card-head">
									<div>
										<h2 className="gx-ov-card-title" tabIndex={-1}>Dossiers</h2>
										<span className="gx-ov-card-sub">Dossiers linked to this object</span>
									</div>
									<Button variant="minimal" className="gx-ov-icon-btn gx-bordered" aria-label="New dossier" disabled={creating} onClick={create}>
										<IconFor name="add" size={16} />
									</Button>
								</header>
								<div className="gx-ov-list">
									{dossiers === undefined && <output aria-label="Loading linked dossiers"><Spinner size={20} /></output>}
									{dossiers === null && (
										<div role="alert" className="gx-pad">
											<p>Could not load linked dossiers.</p>
											<Button text="Retry" onClick={(event) => { event.currentTarget.closest(".gx-ov-card")?.querySelector<HTMLElement>("h2")?.focus(); setDossiers(undefined); }} />
										</div>
									)}
									{dossiers?.length === 0 && <NonIdealState className="gx-ov-empty" icon="document" description="No dossier links this object yet." />}
									{dossiers?.map((d) => (
										<Button variant="minimal" key={d.id} className="gx-ov-row" onClick={() => navigate(dossierPath(d.id))}>
											<IconFor name="document" size={16} />
											<span className="gx-oe-ellipsis">{String(d.title)}</span>
											<span className="gx-ov-row-meta">{new Date(d.updatedAt).toLocaleDateString()}</span>
										</Button>
									))}
								</div>
							</Card>
						</div>
					)}
					{active && (
						<Card className="gx-ov-card gx-ov-full">
							<header className="gx-ov-card-head">
								<div>
									<h2 className="gx-ov-card-title">{active.link.displayName}</h2>
									<span className="gx-ov-card-sub">
										{active.objs.length} linked {typeOf(active.link.objectTypeApiName)?.pluralDisplayName?.toLowerCase() ?? "objects"}
									</span>
								</div>
							</header>
							<div className="gx-ov-list">
								{active.objs.length === 0 && <NonIdealState className="gx-ov-empty" icon="link" description="Nothing linked here yet." />}
								{active.objs.map(linkRow)}
							</div>
						</Card>
					)}
				</div>
			</div>
		</div>
	);
};

export const Dossier = () => {
	const [url, setUrl] = useState(() => ({ ...readUrl(), generation: 0 }));
	const route = useRef(url);
	const { dossier, generation } = url;
	const [types, setTypes] = useState<ObjectType[]>([]);
	const [loaded, setLoaded] = useState<{ generation: number; doc?: Saved; recoverDraft?: boolean; retrying?: boolean }>();
	const activeLoad = loaded?.generation === generation ? loaded : undefined;
	const open = activeLoad?.doc;
	const retryLoad = useRef<HTMLButtonElement>(null);
	const allDossiers = useRef<HTMLButtonElement>(null);
	const retryFocus = useRef<number>(undefined);
	const recoveredFocus = useRef<number>(undefined);
	const setFile = useContext(FileContext);
	useArtifactTitle(open ? String(open.title ?? "Untitled dossier") : url.object ? "" : "Dossiers");

	useLayoutEffect(() => {
		const sync = () => {
			const next = readUrl();
			const previous = route.current;
			route.current = { ...next, generation: previous.generation + Number(next.dossier !== previous.dossier) };
			setUrl(route.current);
		};
		sync();
		addEventListener("popstate", sync);
		return () => removeEventListener("popstate", sync);
	}, []);
	useEffect(() => { void objectTypes().then(setTypes); }, []);

	useLayoutEffect(() => {
		if (recoveredFocus.current === generation && open) {
			recoveredFocus.current = undefined;
			if (document.activeElement === document.body) document.querySelector<HTMLElement>(".gx-ds-doc")?.focus();
		}
		if (retryFocus.current !== generation || activeLoad?.retrying) return;
		retryFocus.current = undefined;
		if (document.activeElement === allDossiers.current) retryLoad.current?.focus();
	}, [generation, activeLoad, open]);

	useEffect(() => {
		if (!dossier) return;
		let live = true;
		const current = () => live && route.current.generation === generation && readUrl().dossier === dossier;
		const load = async () => {
			try {
				const drain = dossierDrains.get(dossier);
				if (drain) await drain;
				if (!current()) return;
				const response = await fetch(`/gotham/api/v1/dossiers/${encodeURIComponent(dossier)}`, { cache: "no-store" });
				if (!response.ok) {
					if (current()) setLoaded({ generation, recoverDraft: response.status >= 500 || response.status === 408 || response.status === 429 });
					return;
				}
				const doc: Saved = await response.json();
				if (current()) {
					if (doc?.id === dossier && retryFocus.current === generation && document.activeElement === allDossiers.current) recoveredFocus.current = generation;
					setLoaded(doc?.id === dossier ? { generation, doc } : { generation });
				}
			} catch {
				if (current()) setLoaded({ generation, recoverDraft: true });
			}
		};
		void load();
		return () => { live = false; };
	}, [dossier, generation]);

	useEffect(() => {
		const rid = open?.id;
		setFile({
			kind: "dossiers",
			rid,
			onRename: (title) => setLoaded((current) => {
				const active = route.current;
				if (!rid || active.dossier !== rid || current?.generation !== active.generation || current.doc?.id !== rid) return current;
				return { ...current, doc: { ...current.doc, title } };
			}),
		});
		return () => setFile(undefined);
	}, [setFile, generation, open?.id]);

	useCommands({
		new: () => {
			newDossier("Untitled dossier", [], types).catch(() => undefined);
		},
	});

	if (dossier && !open && activeLoad)
		return (
			<NonIdealState
				className="gx-ov-empty"
				icon={activeLoad.retrying ? undefined : "issue"}
				title={activeLoad.retrying ? undefined : "Could not load dossier"}
				action={
					<>
						{activeLoad.retrying ? (
							<output aria-label="Loading dossier"><Spinner size={24} /></output>
						) : (
							<Button
								ref={retryLoad}
								text="Retry"
								onClick={(event) => {
									const next = { ...route.current, generation: route.current.generation + 1 };
									if (document.activeElement === event.currentTarget) {
										allDossiers.current?.focus();
										if (document.activeElement === allDossiers.current) retryFocus.current = next.generation;
									}
									route.current = next;
									setLoaded({ generation: next.generation, recoverDraft: activeLoad.recoverDraft, retrying: true });
									setUrl(next);
								}}
							/>
						)}
						<Button ref={allDossiers} text="All dossiers" onBlur={() => { retryFocus.current = undefined; }} onClick={() => navigate("/workspace/dossier")} />
					</>
				}
			>
				{activeLoad.recoverDraft && <DraftRecovery key={dossier} id={dossier} focusAfterDiscard={() => (retryLoad.current ?? allDossiers.current)?.focus()} />}
			</NonIdealState>
		);
	if (dossier && !open)
		return (
			<output aria-label="Loading dossier">
				<Spinner size={24} className="gx-pad" />
			</output>
		);
	if (open)
		return <Editor key={generation} doc={open} types={types} onChange={(doc) => setLoaded((current) => current?.generation === generation && current.doc ? { generation, doc: { ...current.doc, ...doc } } : current)} />;
	if (url.object) return <ObjectView ref_={url.object} types={types} />;
	return <Home types={types} />;
};
