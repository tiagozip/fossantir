import { demoData, onDemoPurge } from "../lib/demo-data";
import { conjureErrorResponse } from "../lib/conjure";
import { inflateRawSync } from "node:zlib";
import { createHmac } from "node:crypto";
import { signingKey } from "../lib/accounts";
import { slateNodesToInsertDelta, yTextToSlateElement } from "@slate-yjs/core";
import type { ServerWebSocket } from "bun";
import * as Y from "yjs";
import { kvGet, kvSet, pg } from "../db";
import { notepadBlocks, writeDocx, writePdf } from "../lib/notepad-export";
import { markdownToSlate } from "../lib/notepad-markdown";
import { currentUser } from "../lib/current-user";
import { can } from "../lib/authz";
import { assertAccess, authorize, deniedResponse, operationFor, READ, requireWrite } from "../lib/access";
import { addNotification } from "./notifications";
import { byRid, me, now, resources } from "../lib/store";
import { json, type Service } from "../router";
import { submitPreview } from "./resource-renderer";

type Version = {
	version: number;
	versionName: string | null;
	versionType: string;
	isEndorsedVersion: boolean;
	timestamp: string;
	author: string;
	contents: string;
};

type PrintOptions = {
	orientation: string;
	pageSize: { type: string; preset: string };
	pageNumbersConfig: {
		location: string;
		alignment: string;
		format: { type: string };
	} | null;
	[key: string]: unknown;
};

type Notepad = {
	rid: string;
	document: Y.Doc;
	documentSchemaVersion: string;
	contents: string;
	versions: Version[];
	isLocked: boolean;
	settings: { printOptions: PrintOptions };
	links: NotepadLink[];
};

type NotepadLink = {
	notepadRid: string;
	objectId?: string;
	objectRid?: string;
	owningRid?: string;
	metadata?: unknown;
	[key: string]: unknown;
};

type SnapshotContent = {
	dataUriPrefix: string;
	snapshotImage: string;
	isRedacted?: boolean;
};

type Snapshot = {
	rid: string;
	notepadRid?: string;
	sourceRid?: string;
	backingRids?: unknown;
	snapshotContent: SnapshotContent;
	createdAt: string;
	createdBy?: string;
};

type Job = {
	rid: string;
	status: string;
	createdAt: string;
	updatedAt: string;
	result?: unknown;
	error?: unknown;
};

const prefix = "/notepad/api";
const homeRid = "ri.compass.main.folder.home";
const emptyDoc = JSON.stringify([
	{ type: "paragraph", children: [{ text: "" }] },
]);
const notepads = new Map<string, Notepad>();
const namespace = "notepad";
const pending = new Map<string, ReturnType<typeof setTimeout>>();
let writes: Promise<unknown> = Promise.resolve();

const snapshotOf = (np: Notepad) => ({
	document: Buffer.from(Y.encodeStateAsUpdate(np.document)).toString("base64"),
	documentSchemaVersion: np.documentSchemaVersion,
	contents: np.contents,
	versions: np.versions,
	isLocked: np.isLocked,
	settings: np.settings,
	links: np.links,
});

const persist = (rid: string) => {
	if (pending.has(rid)) return;
	pending.set(
		rid,
		setTimeout(() => {
			pending.delete(rid);
			const np = notepads.get(rid);
			if (!np) return;
			writes = writes
				.then(() => kvSet(namespace, rid, snapshotOf(np)))
				.catch((error) =>
					console.error(`[notepad] ${rid} write failed`, error),
				);
		}, 100),
	);
};

export const flushNotepads = async () => {
	await writes;
	for (const [rid, timer] of pending) {
		clearTimeout(timer);
		pending.delete(rid);
		const np = notepads.get(rid);
		if (!np) continue;
		writes = writes.then(() => kvSet(namespace, rid, snapshotOf(np)));
	}
	await writes;
};

const restoreTemplates = async () => {
	const rows =
		await pg`select key, value from kv where namespace = ${templateNamespace}`;
	for (const row of rows) templates.set(row.key, row.value as Template);
};

const restore = async () => {
	const rows =
		await pg`select key, value from kv where namespace = ${namespace}`;
	for (const row of rows) {
		const saved = row.value as ReturnType<typeof snapshotOf>;
		const document = new Y.Doc();
		Y.applyUpdate(document, Buffer.from(saved.document, "base64"));
		notepads.set(row.key, {
			rid: row.key,
			document,
			documentSchemaVersion: saved.documentSchemaVersion,
			contents: saved.contents,
			versions: saved.versions ?? [],
			isLocked: saved.isLocked ?? false,
			settings: { ...defaultSettings(), ...saved.settings },
			links: saved.links ?? [],
		});
	}
};

type PublishedVersion = {
	templatePublishVersion: number;
	versionName: string;
	notepadContentVersion: number;
	timestamp: string;
	author: string;
	contents: string;
	settings: unknown;
	templateParameters: unknown[];
};

type Template = {
	rid: string;
	notepadRid: string;
	version: number;
	templateParameters: unknown[];
	published: PublishedVersion[];
};

const templates = new Map<string, Template>();
const temporary = new Map<string, { contents: string; settings: unknown }>();
const snapshots = new Map<string, Snapshot>();
const snapshotNamespace = "notepad-snapshot";

const storeSnapshot = (snapshot: Snapshot) => {
	snapshots.set(snapshot.rid, snapshot);
	writes = writes
		.then(() => kvSet(snapshotNamespace, snapshot.rid, snapshot))
		.catch((error) =>
			console.error(`[notepad] ${snapshot.rid} write failed`, error),
		);
};

const snapshotContentOf = (value: unknown): SnapshotContent | undefined => {
	if (!value || typeof value !== "object") return undefined;
	const entry = value as Record<string, unknown>;
	const content = (entry.snapshotContent ?? entry) as Record<string, unknown>;
	if (typeof content.snapshotImage !== "string") return undefined;
	return {
		dataUriPrefix:
			typeof content.dataUriPrefix === "string"
				? content.dataUriPrefix
				: "data:image/png;base64",
		snapshotImage: content.snapshotImage,
		isRedacted: content.isRedacted === true,
	};
};

const createSnapshots = (
	entries: Record<string, unknown>,
	defaults: { notepadRid?: string },
) => {
	const created: Record<string, string> = {};
	for (const [id, value] of Object.entries(entries)) {
		const snapshotContent = snapshotContentOf(value);
		if (!snapshotContent) continue;
		const entry = value as Record<string, unknown>;
		const rid = `ri.notepad.main.snapshot.${crypto.randomUUID()}`;
		storeSnapshot({
			rid,
			notepadRid:
				typeof entry.notepadRid === "string"
					? entry.notepadRid
					: defaults.notepadRid,
			sourceRid:
				typeof entry.sourceRid === "string" ? entry.sourceRid : undefined,
			backingRids: entry.backingRids,
			snapshotContent,
			createdAt: now(),
			createdBy: currentUser().id,
		});
		created[id] = rid;
	}
	return created;
};

const adoptSnapshots = async (contents: string, notepadRid: string) => {
	let adopted = contents;
	for (const rid of new Set(contents.match(/ri\.notepad\.main\.snapshot\.[0-9a-f-]{36}/g))) {
		const source = snapshots.get(rid);
		if (!source?.notepadRid || !(await authorize(governingRid(source.notepadRid), READ)).allowed) continue;
		const copyRid = `ri.notepad.main.snapshot.${crypto.randomUUID()}`;
		storeSnapshot({ ...source, rid: copyRid, notepadRid, createdAt: now(), createdBy: currentUser().id });
		adopted = adopted.replaceAll(rid, copyRid);
	}
	return adopted;
};

const restoreSnapshots = async () => {
	const rows =
		await pg`select key, value from kv where namespace = ${snapshotNamespace}`;
	for (const row of rows) snapshots.set(row.key, row.value as Snapshot);
};
const namespaceConfigNamespace = "notepad-namespace-config";
const jobs = new Map<string, Job>();
const templateNamespace = "notepad-template";

const persistTemplate = (rid: string) => {
	const template = templates.get(rid);
	if (!template) return;
	writes = writes
		.then(() => kvSet(templateNamespace, rid, template))
		.catch((error) => console.error(`[notepad] ${rid} write failed`, error));
};

const defaultSettings = () => ({
	printOptions: {
		orientation: "PORTRAIT",
		pageSize: { type: "preset", preset: "LETTER" },
		pageNumbersConfig: null,
		headerContent: "",
		footerContent: "",
		isHeaderActive: false,
		isFooterActive: false,
		showHeaderDivider: true,
		showFooterDivider: true,
	},
});

const wordText = (bytes: Buffer): string | undefined => {
	let end = bytes.length - 22;
	while (end >= 0 && bytes.readUInt32LE(end) !== 0x06054b50) end--;
	if (end < 0) return undefined;
	let at = bytes.readUInt32LE(end + 16);
	const count = bytes.readUInt16LE(end + 10);
	for (let i = 0; i < count && at + 46 <= bytes.length; i++) {
		if (bytes.readUInt32LE(at) !== 0x02014b50) return undefined;
		const compression = bytes.readUInt16LE(at + 10);
		const size = bytes.readUInt32LE(at + 20);
		const nameLength = bytes.readUInt16LE(at + 28);
		const local = bytes.readUInt32LE(at + 42);
		const name = bytes.toString("utf8", at + 46, at + 46 + nameLength);
		at += 46 + nameLength + bytes.readUInt16LE(at + 30) + bytes.readUInt16LE(at + 32);
		if (name !== "word/document.xml") continue;
		if (compression !== 0 && compression !== 8) return undefined;
		const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
		const raw = bytes.subarray(start, start + size);
		const xml = (compression === 8 ? inflateRawSync(raw, { maxOutputLength: 10_000_000 }) : raw).toString("utf8");
		return [...xml.matchAll(/<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g)].map((match) => [...match[1].matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g)].map((run) => run[1].replace(/&(?:amp|lt|gt|quot|apos);/g, (value) => ({ "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": "\"", "&apos;": "'" })[value] ?? value)).join("")).join("\n");
	}
	return undefined;
};

const paragraphs = (text?: string) =>
	JSON.stringify(
		(text ?? "")
			.split("\n")
			.map((line) => ({ type: "paragraph", children: [{ text: line }] })),
	);

const textOf = (contents: string): string => {
	type Node = { text?: string; children?: Node[] };
	const walk = (nodes: Node[]): string[] =>
		nodes.map((n) =>
			typeof n.text === "string" ? n.text : walk(n.children ?? []).join(""),
		);
	try {
		return walk(JSON.parse(contents)).join("\n");
	} catch {
		return "";
	}
};

const textOfNodes = (nodes: unknown): string => {
	type Node = { text?: string; children?: Node[] };
	const walk = (node: Node): string =>
		typeof node.text === "string"
			? node.text
			: (node.children ?? []).map(walk).join("");
	return Array.isArray(nodes) ? nodes.map(walk).join("\n") : "";
};

const extractRid = (value: unknown, names: string[]): string | undefined => {
	if (!value || typeof value !== "object") return undefined;
	const object = value as Record<string, unknown>;
	for (const name of names) {
		const found = object[name];
		if (typeof found === "string") return found;
	}
	for (const child of Object.values(object)) {
		const found = extractRid(child, names);
		if (found) return found;
	}
	return undefined;
};

const create = (
	name: string,
	parent: string | undefined,
	contents: string,
	rid = `ri.notepad.main.notepad.${crypto.randomUUID()}`,
	hidden = false,
) => {
	const stamp = now();
	const document = new Y.Doc();
	document
		.get("content", Y.XmlText)
		.applyDelta(slateNodesToInsertDelta(JSON.parse(contents)));
	notepads.set(rid, {
		rid,
		document,
		documentSchemaVersion: "SLATE_YJS_CORE_1_0_2",
		contents,
		versions: [],
		isLocked: false,
		settings: defaultSettings(),
		links: [],
	});
	persist(rid);
	if (hidden || byRid(rid)) return rid;
	resources.push({
		rid,
		name,
		type: "notepad",
		parent: parent && byRid(parent) ? parent : homeRid,
		createdBy: me.id,
		createdAt: stamp,
		updatedAt: stamp,
	});
	return rid;
};

export const createNotepad = (
	name: string,
	parent: string | undefined,
	contents: string,
) => create(name, parent, contents);

await restore();
await restoreTemplates();
await restoreSnapshots();
if (demoData() && !notepads.has("ri.notepad.main.notepad.welcome"))
	create(
		"Welcome",
		undefined,
		paragraphs("Welcome to fossantir notepad."),
		"ri.notepad.main.notepad.welcome",
	);

const touch = (rid: string) => {
	const res = byRid(rid);
	if (res) res.updatedAt = now();
	persist(rid);
};

const notFound = (rid: string) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "Default:NotFound",
			errorInstanceId: crypto.randomUUID(),
			parameters: { notepadRid: rid },
		},
		{ status: 404 },
	);

const metadataOf = (np: Notepad) => {
	const res = byRid(np.rid);
	return {
		rid: np.rid,
		name: res?.name ?? "Untitled",
		isLocked: np.isLocked,
		collaborationType: "YJS",
		createdBy: res?.createdBy ?? me.id,
		createdAt: res?.createdAt ?? now(),
		updatedAt: res?.updatedAt ?? now(),
		parentRid: res?.parent ?? homeRid,
	};
};

export const setNotepadLocked = (rid: string, locked: boolean) => {
	const np = notepads.get(rid);
	if (!np) return null;
	np.isLocked = locked;
	touch(rid);
	for (const socket of sockets.get(rid) ?? [])
		socket.send(
			JSON.stringify({
				type: "lockNotepadMessage",
				lockNotepadMessage: { isLocked: locked },
			}),
		);
	return notepadGraphql(rid);
};

export const notepadGraphql = (rid: string) => {
	const np = notepads.get(rid);
	if (!np) return null;
	const options = np.settings.printOptions;
	return {
		__typename: "Notepad",
		_id: rid,
		rid,
		metadata: {
			rid,
			name: byRid(rid)?.name ?? "Untitled",
			__typename: "ResourceMetadata",
			_id: Buffer.from(`fossantir:ResourceMetadata:${rid}`).toString("base64"),
			objectSetMonitors: [],
		},
		permissions: {
			__typename: "NotepadPermissions",
			_id: `${rid}:permissions`,
			canEdit: true,
			canExport: true,
			canView: true,
			canManage: true,
		},
		printOptions: {
			__typename: "NotepadPrintOptions",
			...options,
			pageSize: options.pageSize.preset,
			pageNumbersConfig: options.pageNumbersConfig
				? {
						...options.pageNumbersConfig,
						format: options.pageNumbersConfig.format.type.toUpperCase(),
					}
				: null,
		},
		versions: {
			values: np.versions.toReversed().map((v) => ({
				_id: `${rid}:${v.version}`,
				version: v.version,
				name: v.versionName,
				type: v.versionType,
				isEndorsed: v.isEndorsedVersion,
				created: { time: v.timestamp, user: { id: v.author, _id: v.author } },
			})),
			nextPageToken: null,
		},
		isLocked: np.isLocked,
		contents: np.contents,
	};
};

const toVersionInfo = (version: Version) => ({
	version: version.version,
	versionName: version.versionName,
	versionType: version.versionType,
	isEndorsedVersion: version.isEndorsedVersion,
	timestamp: version.timestamp,
	author: version.author,
});

const versionPage = (versions: Version[], token?: unknown, size?: unknown) => {
	const offset = typeof token === "string" && /^\d+$/.test(token) ? Number(token) : 0;
	const limit = Math.max(
		1,
		Math.min(typeof size === "number" ? size : Number(size) || 100, 500),
	);
	const values = versions
		.toReversed()
		.slice(offset, offset + limit)
		.map(toVersionInfo);
	const next = offset + limit < versions.length ? String(offset + limit) : null;
	return { values, nextPageToken: next, versions: values };
};

const replaceContents = (np: Notepad, contents: string) => {
	const nodes = JSON.parse(contents);
	const before = Y.encodeStateVector(np.document);
	const content = np.document.get("content", Y.XmlText);
	np.document.transact(() => {
		content.delete(0, content.length);
		content.applyDelta(slateNodesToInsertDelta(nodes));
	});
	np.contents = contents;
	touch(np.rid);
	const update = Buffer.from(
		Y.encodeStateAsUpdate(np.document, before),
	).toString("base64");
	for (const socket of sockets.get(np.rid) ?? [])
		socket.send(
			JSON.stringify({
				type: "documentUpdates",
				documentUpdates: {
					updateId: crypto.randomUUID(),
					updates: [update],
					documentSchemaVersion: np.documentSchemaVersion,
				},
			}),
		);
};

const autosave = (np: Notepad, versionType: string, contents = np.contents) =>
	np.versions.push({
		version: (np.versions.at(-1)?.version ?? 0) + 1,
		versionName: null,
		versionType,
		isEndorsedVersion: false,
		timestamp: now(),
		author: me.id,
		contents,
	});

const templateRidOf = () =>
	`ri.notepad.main.notepad-template.${crypto.randomUUID()}`;

const createTemplate = (
	name: string,
	parent: string | undefined,
	contents: string,
	settings?: { printOptions?: Partial<PrintOptions> },
	templateParameters: unknown[] = [],
) => {
	const rid = templateRidOf();
	const notepadRid = create(
		name,
		parent,
		contents,
		`ri.notepad.main.notepad.${crypto.randomUUID()}`,
		true,
	);
	const backing = notepads.get(notepadRid);
	if (backing && settings?.printOptions)
		backing.settings = {
			printOptions: {
				...backing.settings.printOptions,
				...settings.printOptions,
			},
		};
	const stamp = now();
	resources.push({
		rid,
		name,
		type: "notepad-template",
		parent: parent && byRid(parent) ? parent : homeRid,
		createdBy: me.id,
		createdAt: stamp,
		updatedAt: stamp,
	});
	templates.set(rid, {
		rid,
		notepadRid,
		version: 1,
		templateParameters,
		published: [],
	});
	persistTemplate(rid);
	return rid;
};

const missingTemplateVersion = (template: Template) =>
	json(
		{ errorCode: "INVALID_ARGUMENT", errorName: "Notepad:UnableToGenerateNotepadFromTemplate", parameters: { notepadTemplateRid: template.rid } },
		{ status: 400 },
	);

const exportSource = (rid: string) =>
	notepads.get(templates.get(rid)?.notepadRid ?? rid) ?? temporary.get(rid);

const publishedView = (version: PublishedVersion) => ({
	templatePublishVersion: version.templatePublishVersion,
	versionName: version.versionName,
	notepadContentVersion: version.notepadContentVersion,
	timestamp: version.timestamp,
	author: version.author,
	settings: version.settings,
	templateParameters: version.templateParameters,
});

const governingRid = (rid: string) =>
	(byRid(rid) ? undefined : [...templates.values()].find((template) => template.notepadRid === rid)?.rid) ?? rid;

export const hasNotepadTemplate = (rid: string) => templates.has(rid);

export const notepadTemplateGraphql = (rid: string) => {
	const template = templates.get(rid);
	if (!template) return null;
	return {
		__typename: "NotepadTemplate",
		rid,
		notepad: notepadGraphql(template.notepadRid),
		publishedVersions: template.published.map((version) => ({
			__typename: "PublishedNotepadTemplateVersion",
			version: version.templatePublishVersion,
			_id: `${rid}:${version.templatePublishVersion}`,
		})),
	};
};

const contentsOfTemplate = (template: Template, spec?: unknown) => {
	const version = versionOf(spec);
	const isDraft = (spec as { type?: string } | null | undefined)?.type === "latestContents";
	const published =
		version === undefined
			? isDraft ? undefined : template.published.at(-1)
			: template.published.find((v) => v.templatePublishVersion === version);
	if (published)
		return { contents: published.contents, settings: published.settings };
	if (version !== undefined) return undefined;
	const backing = notepads.get(template.notepadRid);
	return {
		contents: backing?.contents ?? emptyDoc,
		settings: backing?.settings,
	};
};

const parameterValue = (parameter: unknown) => {
	if (!parameter || typeof parameter !== "object") return parameter;
	const { type } = parameter as { type?: string };
	const typed = type ? (parameter as Record<string, unknown>)[type] : parameter;
	if (!typed || typeof typed !== "object") return typed;
	const { value, timestamp } = typed as { value?: unknown; timestamp?: unknown };
	if (value !== undefined) return value;
	return typeof timestamp === "number" ? new Date(timestamp).toISOString() : undefined;
};

const substituteParameters = (contents: string, parameters: Record<string, unknown>) => JSON.stringify(JSON.parse(contents), (_key, value) => typeof value === "string" ? value.replace(/\{\{([^{}]+)\}\}/g, (match, name) => String(parameterValue(parameters[name]) ?? match)) : value);

const versionOf = (spec: unknown) => {
	if (typeof spec === "number") return spec;
	const typed = spec as { type?: string; specifiedVersion?: number } | null;
	return typed?.type === "specifiedVersion"
		? typed.specifiedVersion
		: undefined;
};

type SlateNode = { type?: string; text?: string; id?: string; children?: SlateNode[]; [key: string]: unknown };

const textBlockTypes: Record<string, string> = {
	paragraph: "PARAGRAPH",
	"heading-one": "HEADING_ONE",
	"heading-two": "HEADING_TWO",
	"heading-three": "HEADING_THREE",
	"block-quote": "BLOCKQUOTE",
	"code-block": "CODE_BLOCK",
	"muted-text": "MUTED_TEXT",
};
const slateTypes = Object.fromEntries(Object.entries(textBlockTypes).map(([slate, block]) => [block, slate]));

const blockIds = (nodes: SlateNode[]) => {
	const taken = new Set(nodes.flatMap((node) => node.id ?? node.elementId ?? []));
	return nodes.map((node) => {
		const own = node.id ?? node.elementId;
		if (typeof own === "string") return own;
		const base = `block-${Bun.hash(JSON.stringify(node)).toString(36)}`;
		let id = base;
		for (let copy = 1; taken.has(id); copy++) id = `${base}-${copy}`;
		taken.add(id);
		return id;
	});
};

const sectionPrefix = "rich-text-editor.section.v1.";
const sectionPlugins = {
	image: "stored-image-custom-section-plugin",
	horizontalRule: "horizontal-thematic-break-custom-section-plugin",
	pageBreak: "horizontal-rule-plugin",
};
const borderStyle = { color: "#D3D8DE", style: "solid", width: "1px" };
const cellConfig = {
	rowSpan: 1,
	colSpan: 1,
	background: "white",
	borderTop: borderStyle,
	borderBottom: borderStyle,
	borderLeft: borderStyle,
	borderRight: borderStyle,
};

const nodeId = (node: SlateNode) => String(node.id ?? node.elementId ?? `block-${Bun.hash(JSON.stringify(node)).toString(36)}`);

const placeholderOf = (node: SlateNode, id = nodeId(node)) => ({
	type: "placeholder",
	placeholder: { id, reason: `${String(node.sectionTypeId ?? node.type ?? "unknown").split(".").pop()} cannot be loaded with this API` },
});

const widgetOf = (node: SlateNode, id = nodeId(node)) => {
	const plugin = String(node.sectionTypeId ?? "").split(".").pop();
	const { name, snapshotRid, sizeConfig } = ((node.sectionConfig as { config?: Record<string, any> } | undefined)?.config ?? {}) as Record<string, any>;
	if (plugin === sectionPlugins.image && typeof snapshotRid === "string") {
		const size = { width: Number.parseFloat(sizeConfig?.width), height: Number.parseFloat(sizeConfig?.height) };
		return {
			type: "blockWidget",
			blockWidget: {
				id,
				type: "IMAGE",
				size: Number.isNaN(size.width) || Number.isNaN(size.height) ? null : size,
				config: { type: "image", image: { name: String(name ?? ""), snapshotRid } },
			},
		};
	}
	if (plugin === sectionPlugins.horizontalRule)
		return { type: "blockWidget", blockWidget: { id, type: "HORIZONTAL_RULE", config: { type: "horizontalRule", horizontalRule: {} } } };
	if (plugin === sectionPlugins.pageBreak)
		return { type: "blockWidget", blockWidget: { id, type: "PAGE_BREAK", config: { type: "pageBreak", pageBreak: {} } } };
	return placeholderOf(node, id);
};

const slateToInlines = (nodes: SlateNode[] = [], textType: "text" | "textInline" = "text"): Record<string, unknown>[] =>
	(nodes.length ? nodes : [{ text: "" }]).map((node) => {
		if (typeof node.text === "string") {
			const { text, ...formatting } = node;
			return { type: textType, [textType]: { text, formatting } };
		}
		if (node.type === "hyperlink")
			return {
				type: "inlineWidget",
				inlineWidget: {
					id: nodeId(node),
					type: "HYPERLINK",
					config: { type: "hyperlink", hyperlink: { url: String(node.url ?? ""), text: slateToInlines(node.children).map((inline) => inline.text) } },
				},
			};
		return textType === "textInline" ? widgetOf(node) : placeholderOf(node);
	});

const tableToDocument = (node: SlateNode, id: string) => {
	const rows = node.children ?? [];
	const config = (node.config ?? {}) as Record<string, any>;
	const spans = (cell: SlateNode) => {
		const { rowSpan, colSpan } = (cell.config ?? {}) as { rowSpan?: number; colSpan?: number };
		return (rowSpan ?? 1) > 1 || (colSpan ?? 1) > 1;
	};
	if (rows.some((row) => row.type !== "table-row" || (row.children ?? []).some((cell) => cell.type !== "table-cell" || spans(cell)))) return placeholderOf(node, id);
	return {
		type: "table",
		table: {
			id,
			columnWidths: config.columnWidths ?? (rows[0]?.children ?? []).map(() => 1),
			density: config.density === "DENSE" ? "DENSE" : null,
			printConfig: config.printConfig
				? {
						avoidPageBreakInTable: config.printConfig.avoidPageBreakInTable ?? null,
						allowPageBreaksInsideRows: config.printConfig.disableAvoidPageBreakInRows ?? null,
					}
				: null,
			rows: rows.map((row) => ({
				id: nodeId(row),
				rowGeneratorConfig: null,
				cells: (row.children ?? []).map((cell) => ({
					id: nodeId(cell),
					backgroundColor: (cell.config as { background?: string } | undefined)?.background ?? null,
					children: slateToBlocks(cell.children ?? []),
				})),
			})),
		},
	};
};

const slateToBlocks = (nodes: SlateNode[]): Record<string, unknown>[] => {
	const ids = blockIds(nodes);
	return nodes.map((node, index) => {
		const id = ids[index];
		const type = textBlockTypes[node.type ?? ""];
		if (type)
			return {
				type: "textBlock",
				textBlock: {
					type,
					inlines: slateToInlines(node.children),
					id,
					alignment: typeof node.alignment === "string" ? node.alignment.toUpperCase() : null,
				},
			};
		if (node.type === "flat-list")
			return {
				type: "list",
				list: {
					type: String(node.listType ?? "BULLETED"),
					items: (node.children ?? []).map((child) => ({
						nestLevel: Number(child.nestLevel ?? 0),
						content: slateToInlines(child.children, "textInline"),
						id: child.id ?? null,
						checked: typeof child.checked === "boolean" ? child.checked : null,
					})),
					id,
				},
			};
		if (node.type === "table") return tableToDocument(node, id);
		if (node.type === "column-layout")
			return {
				type: "columns",
				columns: {
					id,
					columnWidths: (node.config as { columnWidths?: number[] } | undefined)?.columnWidths ?? (node.children ?? []).map(() => 1),
					columns: (node.children ?? []).map((column) => ({ id: nodeId(column), children: slateToBlocks(column.children ?? []) })),
				},
			};
		return widgetOf(node, id);
	});
};

const slateToDocument = (contents: string) => {
	const nodes = JSON.parse(contents) as SlateNode[];
	if (!Array.isArray(nodes)) throw new Error("unsupported");
	return { children: slateToBlocks(nodes) };
};

const templateDocument = (contents: string, parameters: unknown[]) => ({ parameters, ...slateToDocument(contents) });

const blockIdOf = (block: Record<string, any> | undefined): string | undefined => block?.[block.type]?.id ?? block?.id ?? undefined;

const applyDocumentEdits = (contents: string, edits: unknown) => {
	const nodes = JSON.parse(contents) as SlateNode[];
	if (!Array.isArray(nodes) || !Array.isArray(edits)) throw new Error("invalid edits");
	const ids = blockIds(nodes);
	const known = identified(nodes);
	const indexOf = (id: unknown) => {
		const index = ids.findIndex((entry) => entry === id);
		if (index < 0) throw new Error("missing block");
		return index;
	};
	for (const edit of edits) {
		if (edit.type === "removeBlock") {
			const index = indexOf(edit.removeBlock?.elementId);
			nodes.splice(index, 1);
			ids.splice(index, 1);
		} else if (edit.type === "updateBlock") {
			const block = edit.updateBlock?.updatedBlock;
			const id = blockIdOf(block);
			nodes[indexOf(id)] = { ...JSON.parse(documentToSlate({ children: [block] }, known) ?? "[]")[0], id };
		} else if (edit.type === "insertBlocks") {
			const { newContent, location } = edit.insertBlocks ?? {};
			if (!Array.isArray(newContent)) throw new Error("invalid blocks");
			const index = location?.type === "start" ? 0 : indexOf(location?.afterId) + 1;
			const inserted = (JSON.parse(documentToSlate({ children: newContent }, known) ?? "[]") as SlateNode[]).map((node) => ({ ...node, id: node.id ?? crypto.randomUUID() }));
			nodes.splice(index, 0, ...inserted);
			ids.splice(index, 0, ...inserted.map((node) => node.id));
		} else throw new Error("unsupported edit");
	}
	return JSON.stringify(nodes.length ? nodes : JSON.parse(emptyDoc));
};

const identified = (nodes: SlateNode[], known = new Map<string, SlateNode>()) => {
	const ids = blockIds(nodes);
	for (const [index, node] of nodes.entries()) {
		if (typeof node.text === "string") continue;
		known.set(ids[index], node);
		known.set(nodeId(node), node);
		identified(node.children ?? [], known);
	}
	return known;
};

const placeholderToSlate = (placeholder: { id?: string } | undefined, known: Map<string, SlateNode>) => {
	const node = known.get(String(placeholder?.id));
	if (!node) throw new Error("unknown placeholder");
	return node;
};

const widgetToSlate = (widget: Record<string, any> | undefined) => {
	const type = widget?.config?.type as keyof typeof sectionPlugins;
	const plugin = sectionPlugins[type];
	const image = widget?.config?.image;
	if (!plugin || (type === "image" && typeof image?.snapshotRid !== "string")) throw new Error("unsupported widget");
	const size = widget?.size;
	return {
		...(widget?.id ? { id: widget.id } : {}),
		type: "custom-section",
		sectionTypeId: `${sectionPrefix}${plugin}`,
		sectionConfig: {
			version: 0,
			config:
				type === "image"
					? {
							name: String(image.name ?? ""),
							snapshotRid: image.snapshotRid,
							...(size ? { sizeConfig: { width: String(size.width), height: String(size.height) } } : {}),
						}
					: {},
		},
		children: [{ text: "" }],
	};
};

const inlinesToSlate = (inlines: unknown, known: Map<string, SlateNode>): SlateNode[] =>
	Array.isArray(inlines) && inlines.length
		? inlines.map((inline) => {
				if (inline.type === "placeholder") return placeholderToSlate(inline.placeholder, known);
				if (inline.type === "blockWidget") return widgetToSlate(inline.blockWidget);
				if (inline.type === "inlineWidget") {
					const { id, config } = inline.inlineWidget ?? {};
					if (config?.type !== "hyperlink") throw new Error("unsupported inline widget");
					return {
						...(id ? { id } : {}),
						type: "hyperlink",
						url: String(config.hyperlink?.url ?? ""),
						children: inlinesToSlate((config.hyperlink?.text ?? []).map((text: unknown) => ({ type: "text", text })), known),
					};
				}
				const text = inline.textInline ?? inline.text;
				return { ...(text?.formatting ?? {}), text: String(text?.text ?? text ?? "") };
			})
		: [{ text: "" }];

const blockToSlate = (block: Record<string, any>, known: Map<string, SlateNode>): SlateNode => {
	const id = blockIdOf(block);
	const identity = id ? { id } : {};
	const identityOf = (part: { id?: string } | undefined) => (part?.id ? { id: part.id } : {});
	if (block.type === "slateBlock" && block.slateBlock) return block.slateBlock;
	if (block.type === "placeholder") return placeholderToSlate(block.placeholder, known);
	if (block.type === "blockWidget") return widgetToSlate(block.blockWidget);
	if (block.type === "textBlock") {
		const { type, inlines, alignment } = block.textBlock ?? {};
		return {
			...identity,
			type: slateTypes[type] ?? "paragraph",
			...(typeof alignment === "string" && alignment !== "LEFT" ? { alignment: alignment.toLowerCase() } : {}),
			children: inlinesToSlate(inlines, known),
		};
	}
	if (block.type === "list" || block.type === "listBlock") {
		const list = block[block.type] ?? {};
		return {
			...identity,
			type: "flat-list",
			listType: list.type ?? "BULLETED",
			children: (list.items ?? []).map((item: any) => ({
				...identityOf(item),
				type: "flat-list-item",
				nestLevel: Number(item.nestLevel ?? 0),
				...(typeof item.checked === "boolean" ? { checked: item.checked } : {}),
				children: inlinesToSlate(item.content ?? item.inlines, known),
			})),
		};
	}
	if (block.type === "table") {
		const { columnWidths, density, printConfig, rows = [] } = block.table ?? {};
		if (rows.some((row: any) => row.rowGeneratorConfig)) throw new Error("unsupported row generator");
		return {
			...identity,
			type: "table",
			config: {
				...(Array.isArray(columnWidths) ? { columnWidths } : {}),
				...(density === "DENSE" ? { density } : {}),
				...(printConfig
					? {
							printConfig: {
								avoidPageBreakInTable: printConfig.avoidPageBreakInTable ?? undefined,
								disableAvoidPageBreakInRows: printConfig.allowPageBreaksInsideRows ?? undefined,
							},
						}
					: {}),
			},
			children: rows.map((row: any) => ({
				...identityOf(row),
				type: "table-row",
				config: {},
				children: (row.cells ?? []).map((cell: any) => ({
					...identityOf(cell),
					type: "table-cell",
					config: { ...cellConfig, background: cell.backgroundColor ?? cellConfig.background },
					children: blocksToSlate(cell.children ?? [], known),
				})),
			})),
		};
	}
	if (block.type === "columns") {
		const { columnWidths, columns = [] } = block.columns ?? {};
		return {
			...identity,
			type: "column-layout",
			config: { columnWidths: columnWidths ?? columns.map(() => 1) },
			children: columns.map((column: any) => ({ ...identityOf(column), type: "grid-cell", config: {}, children: blocksToSlate(column.children ?? [], known) })),
		};
	}
	throw new Error("unsupported block");
};

const blocksToSlate = (blocks: Record<string, any>[], known: Map<string, SlateNode>) =>
	blocks.length ? blocks.map((block) => blockToSlate(block, known)) : (JSON.parse(emptyDoc) as SlateNode[]);

const documentToSlate = (document: unknown, known = new Map<string, SlateNode>()) => {
	const blocks = (document as { children?: Record<string, any>[] } | undefined)?.children;
	return Array.isArray(blocks) ? JSON.stringify(blocks.map((block) => blockToSlate(block, known))) : null;
};

const templateContentsOf = (input: { template?: unknown; contents?: unknown }) => {
	if (typeof input.contents === "string") return input.contents;
	if (typeof input.template === "string") return input.template;
	return documentToSlate(input.template) ?? emptyDoc;
};

const requireParent = async (...parents: unknown[]) => {
	const parent = parents.find((rid) => typeof rid === "string" && byRid(rid));
	if (parent) await requireWrite(parent as string);
};

const generatorDefaults = {
	sectionGeneratorConfig: { maxInTopLevelGenerator: 30, maxInNestedGenerator: 100 },
	rowGeneratorConfig: { maxInTopLevelGenerator: 100, maxInNestedGenerator: 100 },
};
type GeneratorConfig = { maxInTopLevelGenerator?: number | null; maxInNestedGenerator?: number | null };
type NamespaceConfig = { sectionGeneratorConfig?: GeneratorConfig | null; rowGeneratorConfig?: GeneratorConfig | null };
const generatorLimitsOf = (config: NamespaceConfig) =>
	[config.sectionGeneratorConfig, config.rowGeneratorConfig].flatMap((entry) => [entry?.maxInTopLevelGenerator, entry?.maxInNestedGenerator]).filter((limit) => limit != null);

const handleTemplates = async (
	parts: string[],
	method: string,
	body: () => Promise<any>,
): Promise<Response | undefined> => {
	const [a, b, c, d] = parts;
	if (a === "temp-notepad" && b && method === "GET") {
		const temp = temporary.get(b);
		return temp ? json(temp) : notFound(b);
	}

	if (a === "notepad" && b === "publishedTemplates" && c && method === "GET") {
		const template = templates.get(c);
		return template ? json(template.published.map(publishedView)) : notFound(c);
	}

	if (a === "notepad" && b === "publishTemplate" && c && method === "PUT") {
		const template = templates.get(c);
		if (!template) return notFound(c);
		const req = (await body()) ?? {};
		const backing = notepads.get(template.notepadRid);
		const contentVersion = versionOf(req.notepadContentVersion);
		const saved = backing?.versions.find((v) => v.version === contentVersion);
		template.published.push({
			templatePublishVersion:
				req.templatePublishVersion ??
				(template.published.at(-1)?.templatePublishVersion ?? 0) + 1,
			versionName: req.versionName ?? "",
			notepadContentVersion: contentVersion ?? 0,
			timestamp: now(),
			author: me.id,
			contents: saved?.contents ?? backing?.contents ?? emptyDoc,
			settings: req.settings ?? backing?.settings,
			templateParameters: req.templateParameters ?? template.templateParameters,
		});
		persistTemplate(c);
		return json({});
	}

	if (a === "notepad" && method === "PUT" && b === "createNotepadTemplate") {
		const req = (await body()) ?? {};
		return json({
			createdNotepadTemplateRid: createTemplate(
				req.notepadTemplateName ?? "Untitled template",
				req.parentRid,
				req.contents ?? emptyDoc,
				req.settings,
			),
		});
	}

	if (
		a === "notepad" &&
		method === "PUT" &&
		(b === "createAutosavedNotepadTemplate" ||
			b === "createAutosavedNotepadTemplateV2")
	) {
		const req = (await body()) ?? {};
		return json({
			createdNotepadTemplateRid: createTemplate(
				req.notepadTemplateName ?? req.notepadName ?? "Untitled template",
				req.parentRid,
				req.contents ?? emptyDoc,
				req.settings,
			),
		});
	}

	if (
		a === "notepad" &&
		b === "template" &&
		c === "create" &&
		method === "POST"
	) {
		const req = (await body()) ?? {};
		const parameters = Array.isArray(req.template?.parameters) ? req.template.parameters : [];
		let contents: string;
		try {
			contents = templateContentsOf(req);
		} catch { return conjureErrorResponse("INVALID_ARGUMENT"); }
		const rid = createTemplate(
			req.notepadTemplateName ?? req.notepadName ?? "Untitled template",
			req.parentRid,
			contents,
			req.settings,
			parameters,
		);
		return json({ createdNotepadTemplateRid: rid });
	}

	if (a === "notepad" && b === "template" && c === "updateTemplateParameters") {
		if (method !== "PUT") return undefined;
		const req = (await body()) ?? {};
		const template = templates.get(req.notepadTemplateRid);
		if (!template) return notFound(req.notepadTemplateRid ?? "");
		template.templateParameters = req.templateParameters ?? [];
		template.version += 1;
		persistTemplate(template.rid);
		return json({ newVersion: template.version });
	}

	if (
		a === "notepad" &&
		b === "template" &&
		c === "generateNotepadFromTemplate"
	) {
		if (method !== "PUT") return undefined;
		const req = (await body()) ?? {};
		const template = templates.get(req.notepadTemplateRid);
		if (!template) return notFound(req.notepadTemplateRid ?? "");
		const source = contentsOfTemplate(template, req.templatePublishVersion);
		if (!source) return missingTemplateVersion(template);
		const contents = substituteParameters(source.contents, req.parameters ?? {});
		await requireParent(req.parentRid);
		const rid = `ri.notepad.main.notepad.${crypto.randomUUID()}`;
		return json(
			create(
				req.generatedNotepadName ?? byRid(template.rid)?.name ?? "Untitled",
				req.parentRid,
				await adoptSnapshots(contents, rid),
				rid,
			),
		);
	}

	if (
		a === "notepad" &&
		b === "template" &&
		c === "generateTemporaryNotepadFromTemplate" &&
		method === "PUT"
	) {
		const req = (await body()) ?? {};
		const template = templates.get(req.notepadTemplateRid);
		if (!template) return notFound(req.notepadTemplateRid ?? "");
		const source = contentsOfTemplate(template, req.templatePublishVersion);
		if (!source) return missingTemplateVersion(template);
		const { settings } = source;
		const contents = substituteParameters(source.contents, req.parameters ?? {});
		const rid = `ri.notepad.main.temporary-notepad.${crypto.randomUUID()}`;
		temporary.set(rid, { contents, settings: settings ?? defaultSettings() });
		return json(rid);
	}

	if (a === "notepad" && b === "template" && c && method === "GET" && !d) {
		const template = templates.get(c);
		if (!template) return notFound(c);
		return json({
			rid: template.rid,
			notepadRid: template.notepadRid,
			version: template.version,
			templateParameters: template.templateParameters,
		});
	}

	if (
		a === "notepad" &&
		b === "template" &&
		c &&
		d === "copy" &&
		method === "POST"
	) {
		const template = templates.get(c);
		if (!template) return notFound(c);
		const req = (await body()) ?? {};
		const source = byRid(c);
		await requireParent(req.parentRid, source?.parent);
		const backing = notepads.get(template.notepadRid);
		const rid = createTemplate(
			req.notepadName ?? `${source?.name ?? "Untitled"} copy`,
			req.parentRid ?? source?.parent ?? undefined,
			backing?.contents ?? emptyDoc,
			req.settings ?? backing?.settings,
		);
		const copy = templates.get(rid);
		if (copy) {
			copy.templateParameters = req.parameters ?? template.templateParameters;
			const copied = notepads.get(copy.notepadRid);
			if (copied) replaceContents(copied, await adoptSnapshots(copied.contents, rid));
			persistTemplate(rid);
		}
		return json({ createdNotepadTemplateRid: rid });
	}

	if (
		a === "notepad" &&
		b === "template" &&
		c &&
		d === "load" &&
		method === "POST"
	) {
		const template = templates.get(c);
		const backing = template && notepads.get(template.notepadRid);
		if (!template || !backing) return notFound(c);
		const { templateParameters } = template;
		return json({ contents: backing.contents, template: templateDocument(backing.contents, templateParameters), templateParameters });
	}

	return undefined;
};

const svc: Service = {
	name: "notepad",
	prefix,
	handle: async ({ path, method, body, url }) => {
		const parts = path
			.slice(prefix.length)
			.split("/")
			.filter(Boolean)
			.map(decodeURIComponent);
		const [a, b, c, d] = parts;
		const input = method === "GET" ? undefined : await body();
		for (const rid of new Set([...parts, input?.notepadRid, input?.source?.notepad?.notepadRid])) {
			if (typeof rid !== "string" || !notepads.has(rid)) continue;
			const governing = governingRid(rid);
			if (governing !== rid) await assertAccess(governing, operationFor(method, path));
		}

		if (a === "notepad" && b === "createCompassNotepadFromWord" && parts.length === 2 && method === "POST") {
			const input = (await body()) ?? {};
			const encoded = input.fileContents ?? input.wordContents ?? input.contents;
			if (typeof encoded !== "string") return conjureErrorResponse("INVALID_ARGUMENT");
			let text: string | undefined;
			try { text = wordText(Buffer.from(encoded.replace(/^data:[^,]+,/, ""), "base64")); } catch { return conjureErrorResponse("INVALID_ARGUMENT"); }
			if (text === undefined) return conjureErrorResponse("INVALID_ARGUMENT");
			const rid = create(input.notepadName ?? "Imported document", input.parentRid, paragraphs(text));
			await flushNotepads();
			return json({ createdNotepadRid: rid });
		}
		if (a === "notepad" && b === "createEmbeddedNotepad" && parts.length === 2 && method === "POST") {
			const input = (await body()) ?? {};
			const rid = create(input.notepadName ?? "Untitled", input.parentRid ?? input.owningRid, input.contents ?? emptyDoc, undefined, true);
			await flushNotepads();
			return json({ createdNotepadRid: rid, notepadRid: rid });
		}
		if (a === "notepad" && b === "template" && c && (d === "edit" || d === "preview") && parts.length === 4 && method === "POST") {
			const template = templates.get(c);
			const backing = template && notepads.get(template.notepadRid);
			if (!template || !backing) return notFound(c);
			const input = (await body()) ?? {};
			let nextContents: string;
			try {
				nextContents = input.edits ? applyDocumentEdits(backing.contents, input.edits) : input.contents || input.template ? templateContentsOf(input) : backing.contents;
				JSON.parse(nextContents);
			} catch { return conjureErrorResponse("INVALID_ARGUMENT"); }
			const parameters = Array.isArray(input.templateParameters) ? input.templateParameters : Array.isArray(input.parameters) ? input.parameters : template.templateParameters;
			const view = { contents: nextContents, template: templateDocument(nextContents, parameters), templateParameters: parameters };
			if (d === "edit") {
				if (backing.isLocked) return conjureErrorResponse("PERMISSION_DENIED");
				replaceContents(backing, nextContents);
				template.templateParameters = parameters;
				template.version += 1;
				persistTemplate(c);
				await flushNotepads();
				return json({ ...view, version: template.version });
			}
			return json({ ...view, version: template.version + 1 });
		}
		if (a === "notepad" && b === "templateGenerationJob" && parts.length === 2 && method === "POST") {
			const input = (await body()) ?? {};
			const template = templates.get(input.notepadTemplateRid);
			if (!template) return notFound(input.notepadTemplateRid ?? "");
			const source = contentsOfTemplate(template, input.templatePublishVersion);
			if (!source) return missingTemplateVersion(template);
			await requireParent(input.parentRid);
			const rid = `ri.notepad.main.template-generation-job.${crypto.randomUUID()}`;
			const generatedNotepadRid = `ri.notepad.main.notepad.${crypto.randomUUID()}`;
			const generated = substituteParameters(source.contents, input.parameters ?? {});
			create(input.generatedNotepadName ?? "Generated notepad", input.parentRid, await adoptSnapshots(generated, generatedNotepadRid), generatedNotepadRid);
			const job: Job = { rid, status: "COMPLETED", createdAt: now(), updatedAt: now(), result: { generatedNotepadRid } };
			await flushNotepads();
			await kvSet("notepad-job", rid, job);
			jobs.set(rid, job);
			return json({ rid, jobRid: rid });
		}
		if (a === "notepad" && b === "templateGenerationJob" && c && method === "GET") {
			const job = await kvGet<Job>("notepad-job", c);
			if (!job) return notFound(c);
			return json(job);
		}
		if (a === "notifications" && b === "mentions" && parts.length === 2 && method === "POST") {
			const input = (await body()) ?? {};
			const rid = input.source?.notepad?.notepadRid;
			if (!notepads.has(rid)) return notFound(rid ?? "");
			if (!Array.isArray(input.mentionedUsers) || input.mentionedUsers.some((id: unknown) => typeof id !== "string")) return conjureErrorResponse("INVALID_ARGUMENT");
			for (const id of new Set<string>(input.mentionedUsers)) await addNotification(id, "notepad:mention", { notepadRid: rid, mentionedBy: currentUser().id }, { rid });
			return json({});
		}
		const templated = await handleTemplates(parts, method, body);
		if (templated) return templated;

		if (a === "notepad-versions" && method === "GET" && b) {
			const np = notepads.get(b);
			if (!np) return notFound(b);
			const token = url.searchParams.get("pageToken");
			const size = url.searchParams.get("pageSize") ?? url.searchParams.get("limit");
			return token || size
				? json(versionPage(np.versions, token, size))
				: json(np.versions.map(toVersionInfo));
		}

		if (
			a === "notepad" &&
			method === "PUT" &&
			b?.startsWith("create") &&
			parts.length === 2
		) {
			const req = (await body()) ?? {};
			if (b === "createCompassNotepadFromMarkdown")
				return json({
					createdNotepadRid: create(
						req.notepadName ?? "Untitled",
						req.parentRid,
						markdownToSlate(req.markdownContents),
					),
				});
			if (b === "createCompassNotepad" || b === "createAutosavedCompassNotepad")
				return json({
					createdNotepadRid: create(
						req.notepadName ?? "Untitled",
						req.parentRid,
						req.contents ?? emptyDoc,
					),
				});
			return undefined;
		}

		if (a === "notepad" && b === "revert-to-version" && method === "POST") {
			const req = await body();
			const np = notepads.get(req?.notepadRid);
			if (!np) return notFound(req?.notepadRid ?? "");
			const version = np.versions.find((v) => v.version === req.version);
			if (!version) return conjureErrorResponse("NOT_FOUND");
			if (np.isLocked)
				return conjureErrorResponse("PERMISSION_DENIED");
			if (typeof req.currentContents === "string" && !req.clearCollaborativeHistory)
				autosave(np, "REVERT_AUTOSAVE", req.currentContents);
			replaceContents(np, version.contents);
			return json({});
		}

		if (
			a === "notepad" &&
			method === "PUT" &&
			b === "getCompatibleDocumentSchemaVersions"
		) {
			const req = (await body()) ?? {};
			const versions = ["LEGACY", "SLATE_YJS_CORE_1_0_2"];
			const rid = req.notepadRid;
			const np = typeof rid === "string" ? notepads.get(rid) : undefined;
			if (rid && !np) return notFound(rid);
			return json({
				documentSchemaVersions: req.targetDocumentSchemaVersion
					? versions.filter((version) => version === req.targetDocumentSchemaVersion && (!np || np.documentSchemaVersion === version || (np.documentSchemaVersion === "LEGACY" && version === "SLATE_YJS_CORE_1_0_2")))
					: np ? versions.filter(version => version === np.documentSchemaVersion || (np.documentSchemaVersion === "LEGACY" && version === "SLATE_YJS_CORE_1_0_2")) : versions,
			});
		}
		if (a === "notepad" && method === "PUT" && b === "updateNotepadLinks") {
			const req = (await body()) ?? {};
			const rid = extractRid(req, ["notepadRid", "owningRid"]);
			if (!rid) return conjureErrorResponse("INVALID_ARGUMENT");
			const np = notepads.get(rid);
			if (!np) return notFound(rid);
			const rawLinks = Array.isArray(req.links)
				? req.links
				: Array.isArray(req.notepadLinks)
					? req.notepadLinks
					: Array.isArray(req.linkedItems)
						? req.linkedItems
						: [];
			np.links = rawLinks.map((link: unknown) => ({
				...(typeof link === "object" && link ? link : { objectId: String(link) }),
				notepadRid: rid,
			})) as NotepadLink[];
			touch(rid);
			return json({ links: np.links, notepadLinks: np.links });
		}
		if (a === "notepad" && method === "POST" && b === "convertContent") {
			const req = (await body()) ?? {};
			if (!["LEGACY", "SLATE_YJS_CORE_1_0_2"].includes(req.targetDocumentSchemaVersion)) return conjureErrorResponse("INVALID_ARGUMENT");
			const persisted = typeof req.notepadRid === "string" ? await kvGet<ReturnType<typeof snapshotOf>>(namespace, req.notepadRid) : undefined;
			try {
				const source = JSON.parse(req.notepadContents ?? persisted?.contents ?? emptyDoc);
				const nodes = Array.isArray(source) ? source : JSON.parse(documentToSlate(source) ?? "null");
				if (!Array.isArray(nodes)) return conjureErrorResponse("INVALID_ARGUMENT");
				const normalized = JSON.parse(JSON.stringify(nodes, (key, value) => req.dropComments && (key === "comments" || key === "commentIds") ? undefined : value));
				const document = new Y.Doc();
				try {
					document.get("content", Y.XmlText).applyDelta(slateNodesToInsertDelta(normalized));
					return json(JSON.stringify(yTextToSlateElement(document.get("content", Y.XmlText)).children));
				} finally { document.destroy(); }
			} catch { return conjureErrorResponse("INVALID_ARGUMENT"); }
		}
		if (
			a === "notepad" &&
			method === "POST" &&
			b === "document" &&
			parts.length === 2
		) {
			const req = (await body()) ?? {};
			let contents: string;
			try {
				contents = templateContentsOf({ template: req.document, contents: req.contents });
			} catch { return conjureErrorResponse("INVALID_ARGUMENT"); }
			const rid = create(
				req.notepadName ?? "Untitled",
				req.parentRid,
				contents,
			);
			return json({ notepadRid: rid, createdNotepadRid: rid });
		}

		if (
			a === "notepad" &&
			b === "config" &&
			c === "namespace" &&
			d === "defaults" &&
			parts[4] &&
			method === "GET"
		) {
			return json(generatorDefaults);
		}
		if (a === "notepad" && b === "config" && c === "namespace" && d) {
			if (method !== "GET" && !currentUser().isAdmin) return conjureErrorResponse("PERMISSION_DENIED");
			if (method === "PUT") {
				const namespaceConfig = (await body())?.namespaceConfig;
				if (!namespaceConfig || typeof namespaceConfig !== "object" || Array.isArray(namespaceConfig)) return conjureErrorResponse("INVALID_ARGUMENT");
				if (generatorLimitsOf(namespaceConfig).some((limit) => !Number.isInteger(limit) || Number(limit) < 0 || Number(limit) > 1000))
					return json({ type: "error", error: { type: "valueOutOfRangeError", valueOutOfRangeError: {} } });
				await kvSet(namespaceConfigNamespace, d, namespaceConfig);
				return json({ type: "namespaceConfig", namespaceConfig });
			}
			if (method === "DELETE") {
				await pg`delete from kv where namespace = ${namespaceConfigNamespace} and key = ${d}`;
				return json({});
			}
			if (method === "GET") return json({ type: "namespaceConfig", namespaceConfig: (await kvGet(namespaceConfigNamespace, d)) ?? {} });
		}

		if (
			a === "notepad" &&
			b === "document" &&
			c === "v2" &&
			d &&
			(method === "GET" || method === "POST")
		) {
			const np = notepads.get(d);
			if (!np) return notFound(d);
			return json({
				notepadRid: d,
				document: slateToDocument(np.contents),
				contents: np.contents,
				version: np.versions.at(-1)?.version ?? 0,
				documentSchemaVersion: "LEGACY",
			});
		}

		if (a === "notepad" && b === "document" && c === "migration" && method === "POST") {
			const req = (await body()) ?? {};
			const rid = extractRid(req, ["notepadRid"]);
			if (!rid) return conjureErrorResponse("INVALID_ARGUMENT");
			const np = notepads.get(rid);
			if (!np) return notFound(rid);
			const target = req.targetDocumentSchemaVersion ?? "SLATE_YJS_CORE_1_0_2";
			np.documentSchemaVersion = target;
			touch(rid);
			return json({ notepadRid: rid, documentSchemaVersion: target });
		}

		if (a === "notepad" && b === "document" && c && method === "POST") {
			const rid = c === "preview" ? d : c;
			if (!rid) return notFound("");
			const np = notepads.get(rid);
			if (!np) return notFound(rid);
			const req = (await body()) ?? {};
			if (c !== "preview" && np.isLocked) return conjureErrorResponse("PERMISSION_DENIED");
			let contents: string | null | undefined;
			try {
				contents = req.edits ? applyDocumentEdits(np.contents, req.edits) : req.document ? documentToSlate(req.document) : req.contents;
			} catch { return conjureErrorResponse("INVALID_ARGUMENT"); }
			if (contents && c !== "preview") {
				if (req.edits) {
					autosave(np, "PRE_EXTERNAL_EDIT_AUTOSAVE");
					broadcastCheckpoints(rid);
				}
				replaceContents(np, contents);
			}
			return json({
				notepadRid: rid,
				contents: contents ?? np.contents,
				document: slateToDocument(contents ?? np.contents),
				version: np.versions.at(-1)?.version ?? 0,
			});
		}

		if (a === "notepad" && b === "metadata" && c && method === "GET") {
			const np = notepads.get(c);
			return np ? json(metadataOf(np)) : notFound(c);
		}

		if (a === "notepad" && b === "settings" && c) {
			const np = notepads.get(c);
			if (!np) return notFound(c);
			if (method === "PUT") {
				const req = await body();
				np.settings = { ...np.settings, ...(req?.settings ?? {}) };
				touch(c);
				return json(np.settings);
			}
			return json(np.settings);
		}

		if (a === "notepad" && b === "permissions" && c && method === "GET") {
			const np = notepads.get(c);
			if (!np) return notFound(c);
			const [view, edit, manage] = await Promise.all(["compass:view", "compass:edit", "compass:manage"].map(operation => can(currentUser().id, c, operation)));
			return json({ canView: view, canEdit: edit && !np.isLocked, canComment: edit, canManage: manage, canDelete: manage, canShare: manage });
		}

		if (a === "notepad" && b === "getNotepadLinksWithMetadata" && c && method === "GET") {
			const owningRid = url.searchParams.get("owningRid") ?? undefined;
			const links = [...notepads.values()].flatMap((np) =>
				np.links.filter(
					(link) =>
						(link.objectId ?? link.objectRid) === c &&
						(!owningRid || link.owningRid === owningRid || link.notepadRid === owningRid),
				).slice(0, 1).map((link) => ({
					...link,
					rid: np.rid,
					versionMetadata: { author: np.versions.at(-1)?.author ?? byRid(np.rid)?.createdBy ?? null },
				})),
			);
			return json({ links, notepadLinks: links, values: links });
		}
		if (a === "notepad" && b === "links" && c && method === "GET")
			return json(notepads.get(c)?.links ?? []);
		if (a === "notepad" && b === "token" && c && method === "GET") {
			if (!notepads.has(c)) return notFound(c);
			if (!await can(currentUser().id, c, "compass:view")) return conjureErrorResponse("PERMISSION_DENIED");
			const token = createHmac("sha256", await signingKey()).update(`${currentUser().id}:${c}`).digest("hex");
			return json({ token });
		}

		if (
			a === "notepad" &&
			b &&
			c === "documentSchemaVersion" &&
			method === "GET"
		)
			return json(
				notepads.get(b)?.documentSchemaVersion ?? "SLATE_YJS_CORE_1_0_2",
			);

		if (a === "notepad" && b && c === "notepad-version" && method === "PUT") {
			const np = notepads.get(b);
			if (!np) return notFound(b);
			const req = (await body()) ?? {};
			const version: Version = {
				version: (np.versions.at(-1)?.version ?? 0) + 1,
				versionName: req.versionName ?? null,
				versionType: req.versionType ?? "USER_CREATED_VERSION",
				isEndorsedVersion: req.isEndorsedVersion ?? false,
				timestamp: now(),
				author: me.id,
				contents: req.newContents ?? np.contents,
			};
			if (np.isLocked)
				return conjureErrorResponse("PERMISSION_DENIED");
			if (version.contents !== np.contents)
				replaceContents(np, version.contents);
			np.versions.push(version);
			touch(b);
			broadcastCheckpoints(b);
			return json({ notepadVersion: version.version });
		}

		if (
			a === "notepad" &&
			b &&
			(c === "lock" || c === "unlock") &&
			method === "POST"
		) {
			const np = notepads.get(b);
			if (!np) return notFound(b);
			setNotepadLocked(b, c === "lock");
			await flushNotepads();
			return json({});
		}

		if (
			a === "notepad" &&
			b &&
			c === "applyDocumentUpdates" &&
			method === "POST"
		) {
			const np = notepads.get(b);
			if (!np) return notFound(b);
			if (np.isLocked)
				return json(
					{ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" },
					{ status: 403 },
				);
			const req = await body();
			if (!Array.isArray(req?.updates))
				return conjureErrorResponse("INVALID_ARGUMENT");
			if (req.documentSchemaVersion && req.documentSchemaVersion !== np.documentSchemaVersion)
				return json({ errorCode: "CONFLICT", errorName: "NotepadService:DocumentSchemaVersionMismatch", parameters: { notepadRid: b } }, { status: 409 });
			const staged = new Y.Doc();
			try {
				const updates = req.updates.map((update: string) =>
					Buffer.from(update, "base64"),
				);
				Y.applyUpdate(staged, Y.encodeStateAsUpdate(np.document));
				for (const update of updates) Y.applyUpdate(staged, update);
				const contents = JSON.stringify(
					yTextToSlateElement(staged.get("content", Y.XmlText)).children,
				);
				for (const update of updates) Y.applyUpdate(np.document, update);
				np.contents = contents;
			} catch {
				return conjureErrorResponse("INVALID_ARGUMENT");
			} finally {
				staged.destroy();
			}
			touch(b);
			const event = JSON.stringify({
				type: "documentUpdates",
				documentUpdates: {
					updateId: req.updateId,
					updates: req.updates,
					documentSchemaVersion: np.documentSchemaVersion,
				},
			});
			for (const socket of sockets.get(b) ?? []) socket.send(event);
			return json({});
		}

		if (a === "notepad" && b && c === "copy" && method === "POST") {
			const np = notepads.get(b);
			if (!np) return notFound(b);
			const req = (await body()) ?? {};
			const src = byRid(b);
			await requireParent(req.parentRid, src?.parent);
			const rid = `ri.notepad.main.notepad.${crypto.randomUUID()}`;
			create(
				req.notepadName ?? `${src?.name ?? "Untitled"} copy`,
				req.parentRid ?? src?.parent ?? undefined,
				await adoptSnapshots(np.contents, rid),
				rid,
			);
			const copy = notepads.get(rid);
			if (copy) copy.settings = structuredClone({ ...np.settings, ...(req.settings ?? {}) });
			return json({ createdNotepadRid: rid, notepadRid: rid });
		}

		if (a === "notepad" && b === "export" && (c === "word" || c === "pdf") && method === "POST") {
			const req = (await body()) ?? {};
			const rid = extractRid(req, ["notepadRid"]);
			if (rid && !exportSource(rid)) return notFound(rid);
			const job: Job = {
				rid: `ri.notepad.main.export-job.${crypto.randomUUID()}`,
				status: "COMPLETED",
				createdAt: now(),
				updatedAt: now(),
				result: { notepadRid: rid, format: c },
			};
			jobs.set(job.rid, job);
			return json(job.rid);
		}
		if (a === "notepad" && b === "export" && (c === "word" || c === "pdf") && d && d !== "status" && method === "GET") {
			const job = jobs.get(d);
			if (!job) return notFound(d);
			const rid = (job.result as { notepadRid?: string } | undefined)?.notepadRid;
			if (rid && !temporary.has(rid)) await assertAccess(rid);
			const np = rid ? exportSource(rid) : undefined;
			const title = (rid && byRid(rid)?.name) || "Untitled";
			const blocks = notepadBlocks(np?.contents ?? emptyDoc);
			const isWord = c === "word";
			const bytes = isWord ? writeDocx(title, blocks) : writePdf(title, blocks);
			const filename = `${title.replace(/[^\w .-]+/g, "_").trim() || "notepad"}.${isWord ? "docx" : "pdf"}`;
			return new Response(bytes, {
				headers: {
					"content-type": isWord
						? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
						: "application/pdf",
					"content-disposition": `attachment; filename="${filename}"`,
				},
			});
		}
		if (
			a === "notepad" &&
			b === "export" &&
			(c === "word" || c === "pdf") &&
			d === "status" &&
			parts[4] &&
			method === "GET"
		) {
			const job = jobs.get(parts[4]);
			return job ? json(job) : notFound(parts[4]);
		}
		if (a === "notepad" && b === "render" && c && method === "PUT") {
			const np = exportSource(c);
			if (!np) return notFound(c);
			const req = (await body()) ?? {};
			return json(
				submitPreview(
					{
						...(req.renderOptions ?? {}),
						resourceRid: c,
						title: byRid(c)?.name ?? "Notepad",
						text: textOf(np.contents),
					},
					byRid(c)?.name,
					writePdf(byRid(c)?.name || "Untitled", notepadBlocks(np.contents)),
				),
			);
		}
		if (a === "uploadMedia" && parts.length === 1 && method === "POST") {
			const req = (await body()) ?? {};
			const notepadRid = typeof req.notepadRid === "string" ? req.notepadRid : undefined;
			const uploaded = createSnapshots(req.snapshots ?? {}, { notepadRid });
			await writes;
			return json({ snapshots: uploaded });
		}
		if (a === "uploadExportMedia" && parts.length === 1 && method === "PUT") {
			const input = (await body()) ?? {};
			if (!notepads.has(input.notepadRid)) return notFound(input.notepadRid ?? "");
			const snapshots = createSnapshots(input.widgetSnapshots ?? {}, { notepadRid: input.notepadRid });
			await writes;
			await kvSet("notepad-export-media", String(input.jobRid ?? input.notepadRid), { notepadRid: input.notepadRid, snapshots, widgetSnapshotStatuses: input.widgetSnapshotStatuses ?? {} });
			return json({ snapshots });
		}
		if (a === "snapshot" && b === "copyWithNewParent" && method === "POST") {
			const req = (await body()) ?? {};
			const copied: Record<string, string> = {};
			for (const [id, rid] of Object.entries(req.snapshots ?? {})) {
				const source = snapshots.get(rid as string);
				if (!source) continue;
				if (source.notepadRid && !(await authorize(governingRid(source.notepadRid), READ)).allowed) continue;
				const copyRid = `ri.notepad.main.snapshot.${crypto.randomUUID()}`;
				storeSnapshot({
					...source,
					rid: copyRid,
					notepadRid: req.notepadRid ?? source.notepadRid,
					backingRids: req.backingRids?.[rid as string] ?? source.backingRids,
					createdAt: now(),
					createdBy: currentUser().id,
				});
				copied[id] = copyRid;
			}
			return json({ snapshots: copied });
		}
		if (a === "snapshot" && !b && method === "PUT") {
			const req = (await body()) ?? {};
			return json({ snapshots: createSnapshots(req.snapshots ?? {}, {}) });
		}
		if (a === "snapshot" && b && method === "GET") {
			const snapshot = snapshots.get(b);
			if (!snapshot) return notFound(b);
			if (snapshot.notepadRid) await assertAccess(governingRid(snapshot.notepadRid));
			return json({
				snapshotContent: snapshot.snapshotContent,
				createdAt: snapshot.createdAt,
				notepadRid: snapshot.notepadRid,
				sourceRid: snapshot.sourceRid,
			});
		}
		if (a === "createSnapshotsFromReportAttachmentRids" && parts.length === 1 && method === "POST") {
			const input = (await body()) ?? {};
			if (!notepads.has(input.notepadRid)) return notFound(input.notepadRid ?? "");
			if (!Array.isArray(input.reportAttachmentRids)) return conjureErrorResponse("INVALID_ARGUMENT");
			const reportUrl = new URL("http://localhost/foundry-report/api");
			const report = (await import("./report")).default;
			const entries: Record<string, unknown> = {};
			for (const rid of input.reportAttachmentRids) {
				if (typeof rid !== "string") return conjureErrorResponse("INVALID_ARGUMENT");
				const url = new URL(`/foundry-report/api/attachments/${encodeURIComponent(rid)}/metadata`, reportUrl);
				const response = await report.handle({ req: new Request(url), url, path: url.pathname, method: "GET", body: async () => ({}) });
				if (!response?.ok) continue;
				const metadata = await response.json();
				if (metadata.trashed || !String(metadata.mediaType ?? "").startsWith("image/")) continue;
				const attachmentUrl = new URL(`http://localhost/foundry-report/api/attachments/${encodeURIComponent(rid)}`);
				const attachment = await report.handle({ req: new Request(attachmentUrl), url: attachmentUrl, path: attachmentUrl.pathname, method: "GET", body: async () => ({}) });
				if (!attachment?.ok) continue;
				entries[rid] = { snapshotImage: Buffer.from(await attachment.arrayBuffer()).toString("base64"), dataUriPrefix: `data:${metadata.mediaType};base64`, sourceRid: rid };
			}
			const results = createSnapshots(entries, { notepadRid: input.notepadRid });
			await writes;
			return json({ results, snapshotRids: Object.values(results) });
		}
		if (a === "renderAndUploadAttachment" && parts.length === 1 && method === "POST") {
			const input = (await body()) ?? {};
			const rid = input.notepadRid;
			const np = notepads.get(rid);
			if (!np) return notFound(rid ?? "");
			if (typeof input.reportRid !== "string") return conjureErrorResponse("INVALID_ARGUMENT");
			const report = (await import("./report")).default;
			const uploadUrl = new URL(`http://localhost/foundry-report/api/attachments/upload/v2/${encodeURIComponent(input.reportRid)}?filename=notepad.pdf&mediaType=application/pdf`);
			const bytes = writePdf(byRid(rid)?.name ?? "Untitled", notepadBlocks(np.contents));
			const response = await report.handle({ req: new Request(uploadUrl, { method: "POST", body: bytes }), url: uploadUrl, path: uploadUrl.pathname, method: "POST", body: async () => ({}) });
			return response;
		}
		if (a === "notepad" && b && c === "text" && method === "POST") {
			const np = notepads.get(b);
			return np ? json(textOf(np.contents)) : notFound(b);
		}

		if (a === "notepad" && b && c && parts.length === 3 && method === "GET") {
			const np = notepads.get(b);
			if (!np) return notFound(b);
			const found = np.versions.find((v) => String(v.version) === c);
			if (found) return json(found.contents);
			return !np.versions.length && c === "0" ? json(np.contents) : new Response(null, { status: 204 });
		}

		if (a === "notepad" && b && parts.length === 2 && method === "GET") {
			const np = notepads.get(b);
			if (!np) return new Response(null, { status: 204 });
			return json({
				...metadataOf(np),
				notepadRid: np.rid,
				contents: np.contents,
				version: np.versions.at(-1)?.version ?? 0,
			});
		}

		return undefined;
	},
};

export default svc;

export type NotepadSocketData = {
	notepadRid: string;
	userId?: string;
	selection?: string;
};
const sockets = new Map<string, Set<ServerWebSocket<NotepadSocketData>>>();

export const hasNotepad = (rid: string) => notepads.has(rid);

export const notepadSocketRefusal = async (rid: string) => {
	if (!notepads.has(rid)) return new Response("Notepad not found", { status: 404 });
	const decision = await authorize(governingRid(rid), READ);
	return decision.allowed ? undefined : deniedResponse(decision);
};

const writeVarUint = (out: number[], value: number) => {
	let rest = value;
	while (rest > 0x7f) {
		out.push(0x80 | (rest & 0x7f));
		rest = Math.floor(rest / 128);
	}
	out.push(rest & 0x7f);
};

export const documentHash2 = (doc: Y.Doc) => {
	const update = Y.encodeStateAsUpdate(doc);
	const { ds } = Y.decodeUpdate(update);
	const sv = Y.decodeStateVector(Y.encodeStateVectorFromUpdate(update));
	const out: number[] = [];
	writeVarUint(out, ds.clients.size);
	for (const [client, ranges] of [...ds.clients.entries()].sort(
		(x, y) => y[0] - x[0],
	)) {
		writeVarUint(out, client);
		writeVarUint(out, ranges.length);
		for (const range of ranges) {
			writeVarUint(out, range.clock);
			writeVarUint(out, range.len);
		}
	}
	writeVarUint(out, sv.size);
	for (const [client, clock] of [...sv.entries()].sort((x, y) => y[0] - x[0])) {
		writeVarUint(out, client);
		writeVarUint(out, clock);
	}
	return new Bun.CryptoHasher("md5").update(new Uint8Array(out)).digest("hex");
};

const broadcastCollaborators = (rid: string) => {
	const peers = sockets.get(rid);
	if (!peers?.size) return;
	const collaborators: string[] = [];
	const selections: Record<string, string> = {};
	for (const peer of peers) {
		const user = peer.data.userId;
		if (!user) continue;
		if (!collaborators.includes(user)) collaborators.push(user);
		if (peer.data.selection) selections[user] = peer.data.selection;
	}
	const event = JSON.stringify({
		type: "collaboratorsUpdated",
		collaboratorsUpdated: { collaborators, selections },
	});
	for (const peer of peers) peer.send(event);
};

export const broadcastCheckpoints = (rid: string) => {
	const event = JSON.stringify({
		type: "checkpointsUpdated",
		checkpointsUpdated: { notepadRid: rid },
	});
	for (const peer of sockets.get(rid) ?? []) peer.send(event);
};

const reconcile = (
	socket: ServerWebSocket<NotepadSocketData>,
	np: Notepad,
	request: { stateVector?: string; documentHash2?: string },
) => {
	const serverHash = documentHash2(np.document);
	if (request.documentHash2 === serverHash) return;
	const clientVector = request.stateVector
		? Buffer.from(request.stateVector, "base64")
		: undefined;
	const missing = Y.encodeStateAsUpdate(np.document, clientVector);
	socket.send(
		JSON.stringify({
			type: "documentUpdates",
			documentUpdates: {
				updateId: crypto.randomUUID(),
				updates: [Buffer.from(missing).toString("base64")],
				documentSchemaVersion: np.documentSchemaVersion,
			},
		}),
	);
	socket.send(
		JSON.stringify({
			type: "latestServerDocumentStateVector",
			latestServerDocumentStateVector: {
				stateVector: Buffer.from(Y.encodeStateVector(np.document)).toString(
					"base64",
				),
				documentHash2: serverHash,
			},
		}),
	);
};

export const notepadWebsocket = {
	open(socket: ServerWebSocket<NotepadSocketData>) {
		const np = notepads.get(socket.data.notepadRid);
		if (!np) return socket.close(1008, "Notepad not found");
		const peers = sockets.get(np.rid) ?? new Set();
		peers.add(socket);
		sockets.set(np.rid, peers);
		socket.send(
			JSON.stringify({
				type: "initialDocument",
				initialDocument: {
					document: {
						document: Buffer.from(Y.encodeStateAsUpdate(np.document)).toString(
							"base64",
						),
					},
					pendingChanges: [],
					documentSchemaVersion: np.documentSchemaVersion,
				},
			}),
		);
		broadcastCollaborators(np.rid);
	},
	message(
		socket: ServerWebSocket<NotepadSocketData>,
		message: string | Buffer,
	) {
		let event: { type?: string; [key: string]: unknown };
		try {
			event = JSON.parse(String(message));
		} catch {
			return socket.close(1007, "Invalid message");
		}
		if (event.type === "pingMessage")
			return socket.send(
				JSON.stringify({
					type: "pongMessage",
					pongMessage: { message: "PONG" },
				}),
			);
		if (event.type === "userSelectionUpdate") {
			const update = event.userSelectionUpdate as
				| { selection?: string }
				| undefined;
			const selection =
				typeof update?.selection === "string" ? update.selection : undefined;
			if (selection === socket.data.selection) return;
			socket.data.selection = selection;
			return broadcastCollaborators(socket.data.notepadRid);
		}
		if (event.type === "latestClientDocumentStateVector") {
			const np = notepads.get(socket.data.notepadRid);
			if (!np) return;
			try {
				reconcile(
					socket,
					np,
					(event.latestClientDocumentStateVector ?? {}) as {
						stateVector?: string;
						documentHash2?: string;
					},
				);
			} catch {
				socket.close(1007, "Invalid state vector");
			}
		}
	},
	close(socket: ServerWebSocket<NotepadSocketData>) {
		const peers = sockets.get(socket.data.notepadRid);
		peers?.delete(socket);
		if (!peers?.size) return sockets.delete(socket.data.notepadRid);
		broadcastCollaborators(socket.data.notepadRid);
	},
};

export const notepadSocketData = (url: URL) => ({
	notepadRid: url.searchParams.get("notepadRid") ?? "",
	userId: currentUser().id,
	open: notepadWebsocket.open,
	message: notepadWebsocket.message,
	close: notepadWebsocket.close,
});

onDemoPurge(() => notepads.delete("ri.notepad.main.notepad.welcome"));
