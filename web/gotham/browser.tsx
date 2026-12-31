import { Button, Dialog, DialogBody, DialogFooter, HTMLSelect, InputGroup, Menu, MenuDivider, MenuItem, NonIdealState, Popover, hideContextMenu, showContextMenu, Spinner, Tab, Tabs, Tag, TagInput, TextArea, Tooltip } from "@blueprintjs/core";
import { type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { BrowserFilterDivider } from "./browser-filter-divider";
import { Subscribe } from "./subscribe";
import { getObject, listObjects, type Obj, type ObjectType, objectTypes, propertiesOf, type Saved, saved, titleOf } from "./api";
import { ObjectSearch } from "./object-search";
import { hitExcerpt } from "./browser-excerpt";
import { composingKey } from "./browser-keys";
import { currentExport, exportDocuments } from "./browser-export";
import { BrowserLists } from "./browser-lists";
import { BrowserObjectSearch } from "./browser-object-search";
import { documentPreview, objectPreview, type BrowserPreview } from "./browser-preview";
import { useArtifactFile } from "./files";
import { formatValue, humanize, IconFor, navigate, PersonAvatar, sendTo, useArtifactTitle, useCommands, usePeople, visualOf } from "./ui";
import { BrowserDossier } from "./browser-dossier";
import { ProfileLinksCard, ProfileMediaCard, ProfilePropertiesCard, useObjectProfile } from "./browser-profile";
import "./browser.css";
import "./browser-states.css";
import { readOnly } from "./public-mode";
import "./browser-result-menu.css";

type Link = { type: string; pk: string; title: string };
type Annotation = { id: string; start: number; end: number; text: string; links: Link[]; by?: string };
type Doc = { id: string; savedId?: string; title: string; body: string; source?: string; preview?: BrowserPreview; annotations: Annotation[]; updatedAt?: string; owner?: string; updatedBy?: string };

const textKey = /content|description|body|text|notes|summary|title/;

const objectDoc = (o: Obj, t?: ObjectType): Doc => ({
	id: `obj:${o.__apiName}/${o.__primaryKey}`,
	title: titleOf(o, t),
	source: `${o.__apiName}/${o.__primaryKey}`,
	body: propertiesOf(o).map(([k, v]) => `${t?.properties[k]?.displayName ?? humanize(k)}: ${formatValue(v)}`).join("\n"),
	preview: objectPreview(o, t),
	annotations: [],
});

const sourceRequest = () => {
	const params = new URLSearchParams(location.search);
	const source = params.get("object") ?? "";
	const slash = source.indexOf("/");
	if (params.has("document") || slash < 1 || slash === source.length - 1) return undefined;
	return { type: source.slice(0, slash), pk: source.slice(slash + 1) };
};

const toDoc = (s: Saved): Doc => ({
	id: s.id,
	savedId: s.id,
	title: String(s.title ?? "Untitled"),
	body: String(s.body ?? ""),
	source: s.source ? String(s.source) : undefined,
	annotations: (s.annotations as Annotation[]) ?? [],
	updatedAt: s.updatedAt,
	owner: s.owner ? String(s.owner) : undefined,
	updatedBy: s.updatedBy,
});

export const Browser = () => {
	const [docs, setDocs] = useState<Doc[]>();
	const [generated, setGenerated] = useState<Doc[]>([]);
	const [types, setTypes] = useState<ObjectType[]>([]);
	const [activeId, setActiveId] = useState("");
	const [keyword, setKeyword] = useState("");
	const [kindFilter, setKindFilter] = useState<string[]>([]);
	const [typeMenuOpen, setTypeMenuOpen] = useState(false);
	const typeFocus = useRef("");
	const typeTrigger = useRef<HTMLButtonElement>(null);
	const typeEscape = useRef(false);
	const typeExitTab = useRef(false);
	const typePopover = useRef<Popover>(null);
	const typeRemoveKey = useRef("");
	const [matchMode, setMatchMode] = useState("matches");
	const [applied, setApplied] = useState<{ keyword: string; kinds: string[]; mode?: string }>({ keyword: "", kinds: [] });
	const [sortBy, setSortBy] = useState("relevance");
	const [sortOpen, setSortOpen] = useState(false);
	const sortTrigger = useRef<HTMLButtonElement>(null);
	const sortReturn = useRef(false);
	const sortExitTab = useRef(false);
	const [tab, setTab] = useState("overview");
	const [closed, setClosed] = useState<Set<string>>(new Set());
	const [pending, setPending] = useState<{ start: number; end: number; text: string }>();
	const [focus, setFocus] = useState("");
	const [linking, setLinking] = useState("");
	const [creating, setCreating] = useState(false);
	const [deleting, setDeleting] = useState<Doc>();
	const [readerActionsOpen, setReaderActionsOpen] = useState(false);
	const readerActionsTrigger = useRef<HTMLButtonElement>(null);
	const readerActionsReturn = useRef(false);
	const readerOpenKey = useRef("");
	const readerSwallowClick = useRef(false);
	const readerExitTab = useRef(false);
	const [deleteError, setDeleteError] = useState("");
	const deletedFocus = useRef(false);
	const readerRef = useRef<HTMLElement>(null);
	const [createPending, setCreatePending] = useState(false);
	const [createError, setCreateError] = useState("");
	const [listMode, setListMode] = useState<"new" | "existing" | "remove" | "">("");
	const bulkActionsRef = useRef<HTMLButtonElement>(null);
	const [bulkOpen, setBulkOpen] = useState(false);
	const bulkEscape = useRef(false);
	const bulkExitTab = useRef(false);
	const heldKey = useRef("");
	const createLock = useRef(false);
	const navigationGeneration = useRef(0);
	const [draft, setDraft] = useState({ title: "", body: "" });
	const [status, setStatus] = useState("");
	const [filterWidth, setFilterWidth] = useState<number>();
	const [exportPending, setExportPending] = useState(false);
	const [exportError, setExportError] = useState("");
	const [copyError, setCopyError] = useState("");
	const copyAttempt = useRef(0);
	const exportLock = useRef(false);
	const exportContext = useRef(0);
	const [writeError, setWriteError] = useState("");
	const [writePending, setWritePending] = useState(false);
	const writeLock = useRef(false);
	const [loadError, setLoadError] = useState(false);
	const [documentsLoading, setDocumentsLoading] = useState(true);
	const documentsLock = useRef(false);
	const libraryChanges = useRef<Map<string, Doc | null>>();
	const renames = useRef(new Map<string, { title: string }>());
	const documentRetry = useRef<HTMLElement>(null);
	const resultsRef = useRef<HTMLElement>(null);
	const keywordRef = useRef<HTMLInputElement>(null);
	const createOpener = useRef<HTMLElement | null>(null);
	const [objectError, setObjectError] = useState(false);
	const [objectsLoading, setObjectsLoading] = useState(true);
	const objectLoadRequest = useRef(0);
	const objectRetry = useRef<HTMLElement>(null);
	const [dossierSource, setDossierSource] = useState("");
	const dossierOpener = useRef<HTMLElement | null>(null);
	const resultMenuKeyboard = useRef(false);
	const [openedObject, setOpenedObject] = useState<Doc>();
	const [objectFailure, setObjectFailure] = useState("");
	const [objectRequest, setObjectRequest] = useState(sourceRequest);
	const [openingObject, setOpeningObject] = useState(!!objectRequest);
	const openedRetry = useRef<HTMLElement>(null);
	const openedRetryLock = useRef(false);
	const [documentFailure, setDocumentFailure] = useState("");
	const [documentMissing, setDocumentMissing] = useState(false);
	const [awaitingDocument, setAwaitingDocument] = useState(() => new URLSearchParams(location.search).get("document") ?? "");
	const [documentReloading, setDocumentReloading] = useState(false);
	const documentReloadLock = useRef(false);
	const documentRequestRetry = useRef<HTMLElement>(null);
	const readerHeadRef = useRef<HTMLDivElement>(null);
	const bodyRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		if (!typeMenuOpen || !typeFocus.current) return;
		const selectedType = typeFocus.current;
		typeFocus.current = "";
		const frame = requestAnimationFrame(() => {
			const active = document.activeElement;
			if (active !== document.body && !active?.classList.contains("bp6-overlay-start-focus-trap")) return;
			[...document.querySelectorAll<HTMLElement>('.gx-br-type-menu [role="menuitemcheckbox"]')].find((item) => item.textContent === selectedType)?.focus();
		});
		return () => cancelAnimationFrame(frame);
	}, [typeMenuOpen, kindFilter]);

	const loadDocuments = useCallback(() => {
		if (documentsLock.current) return;
		documentsLock.current = true;
		const changes = new Map<string, Doc | null>();
		libraryChanges.current = changes;
		setDocumentsLoading(true);
		saved
			.list("documents")
			.then((list) => {
				const merged = new Map(list.map((item) => [item.id, toDoc(item)]));
				for (const [id, changed] of changes) {
					if (changed) merged.set(id, changed);
					else merged.delete(id);
				}
				setDocs([...merged.values()]);
				setLoadError(false);
			})
			.catch(() => {
				setDocs((previous) => previous ?? []);
				setLoadError(true);
			})
			.finally(() => {
				documentsLock.current = false;
				libraryChanges.current = undefined;
				setDocumentsLoading(false);
			});
	}, []);

	useEffect(() => {
		loadDocuments();
	}, [loadDocuments]);

	const retryDocuments = (event: ReactMouseEvent<HTMLElement>) => {
		if (documentsLock.current) return;
		documentRetry.current = document.activeElement === event.currentTarget ? event.currentTarget : null;
		loadDocuments();
	};

	useEffect(() => {
		if (documentsLoading || loadError || !documentRetry.current) return;
		const retry = documentRetry.current;
		documentRetry.current = null;
		if (retry.isConnected || document.activeElement !== document.body) return;
		const result = resultsRef.current?.querySelector<HTMLElement>(".gx-br-result[aria-pressed=true]") ?? resultsRef.current?.querySelector<HTMLElement>(".gx-br-result");
		(result ?? keywordRef.current)?.focus();
	}, [documentsLoading, loadError]);

	const retryObjects = (event: ReactMouseEvent<HTMLElement>) => {
		if (objectsLoading) return;
		objectRetry.current = document.activeElement === event.currentTarget ? event.currentTarget : null;
		loadObjectDocuments();
	};

	useEffect(() => {
		if (objectsLoading || objectError || !objectRetry.current) return;
		const retry = objectRetry.current;
		objectRetry.current = null;
		if (retry.isConnected || document.activeElement !== document.body) return;
		const result = resultsRef.current?.querySelector<HTMLElement>(".gx-br-result[aria-pressed=true]") ?? resultsRef.current?.querySelector<HTMLElement>(".gx-br-result");
		(result ?? keywordRef.current)?.focus();
	}, [objectsLoading, objectError]);

	const loadObjectDocuments = useCallback(() => {
		const request = ++objectLoadRequest.current;
		setObjectsLoading(true);
		objectTypes().then(async (all) => {
			if (request !== objectLoadRequest.current) return;
			setTypes(all);
			const textTypes = all.filter((t) => Object.entries(t.properties).some(([k, p]) => p.dataType.type === "string" && textKey.test(k) && k !== t.primaryKey));
			const results = await Promise.allSettled(textTypes.map((t) => listObjects(t.apiName, 50).then((r) => r.data.map((o) => ({ o, t })))));
			if (request !== objectLoadRequest.current) return;
			setObjectError(results.some((result) => result.status === "rejected"));
			const lists = results.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
			setGenerated(
				lists.flat().map(({ o, t }) => objectDoc(o, t)),
			);
		}).catch(() => {
			if (request === objectLoadRequest.current) setObjectError(true);
		}).finally(() => {
			if (request === objectLoadRequest.current) setObjectsLoading(false);
		});
	}, []);

	useEffect(() => {
		loadObjectDocuments();
		return () => { objectLoadRequest.current += 1; };
	}, [loadObjectDocuments]);

	useEffect(() => {
		const read = () => {
			const request = sourceRequest();
			openedRetryLock.current = false;
			openedRetry.current = null;
			setObjectRequest(request);
			setOpeningObject(!!request);
			setObjectFailure("");
		};
		addEventListener("popstate", read);
		return () => removeEventListener("popstate", read);
	}, []);

	const revealObject = useRef<(opened: Doc) => void>(() => {});
	const revealDocument = useRef<(opened: Doc) => void>(() => {});
	useEffect(() => {
		if (!objectRequest) return;
		let active = true;
		setOpeningObject(true);
		getObject(objectRequest.type, objectRequest.pk).then((object) => {
			if (!active) return;
			setObjectFailure("");
			const opened = objectDoc(object);
			revealObject.current(opened);
			setOpenedObject(opened);
			setActiveId(opened.id);
			openedRetryLock.current = false;
			setOpeningObject(false);
		}).catch(() => {
			if (!active) return;
			openedRetryLock.current = false;
			setOpeningObject(false);
			setObjectFailure("Could not open the source object");
		});
		return () => { active = false; };
	}, [objectRequest]);

	const retryOpenedObject = (event: ReactMouseEvent<HTMLElement>) => {
		if (openingObject || openedRetryLock.current) return;
		openedRetryLock.current = true;
		openedRetry.current = document.activeElement === event.currentTarget ? event.currentTarget : null;
		setObjectRequest((request) => request && { ...request });
	};

	useEffect(() => {
		if (openingObject || objectFailure || !openedRetry.current) return;
		const retry = openedRetry.current;
		openedRetry.current = null;
		if (retry.isConnected || document.activeElement !== document.body) return;
		const target = readerHeadRef.current?.querySelector<HTMLElement>(".browser-reader-actions") ?? readerHeadRef.current?.querySelector<HTMLElement>("button:not([disabled]):not([aria-disabled=true])");
		target?.focus();
	}, [openingObject, objectFailure]);

	const savedSources = new Set((docs ?? []).map((d) => d.source).filter(Boolean));
	const generatedDocs = openedObject ? [openedObject, ...generated.filter((g) => g.source !== openedObject.source)] : generated;
	const all = [...(docs ?? []), ...generatedDocs.filter((g) => !savedSources.has(g.source))];
	const typeOf = (name: string) => types.find((t) => t.apiName === name);
	const kindOf = (d: Doc) => (d.source ? (typeOf(d.source.split("/")[0])?.displayName ?? "Object") : "Document");
	const needle = applied.keyword.trim().toLowerCase();
	const visible = all
		.filter((d) => !needle || d.title.toLowerCase().includes(needle) || ((applied.mode ?? "matches") === "matches" && d.body.toLowerCase().includes(needle)))
		.filter((d) => !applied.kinds.length || applied.kinds.includes(kindOf(d)));
	const sorted = sortBy === "title" ? [...visible].sort((a, b) => a.title.localeCompare(b.title)) : sortBy === "highlights" ? [...visible].sort((a, b) => b.annotations.length - a.annotations.length) : visible;
	const applyFilters = (next: typeof applied) => {
		exportContext.current += 1;
		setExportError("");
		copyAttempt.current += 1;
		setCopyError("");
		setApplied(next);
	};
	const hiddenByFilters = (candidate: Doc) => {
		const term = applied.keyword.trim().toLowerCase();
		const missesKeyword = !!term && !candidate.title.toLowerCase().includes(term) && !((applied.mode ?? "matches") === "matches" && candidate.body.toLowerCase().includes(term));
		return missesKeyword || (applied.kinds.length > 0 && !applied.kinds.includes(kindOf(candidate)));
	};
	const clearFilters = () => {
		setKeyword("");
		setKindFilter([]);
		applyFilters({ keyword: "", kinds: [] });
	};
	revealDocument.current = (opened) => {
		if (hiddenByFilters(opened)) clearFilters();
		setActiveId(opened.id);
	};
	revealObject.current = (opened) => {
		const requested = docs?.find((saved) => saved.source === opened.source) ?? opened;
		const hidden = (needle && !requested.title.toLowerCase().includes(needle) && !((applied.mode ?? "matches") === "matches" && requested.body.toLowerCase().includes(needle))) || (applied.kinds.length && !applied.kinds.includes(kindOf(requested)));
		if (hidden) clearFilters();
	};
	const run = () => applyFilters({ keyword, kinds: kindFilter, mode: matchMode });
	const selectDocument = (id: string) => {
		const params = new URLSearchParams(location.search);
		if (params.has("object")) {
			params.delete("object");
			const query = params.toString();
			history.replaceState(history.state, "", `${location.pathname}${query ? `?${query}` : ""}${location.hash}`);
		}
		setObjectRequest(undefined);
		setOpeningObject(false);
		setObjectFailure("");
		setDocumentFailure("");
		setDocumentMissing(false);
		setAwaitingDocument("");
		setActiveId(id);
		setTab("overview");
		setFocus("");
		setLinking("");
		setPending(undefined);
		setWriteError("");
		setStatus("");
	};
	const openedSaved = activeId.startsWith("obj:") ? docs?.find((d) => d.source === activeId.slice(4)) : undefined;
	const doc = openingObject || objectFailure || awaitingDocument || documentFailure ? undefined : sorted.find((d) => d.id === activeId) ?? openedSaved ?? sorted[0];
	const focusedRow = useRef<{ element: HTMLElement; index: number } | null>(null);
	const visibleKey = sorted.map((d) => d.id).join("\n");
	useEffect(() => {
		const results = resultsRef.current;
		if (!results) return;
		const track = (event: FocusEvent) => {
			const row = event.target instanceof HTMLElement && event.target.classList.contains("gx-br-result") ? event.target : null;
			focusedRow.current = row ? { element: row, index: [...results.querySelectorAll(".gx-br-result")].indexOf(row) } : null;
		};
		results.addEventListener("focusin", track);
		return () => results.removeEventListener("focusin", track);
	}, []);
	useEffect(() => {
		void visibleKey;
		const last = focusedRow.current;
		if (!last || last.element.isConnected || document.activeElement !== document.body) return;
		focusedRow.current = null;
		const rows = [...(resultsRef.current?.querySelectorAll<HTMLElement>(".gx-br-result") ?? [])];
		const fallback = readerRef.current?.querySelector<HTMLElement>(".bp6-non-ideal-state button") ?? keywordRef.current;
		(rows[Math.min(last.index, rows.length - 1)] ?? fallback)?.focus();
	}, [visibleKey]);
	const currentReader = useRef(doc?.id);
	currentReader.current = doc?.id;
	useArtifactTitle(doc?.title ?? "Browser");
	const profile = useObjectProfile(doc?.source);
	const find = usePeople([doc?.owner, doc?.updatedBy, ...(doc?.annotations ?? []).map((a) => a.by)]);


	const persist = async (next: Doc) => {
		if (readOnly) return;
		const readerAtStart = currentReader.current;
		const generation = navigationGeneration.current;
		const renameAtStart = next.savedId ? renames.current.get(next.savedId) : undefined;
		const body = { body: next.body, source: next.source, annotations: next.annotations };
		const result = next.savedId ? await saved.update("documents", next.savedId, body) : await saved.create("documents", { ...body, title: next.title });
		const rename = next.savedId ? renames.current.get(next.savedId) : undefined;
		const stored = toDoc(rename && rename !== renameAtStart ? { ...result, title: rename.title } : result);
		libraryChanges.current?.set(stored.id, stored);
		setDocs((list) => (list?.some((d) => d.savedId === stored.savedId) ? list.map((d) => (d.savedId === stored.savedId ? stored : d)) : [...(list ?? []), stored]));
		if (currentReader.current === readerAtStart && generation === navigationGeneration.current) {
			setActiveId(stored.id);
			setStatus(`Saved ${new Date(result.updatedAt).toLocaleTimeString()}`);
		}
		return stored;
	};
	const refocusAfterFailure = (reader: string, target: () => HTMLElement | null | undefined) => {
		const restore = () => {
			const active = document.activeElement;
			if (currentReader.current !== reader) return;
			if (active && active !== document.body && !active.closest(".gx-br-reader-menu")) return;
			target()?.focus();
		};
		requestAnimationFrame(restore);
		setTimeout(restore, 350);
	};
	useEffect(() => {
		const activationStarts = new Map<string, EventTarget | null>();
		const suppressInheritedActivation = (event: KeyboardEvent) => {
			const target = event.target;
			if (!target || activationStarts.get(event.key) === target) return;
			if (![sortTrigger.current, bulkActionsRef.current, typeTrigger.current, readerActionsTrigger.current].some((trigger) => trigger === target)) return;
			event.preventDefault();
			event.stopPropagation();
		};
		const down = (event: KeyboardEvent) => {
			if (event.key !== "Enter" && event.key !== " ") return;
			if (event.repeat) {
				suppressInheritedActivation(event);
				return;
			}
			activationStarts.set(event.key, event.target);
			if (!(event.target instanceof Element)) return;
			if (event.target.closest(".bp6-overlay") || (event.target instanceof HTMLElement && event.target.getAttribute("aria-expanded") === "true")) heldKey.current = event.key;
		};
		const up = (event: KeyboardEvent) => {
			if (event.key === "Enter" || event.key === " ") {
				suppressInheritedActivation(event);
				activationStarts.delete(event.key);
			}
			if (event.key === readerOpenKey.current) {
				readerOpenKey.current = "";
				setTimeout(() => { if (!readerOpenKey.current) readerSwallowClick.current = false; }, 0);
			}
			if (event.key !== heldKey.current) return;
			setTimeout(() => { if (heldKey.current === event.key) heldKey.current = ""; }, 0);
		};
		const clear = () => { activationStarts.clear(); heldKey.current = ""; readerOpenKey.current = ""; readerSwallowClick.current = false; };
		document.addEventListener("keydown", down, true);
		document.addEventListener("keyup", up, true);
		addEventListener("blur", clear);
		return () => {
			document.removeEventListener("keydown", down, true);
			document.removeEventListener("keyup", up, true);
			removeEventListener("blur", clear);
		};
	}, []);
	const saveDoc = async () => {
		if (readOnly || !doc || writeLock.current) return;
		writeLock.current = true;
		setWritePending(true);
		setWriteError("");
		try {
			await persist(doc);
		} catch {
			if (currentReader.current !== doc.id) return;
			setWriteError("Could not save the document. Try Save again.");
			refocusAfterFailure(doc.id, () => readerActionsTrigger.current);
		} finally {
			writeLock.current = false;
			setWritePending(false);
		}
	};
	useCommands({ save: saveDoc, new: () => { if (readOnly) return; createOpener.current = null; setCreating(true); } });
	const artifact = useArtifactFile(
		"documents",
		doc?.savedId,
		(item) => {
			setAwaitingDocument("");
			documentReloadLock.current = false;
			setDocumentReloading(false);
			setDocumentFailure("");
			setDocumentMissing(false);
			const opened = toDoc(item);
			setDocs((list) => (list?.some((d) => d.savedId === opened.savedId) ? list : [...(list ?? []), opened]));
			revealDocument.current(opened);
		},
		(title) => {
			if (!doc?.savedId) return;
			renames.current.set(doc.savedId, { title });
			setDocs((list) => list?.map((d) => (d.id === doc.id ? { ...d, title } : d)));
		},
		(error) => {
			documentReloadLock.current = false;
			setDocumentReloading(false);
			setAwaitingDocument("");
			if (error instanceof Error && error.message.startsWith("404 ")) {
				setDocumentFailure("");
				setDocumentMissing(true);
				return;
			}
			setDocumentFailure(new URLSearchParams(location.search).get("document") ?? "");
		},
	);
	useEffect(() => {
		const read = () => {
			navigationGeneration.current += 1;
			const params = new URLSearchParams(location.search);
			const wanted = params.get("document") ?? "";
			setDocumentFailure("");
			setDocumentMissing(false);
			setAwaitingDocument(wanted);
			if (!wanted && !params.has("object")) setActiveId("");
			hideContextMenu();
			copyAttempt.current += 1;
			setCopyError("");
			setTypeMenuOpen(false);
			setSortOpen(false);
			setBulkOpen(false);
			setReaderActionsOpen(false);
			setLinking("");
			if (!createLock.current) {
				setCreating(false);
				setCreateError("");
			}
			if (!writeLock.current) {
				setDeleting(undefined);
				setDeleteError("");
			}
			setListMode("");
			setDossierSource("");
		};
		addEventListener("popstate", read);
		return () => removeEventListener("popstate", read);
	}, []);
	useEffect(() => {
		if (!awaitingDocument) return;
		const listed = docs?.find((d) => d.savedId === awaitingDocument);
		if (!listed) return;
		setAwaitingDocument("");
		revealDocument.current(listed);
	}, [awaitingDocument, docs]);
	const retryRequestedDocument = (event: ReactMouseEvent<HTMLElement>) => {
		if (documentReloadLock.current) return;
		documentReloadLock.current = true;
		documentRequestRetry.current = document.activeElement === event.currentTarget ? event.currentTarget : null;
		setDocumentReloading(true);
		artifact.reload();
	};

	useEffect(() => {
		if (documentReloading || documentFailure || !documentRequestRetry.current) return;
		const retry = documentRequestRetry.current;
		documentRequestRetry.current = null;
		if (retry.isConnected || document.activeElement !== document.body) return;
		const target = readerHeadRef.current?.querySelector<HTMLElement>(".browser-reader-actions") ?? keywordRef.current;
		target?.focus();
	}, [documentReloading, documentFailure]);

	useEffect(() => {
		const read = () => {
			const selection = getSelection();
			const root = bodyRef.current;
			if (!selection || selection.isCollapsed || !root || !root.contains(selection.anchorNode) || !root.contains(selection.focusNode)) {
				setPending(undefined);
				return;
			}
			const range = selection.getRangeAt(0);
			const before = document.createRange();
			before.setStart(root, 0);
			before.setEnd(range.startContainer, range.startOffset);
			const start = before.toString().length;
			const text = range.toString();
			const end = start + text.length;
			setPending(text.trim() ? { start, end, text } : undefined);
		};
		document.addEventListener("mouseup", read);
		document.addEventListener("keyup", read);
		return () => {
			document.removeEventListener("mouseup", read);
			document.removeEventListener("keyup", read);
		};
	}, []);

	const currentDoc = useRef<string>();
	useEffect(() => {
		if (currentDoc.current === doc?.id) return;
		currentDoc.current = doc?.id;
		const selection = getSelection();
		if (bodyRef.current?.contains(selection?.anchorNode ?? null)) selection?.removeAllRanges();
		setPending(undefined);
		setFocus("");
		setLinking("");
	}, [doc]);

	const tagMenu = useRef<(event: MouseEvent) => void>(() => undefined);
	tagMenu.current = (event) => {
		const root = bodyRef.current;
		const selection = getSelection();
		if (readOnly || !pending || writePending || !root || !(event.target instanceof Node) || !root.contains(event.target) || !selection || selection.isCollapsed || !root.contains(selection.anchorNode) || !root.contains(selection.focusNode)) return;
		const { clientX: x, clientY: y } = event;
		if (![...selection.getRangeAt(0).getClientRects()].some(({ left, right, top, bottom }) => x >= left && x < right && y >= top && y < bottom)) return;
		event.preventDefault();
		showContextMenu({ content: <Menu><MenuItem icon="highlight" text="Tag selection" label="T" onClick={highlight} /></Menu>, isDarkTheme: true, popoverClassName: "gx-br-result-menu", targetOffset: { left: event.clientX, top: event.clientY } });
	};
	useEffect(() => {
		const listener = (event: MouseEvent) => tagMenu.current(event);
		document.addEventListener("contextmenu", listener);
		return () => document.removeEventListener("contextmenu", listener);
	}, []);

	const highlight = async () => {
		if (readOnly) return;
		if (!doc || !pending || writeLock.current) return;
		if (doc.annotations.some((a) => pending.start < a.end && pending.end > a.start)) {
			setStatus("That text overlaps an existing tag");
			return;
		}
		const annotation = { id: crypto.randomUUID(), ...pending, links: [] };
		getSelection()?.removeAllRanges();
		setPending(undefined);
		writeLock.current = true;
		setWritePending(true);
		setWriteError("");
		try {
			const stored = await persist({ ...doc, annotations: [...doc.annotations, annotation].sort((a, b) => a.start - b.start) });
			if (currentReader.current === doc.id || currentReader.current === stored.id) {
				currentDoc.current = stored.id;
				setFocus(annotation.id);
				setLinking(annotation.id);
				if (tab === "document") setTab("tags");
			}
		} catch {
			if (currentReader.current !== doc.id) return;
			setWriteError("Could not tag the document. Select the text and try again.");
			refocusAfterFailure(doc.id, () => readerActionsTrigger.current);
		} finally {
			writeLock.current = false;
			setWritePending(false);
		}
	};

	useEffect(() => {
		if (readOnly) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
			if (e.key === "Escape" && pending && !(e.target instanceof HTMLElement && e.target.closest("input, textarea, select, [role=menu], [role=combobox], [role=dialog], .bp6-overlay"))) {
				getSelection()?.removeAllRanges();
				setPending(undefined);
				return;
			}
			if (e.key.toLowerCase() !== "t" || e.metaKey || e.ctrlKey || e.altKey || e.repeat || !pending) return;
			if (!(e.target instanceof HTMLElement) || e.target.isContentEditable || e.target.closest("input, textarea, select, button, a, [role=tab], [role=button], [role=menuitem], [role=combobox], [role=dialog]")) return;
			e.preventDefault();
			highlight();
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	});

	const updateAnnotation = async (id: string, change: (a: Annotation) => Annotation | undefined, refocus: { done: string[]; failed: string[] } = { done: [], failed: [] }) => {
		if (!doc || writeLock.current) return;
		const annotations = doc.annotations.map((a) => (a.id === id ? change(a) : a)).filter((a): a is Annotation => !!a);
		const active = document.activeElement;
		const note = active instanceof HTMLElement ? active.closest<HTMLElement>(".gx-br-note") : null;
		const trigger = active instanceof HTMLElement && active.closest(".gx-br-note-actions") ? active : undefined;
		const label = trigger?.getAttribute("aria-label") ?? (trigger ? "Tag object" : "");
		writeLock.current = true;
		setWritePending(true);
		setWriteError("");
		let ok = false;
		try {
			await persist({ ...doc, annotations });
			ok = true;
		} catch {
			if (currentReader.current === doc.id) setWriteError("Could not update the annotation. Try again.");
		} finally {
			writeLock.current = false;
			setWritePending(false);
		}
		const selectors = ok ? refocus.done : refocus.failed;
		if (!selectors.length && !trigger) return;
		const restore = () => {
			if (currentReader.current !== doc.id) return;
			const active = document.activeElement;
			if (active && active !== document.body && active.isConnected && !active.hasAttribute("disabled")) return;
			for (const selector of selectors) {
				const target = readerRef.current?.querySelector<HTMLElement>(selector);
				if (!target || target.hasAttribute("disabled")) continue;
				target.focus();
				if (document.activeElement === target) return;
			}
			if (!trigger) return;
			if (trigger.isConnected && !trigger.hasAttribute("disabled")) return trigger.focus();
			const notes = readerRef.current?.querySelector<HTMLElement>(".gx-br-notes");
			const sibling = note?.isConnected ? note : notes?.querySelector<HTMLElement>(".gx-br-note");
			const target = sibling?.querySelector<HTMLElement>(`[aria-label="${label}"]:not([disabled])`) ?? sibling?.querySelector<HTMLElement>(".gx-br-note-actions button:not([disabled])") ?? notes?.querySelector<HTMLElement>(".gx-br-note-actions button:not([disabled])");
			(target ?? readerRef.current?.querySelector<HTMLElement>(".browser-reader-actions"))?.focus();
		};
		requestAnimationFrame(() => requestAnimationFrame(restore));
		setTimeout(restore, 350);
	};

	const createDoc = async () => {
		if (readOnly || !draft.title.trim() || createLock.current) return;
		createLock.current = true;
		const generation = navigationGeneration.current;
		setCreatePending(true);
		setCreateError("");
		try {
			const stored = await persist({ id: "", title: draft.title.trim(), body: draft.body, annotations: [] });
			if (generation !== navigationGeneration.current) {
				setCreating(false);
				setDraft({ title: "", body: "" });
				return;
			}
			const term = applied.keyword.trim().toLowerCase();
			const hidden = (term && !stored.title.toLowerCase().includes(term) && !((applied.mode ?? "matches") === "matches" && stored.body.toLowerCase().includes(term))) || (applied.kinds.length && !applied.kinds.includes(kindOf(stored)));
			if (hidden) clearFilters();
			setActiveId(stored.id);
			setCreating(false);
			setDraft({ title: "", body: "" });
		} catch {
			if (generation !== navigationGeneration.current) {
				setCreating(false);
				return;
			}
			setCreateError("Could not create the document. Try again.");
		} finally {
			createLock.current = false;
			setCreatePending(false);
		}

	};

	const removeDoc = async () => {
		if (!deleting?.savedId || writeLock.current) return;
		deletedFocus.current = !!document.activeElement?.closest(".gx-br-delete-dialog");
		writeLock.current = true;
		setWritePending(true);
		setDeleteError("");
		try {
			await saved.remove("documents", deleting.savedId);
			libraryChanges.current?.set(deleting.savedId, null);
			setDocs((list) => (list ?? []).filter((d) => d.savedId !== deleting.savedId));
			setActiveId((current) => current === deleting.id ? "" : current);
			setDeleting(undefined);
		} catch {
			const retryFocus = deletedFocus.current;
			deletedFocus.current = false;
			setDeleteError("Could not delete the document. Try again.");
			if (retryFocus) {
				requestAnimationFrame(() => requestAnimationFrame(() => {
					const active = document.activeElement;
					const lost = !active || active === document.body || (active instanceof Element && active.classList.contains("bp6-overlay-start-focus-trap"));
					if (!lost) return;
					document.querySelector<HTMLElement>(".gx-br-delete-dialog .bp6-intent-danger:not([disabled])")?.focus();
				}));
			}
		} finally {
			writeLock.current = false;
			setWritePending(false);
		}
	};

	const segments = () => {
		if (!doc) return [];
		const parts: { at: number; text: string; annotation?: Annotation }[] = [];
		let cursor = 0;
		for (const a of doc.annotations) {
			if (a.start > cursor) parts.push({ at: cursor, text: doc.body.slice(cursor, a.start) });
			parts.push({ at: a.start, text: doc.body.slice(a.start, a.end), annotation: a });
			cursor = a.end;
		}
		parts.push({ at: cursor, text: doc.body.slice(cursor) });
		return parts;
	};

	const linked = (doc?.annotations ?? []).flatMap((a) => a.links);
	const uniqueLinks = linked.filter((l, i) => linked.findIndex((x) => x.type === l.type && x.pk === l.pk) === i);

	const kinds = [...new Set(all.map(kindOf))];
	const hasKinds = kinds.length > 0;
	useEffect(() => {
		if (!typeMenuOpen || !hasKinds) return;
		const frame = requestAnimationFrame(() => {
			const active = document.activeElement;
			if (!(active instanceof Element) || !active.classList.contains("bp6-overlay-start-focus-trap")) return;
			document.querySelector<HTMLElement>('.gx-br-type-menu [role="menuitemcheckbox"]')?.focus();
		});
		return () => cancelAnimationFrame(frame);
	}, [typeMenuOpen, hasKinds]);
	const groups = [...new Set(uniqueLinks.map((l) => l.type))];
	const mark = (text: string) => {
		const term = applied.keyword.trim();
		const at = term ? text.toLowerCase().indexOf(term.toLowerCase()) : -1;
		if (at < 0) return text;
		return (
			<>
				{text.slice(0, at)}
				<span className="gx-br-hit">{text.slice(at, at + term.length)}</span>
				{text.slice(at + term.length)}
			</>
		);
	};
	const hits = (text: string) => {
		const term = (applied.mode ?? "matches") === "matches" ? applied.keyword.trim() : "";
		if (!term) return text;
		const lower = text.toLowerCase();
		const needle = term.toLowerCase();
		const out: ReactNode[] = [];
		let cursor = 0;
		for (let at = lower.indexOf(needle); at >= 0; at = lower.indexOf(needle, at + needle.length)) {
			if (at > cursor) out.push(text.slice(cursor, at));
			out.push(
				<span key={at} className="gx-br-hit gx-br-body-hit">
					{text.slice(at, at + needle.length)}
				</span>,
			);
			cursor = at + needle.length;
		}
		if (!out.length) return text;
		out.push(text.slice(cursor));
		return out;
	};
	const docVisual = (d?: Doc) => {
		const t = d?.source ? typeOf(d.source.split("/")[0]) : undefined;
		return t ? visualOf(t.apiName, t) : { icon: "document" as const, color: "#8F99A8" };
	};
	const head = docVisual(doc);
	const propsOf = (d: Doc) => {
		const source = d.source ? generated.find((item) => item.source === d.source && item.body === d.body) : undefined;
		const preview = documentPreview(d.body, d.preview ?? source?.preview, !!d.source);
		const term = (applied.mode ?? "matches") === "matches" ? applied.keyword.trim().toLowerCase() : "";
		if (!term || d.source || d.title.toLowerCase().includes(term) || preview.some(([, v]) => v.toLowerCase().includes(term))) return preview;
		const excerpt = hitExcerpt(d.body, term);
		return excerpt ? [["Text", excerpt] as [string, string]] : preview;
	};

	const resultHref = (d: Doc) => (d.savedId ? `/workspace/browser?document=${encodeURIComponent(d.savedId)}` : d.source ? `/workspace/browser?object=${encodeURIComponent(d.source)}` : undefined);
	const resultMenu = (d: Doc) => {
		const href = resultHref(d);
		const slash = d.source?.indexOf("/") ?? -1;
		const object = d.source && slash > 0 && slash < d.source.length - 1 ? { __apiName: d.source.slice(0, slash), __primaryKey: d.source.slice(slash + 1) } : undefined;
		const onMenuKey = (event: ReactKeyboardEvent<HTMLUListElement>) => {
			if (event.defaultPrevented || composingKey(event)) return;
			if (event.key === "Escape") {
				event.preventDefault();
				event.stopPropagation();
				hideContextMenu();
				dossierOpener.current?.focus();
				return;
			}
			if (event.key === "Tab") {
				event.preventDefault();
				const row = dossierOpener.current;
				hideContextMenu();
				if (!row?.isConnected) return;
				const rows = [...(row.parentElement?.querySelectorAll<HTMLElement>(".gx-br-result") ?? [])];
				const at = rows.indexOf(row);
				const next = event.shiftKey ? rows[at - 1] : rows[at + 1];
				(next ?? row).focus();
				return;
			}
			if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
			const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[role=menuitem]:not([aria-disabled=true])")];
			if (!items.length) return;
			const current = items.indexOf(document.activeElement as HTMLElement);
			const next = event.key === "Home" ? 0 : event.key === "End" || (event.key === "ArrowUp" && current < 0) ? items.length - 1 : (current + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length;
			event.preventDefault();
			items[next]?.focus();
		};
		return (
			<Menu tabIndex={-1} ulRef={(element) => {
				if (!element || element.contains(document.activeElement)) return;
				(resultMenuKeyboard.current ? element.querySelector<HTMLElement>("[role=menuitem]") : element)?.focus({ preventScroll: true });
			}} onKeyDown={onMenuKey}>
				{href && <MenuItem text="Open in new tab" href={href} target="_blank" rel="noopener" />}
				{href && <MenuItem text="Open in new window" onClick={() => window.open(href, "_blank", "popup,noopener")} />}
				<MenuItem text="Search using title" onClick={() => {
					setKeyword(d.title);
					applyFilters({ ...applied, keyword: d.title });
					selectDocument(d.id);
				}} />
				{object && <MenuDivider />}
				{object && <MenuItem className="gx-br-result-link" icon="document" text="Add to dossier" labelElement={<IconFor name="caret-right" size={12} />} onClick={() => setDossierSource(d.source ?? "")} />}
				{object && <MenuItem className="gx-br-result-link" icon="graph" text="Add to graph" labelElement={<IconFor name="caret-right" size={12} />} onClick={() => sendTo("graph", [object])} />}
				{href && <MenuItem text="Copy link" onClick={async () => {
					const attempt = ++copyAttempt.current;
					setCopyError("");
					try {
						await navigator.clipboard.writeText(new URL(href, location.origin).href);
					} catch {
						if (attempt !== copyAttempt.current) return;
						setCopyError("Could not copy the link");
					}
				}} />}
			</Menu>
		);
	};
	const openDoc = (item: Doc) => {
		const url = resultHref(item);
		if (url) open(url, "_blank", "noopener");
	};
	const downloadResults = async () => {
		if (!sorted.length || exportLock.current) return;
		exportLock.current = true;
		const context = exportContext.current;
		setExportPending(true);
		setExportError("");
		try {
			const response = await fetch("/gotham/api/browser/export/docx", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ documents: exportDocuments(sorted) }) });
			if (!response.ok) throw new Error("Export failed");
			const blob = await response.blob();
			if (!currentExport(context, exportContext.current)) return;
			const link = document.createElement("a");
			link.href = URL.createObjectURL(blob);
			link.download = `browser-results-${Math.min(sorted.length, 10_000)}.docx`;
			link.click();
			URL.revokeObjectURL(link.href);
		} catch {
			if (currentExport(context, exportContext.current)) setExportError("Could not export results. Try again.");
		} finally {
			exportLock.current = false;
			setExportPending(false);
		}
	};
	const mapObjects = sorted.slice(0, 10_000).flatMap(({ source }) => {
		const slash = source?.indexOf("/") ?? -1;
		if (!source || slash < 1 || slash === source.length - 1) return [];
		return [{ __apiName: source.slice(0, slash), __primaryKey: source.slice(slash + 1) }];
	});
	const objectCount = `${sorted.length} ${sorted.length === 1 ? "object" : "objects"}`;
	const navigateMenu = (event: ReactKeyboardEvent<HTMLElement>) => {
		if (event.defaultPrevented || composingKey(event) || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
		const items = [...event.currentTarget.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([aria-disabled="true"])')];
		if (!items.length) return;
		event.preventDefault();
		const current = items.indexOf(document.activeElement as HTMLElement);
		const index = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : event.key === "ArrowDown" ? (current + 1 + items.length) % items.length : (current - 1 + items.length) % items.length;
		items[index].focus();
	};
	const bulkActions = (
		<Menu onClickCapture={(event) => { if (!bulkOpen) { event.preventDefault(); event.stopPropagation(); } }} onKeyDownCapture={(event) => { if (event.defaultPrevented || composingKey(event)) return; if (bulkOpen && event.key === "Tab") { bulkEscape.current = false; bulkExitTab.current = false; bulkActionsRef.current?.focus(); setBulkOpen(false); return; } if (bulkOpen) return; if (event.key === "Tab" && bulkEscape.current) { bulkExitTab.current = true; bulkActionsRef.current?.focus(); return; } if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.stopPropagation(); } }} onKeyDown={navigateMenu}>
			<MenuDivider title="For all results (up to 10,000)" />
			<MenuItem icon="document-open" text="Open all objects in new tab" disabled={!sorted.length} onClick={() => sorted.slice(0, 10_000).forEach(openDoc)} />
			<MenuItem icon="globe-network" text="Add all objects to map" disabled={!mapObjects.length} onClick={() => sendTo("gaia", mapObjects)} />
			<MenuItem icon="add-to-artifact" text="Add all objects to new list" disabled={!sorted.length} onClick={() => setListMode("new")} />
			<MenuDivider title={`For current results (${sorted.length})`} />
			<MenuItem icon="add" text={`Add ${objectCount} to list`} disabled={!sorted.length} onClick={() => setListMode("existing")} />
			<MenuItem icon="remove" text="Remove from list" disabled={!sorted.length} onClick={() => setListMode("remove")} />
			<MenuItem icon="download" text={`Download ${objectCount} as .docx`} disabled={!sorted.length || exportPending} onClick={downloadResults} />
		</Menu>
	);

	const actions = (
		<Menu ulRef={(element) => { if (element && readerActionsOpen && document.activeElement === readerActionsTrigger.current) element.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')?.focus(); }} onClickCapture={(event) => { if (!readerActionsOpen) { event.preventDefault(); event.stopPropagation(); } }} onKeyDownCapture={(event) => { if (event.defaultPrevented || composingKey(event)) return; if (readerActionsOpen && event.key === "Tab") { readerActionsReturn.current = false; readerExitTab.current = false; readerActionsTrigger.current?.focus(); setReaderActionsOpen(false); return; } if (readerActionsOpen) return; if (event.key === "Tab" && readerActionsReturn.current) { readerExitTab.current = true; readerActionsTrigger.current?.focus(); return; } if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.stopPropagation(); } }} onKeyDown={navigateMenu}>
			<MenuItem icon="add" text="New document" onClick={() => { createOpener.current = readerActionsTrigger.current; setCreating(true); }} />
			<MenuItem icon="highlight" text="Highlight selection" label="T" disabled={!pending || writePending} onClick={highlight} />
			{doc?.source && <MenuItem icon="document-open" text="Open source object" onClick={() => navigate(`/workspace/dossier?${new URLSearchParams({ object: doc.source })}`)} />}
			<MenuItem icon="floppy-disk" text="Save" disabled={!doc || writePending} onClick={saveDoc} />
			<MenuItem icon="trash" text="Delete document" intent="danger" disabled={!doc?.savedId || writePending} onClick={() => { setDeleteError(""); setDeleting(doc); }} />
		</Menu>
	);

	const openObject = (event: ReactMouseEvent, l: Link) => {
		const url = `/workspace/dossier?object=${l.type}/${encodeURIComponent(l.pk)}`;
		if (event.ctrlKey || event.metaKey) {
			open(url, "_blank", "noopener");
			return;
		}
		navigate(url);
	};

	const linkRows = (limit?: number) =>
		groups.map((g) => {
			const t = typeOf(g);
			const v = visualOf(t?.apiName, t);
			const items = uniqueLinks.filter((l) => l.type === g);
			const open = !closed.has(g);
			const heading = `${t?.pluralDisplayName ?? t?.displayName ?? g} (${items.length})`;
			return (
				<div key={g} className="gx-br-group">
					<Button variant="minimal" size="small" className="gx-br-group-head" title={heading} aria-expanded={open} icon={open ? "chevron-down" : "chevron-right"} onClick={() => setClosed((c) => (c.has(g) ? new Set([...c].filter((x) => x !== g)) : new Set([...c, g])))}>
						{heading}
					</Button>
					{open && (
						<div className={`gx-br-grid${items.some((l) => l.title.length > 32) ? " gx-br-grid-wide" : ""}`}>
							{items.slice(0, limit).map((l) => (
								<Button key={l.pk} variant="minimal" size="small" className="gx-br-objlink" title={l.title} draggable onDragStart={(event) => { event.dataTransfer.effectAllowed = "copyLink"; event.dataTransfer.setData("text/uri-list", new URL(`/workspace/dossier?${new URLSearchParams({ object: `${l.type}/${l.pk}` })}`, location.origin).href); event.dataTransfer.setData("text/plain", l.title); }} icon={<IconFor name={v.icon} color={v.color} />} text={l.title} onMouseDown={(event) => { if (event.button === 1) event.preventDefault(); }} onAuxClick={(event) => { if (event.button !== 1) return; event.preventDefault(); window.open(`/workspace/dossier?object=${l.type}/${encodeURIComponent(l.pk)}`, "_blank", "noopener"); }} onClick={(event) => openObject(event, l)} />
							))}
						</div>
					)}
				</div>
			);
		});

	const openTag = (id: string) => {
		setFocus(id);
		if (tab === "document") setTab("tags");
		requestAnimationFrame(() => document.getElementById(`browser-tag-${id}`)?.focus());
	};

	const quotePress = useRef("");
	const revealPassage = (id: string) => {
		setFocus(id);
		if (tab === "tags") setTab("document");
		requestAnimationFrame(() => {
			const mark = document.getElementById(`browser-mark-${id}`);
			mark?.scrollIntoView({ block: "nearest" });
			mark?.focus();
		});
	};

	const closeObjectPicker = (id: string) => {
		setLinking("");
		openTag(id);
	};

	const deleteRefocus = (id: string) => {
		const list = doc?.annotations ?? [];
		const at = list.findIndex((a) => a.id === id);
		const neighbours = [list[at + 1], list[at - 1]].filter((a): a is Annotation => !!a).map((a) => `#browser-tag-${a.id}`);
		return { done: [...neighbours, '.gx-br-tabs [role="tab"][aria-selected="true"]'], failed: [`#browser-delete-${id}`] };
	};

	const keepTagRemoveKey = (event: ReactKeyboardEvent<HTMLElement>) => {
		if ((event.key === "Enter" || event.key === " ") && event.target instanceof Element && event.target.closest(".gx-br-tags .bp6-tag-remove")) event.stopPropagation();
	};

	const annotationList = (
		<div className="gx-br-notes" onKeyDownCapture={keepTagRemoveKey} onKeyUpCapture={keepTagRemoveKey}>
			{!doc?.annotations.length && <div className="gx-br-empty">{readOnly ? "No tags yet." : "Select text in the document and press T to tag it."}</div>}
			{doc?.annotations.map((a) => (
				<div key={a.id} className={`gx-br-note${focus === a.id ? " gx-active" : ""}`}>
					<Button id={`browser-tag-${a.id}`} variant="minimal" className="gx-br-quote" onPointerDown={() => { quotePress.current = a.id; }} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") quotePress.current = a.id; }} onClick={() => { if (quotePress.current !== a.id) return; quotePress.current = ""; revealPassage(a.id); }}>
						{a.text}
					</Button>
					{a.by && (
						<span className="gx-br-by">
							<PersonAvatar person={find(a.by)} fallback={a.by} size={16} />
							<span title={find(a.by)?.displayName ?? "Unknown user"}>{find(a.by)?.displayName ?? "Unknown user"}</span>
						</span>
					)}
					<div className="gx-br-tags">
						{a.links.map((l) => (
							<Tag key={`${l.type}/${l.pk}`} minimal interactive draggable onDragStart={(event) => {
								event.dataTransfer.effectAllowed = "copyLink";
								event.dataTransfer.setData("text/uri-list", new URL(`/workspace/dossier?${new URLSearchParams({ object: `${l.type}/${l.pk}` })}`, location.origin).href);
								event.dataTransfer.setData("text/plain", l.title);
							}} onRemove={readOnly ? undefined : (event) => {
								event.stopPropagation();
								updateAnnotation(a.id, (x) => ({ ...x, links: x.links.filter((y) => y !== l) }), { done: [`#browser-tag-${a.id}`], failed: [`#browser-tag-${a.id}`] });
							}} onMouseDown={(event) => { if (event.button === 1) event.preventDefault(); }} onAuxClick={(event) => { if (event.button !== 1) return; event.preventDefault(); window.open(`/workspace/dossier?object=${l.type}/${encodeURIComponent(l.pk)}`, "_blank", "noopener"); }} onClick={(event) => openObject(event, l)}>
								{l.title}
							</Tag>
						))}
					</div>
					<div className="gx-br-note-actions">
						{linking === a.id ? (
							<BrowserObjectSearch
								onCancel={() => closeObjectPicker(a.id)}
								onPick={(o: Obj) => {
									if (writePending) return;
									closeObjectPicker(a.id);
									updateAnnotation(a.id, (x) => ({ ...x, links: [...x.links.filter((y) => !(y.type === o.__apiName && y.pk === String(o.__primaryKey))), { type: o.__apiName, pk: String(o.__primaryKey), title: titleOf(o, typeOf(o.__apiName)) }] }));
								}}
							/>
						) : (
							!readOnly && <Button aria-disabled={writePending || undefined} size="small" variant="minimal" icon="tag" text="Tag object" onClick={() => { if (!writePending) setLinking(a.id); }} />
						)}
						{!readOnly && (
							<Tooltip content={linking === a.id ? "Cancel tagging" : "Delete annotation"} compact placement="bottom" hoverOpenDelay={400} openOnTargetFocus={false} className="gx-br-tip" popoverClassName="gx-br-tooltip">
								<Button id={`browser-delete-${a.id}`} aria-disabled={writePending || undefined} size="small" variant="minimal" icon={linking === a.id ? "cross" : "trash"} aria-label={linking === a.id ? "Cancel tagging" : "Delete annotation"} onClick={() => { if (writePending) return; if (linking === a.id) closeObjectPicker(a.id); else updateAnnotation(a.id, () => undefined, deleteRefocus(a.id)); }} />
							</Tooltip>
						)}
					</div>
				</div>
			))}
		</div>
	);

	const openProfileLink = (target: { type: string; pk: string }, event: { button: number; ctrlKey: boolean; metaKey: boolean }) => {
		const url = `/workspace/browser?${new URLSearchParams({ object: `${target.type}/${target.pk}` })}`;
		if (event.button === 1 || event.ctrlKey || event.metaKey) {
			open(url, "_blank", "noopener");
			return;
		}
		navigate(url);
	};
	const profileTab = !profile ? (tab === "overview" || tab === "document" || tab === "links" || tab === "tags" ? tab : "overview") : tab === "media" && !profile.media.length ? "overview" : tab;
	const taggedLinksCard = (
		<div className="gx-br-card">
			<div className="gx-br-card-head">
				<IconFor name="tag" color="#8abbff" />
				<span className="gx-br-card-title" title="Tagged objects">Tagged objects</span>
			</div>
			<div className="gx-br-card-body">
				{!uniqueLinks.length && <div className="gx-br-empty">No tagged objects yet.</div>}
				{linkRows()}
			</div>
		</div>
	);
	const tagsCard = (
		<div className="gx-br-card">
			<div className="gx-br-card-head">
				<IconFor name="tag" color="#8abbff" />
				<span className="gx-br-card-title">Tags</span>
			</div>
			{annotationList}
		</div>
	);

	const documentCard = doc && (
		<div className="gx-br-card gx-br-doccard">
			<div className="gx-br-card-head">
				<IconFor name="document" color="#8abbff" />
				<span className="gx-br-card-title" title="Document">Document</span>
				<span className="gx-toolbar-spacer" />
				{doc.updatedBy && !status && <span className="gx-br-status" title={`Edited by ${find(doc.updatedBy)?.displayName ?? "unknown user"}`}>Edited by {find(doc.updatedBy)?.displayName ?? "unknown user"}</span>}
				{status && <span className="gx-br-status" role="status" title={status}>{status}</span>}
				{!readOnly && <Button size="small" variant="minimal" icon="highlight" text="Tag" disabled={!pending || writePending} onClick={highlight} />}
			</div>
			<div className="gx-br-body" ref={bodyRef}>
				{segments().map((s) =>
					s.annotation ? (
						<a key={s.annotation.id} id={`browser-mark-${s.annotation.id}`} href={`#browser-tag-${s.annotation.id}`} className={`gx-br-mark${focus === s.annotation.id ? " gx-active" : ""}`} onClick={(e) => {
							e.preventDefault();
							if (!getSelection()?.isCollapsed || !s.annotation) return;
							openTag(s.annotation.id);
						}}>
							{hits(s.text)}
						</a>
					) : (
						<span key={s.at}>{hits(s.text)}</span>
					),
				)}
			</div>
		</div>
	);

	const viewAll = (target: "links" | "properties") => {
		readerRef.current?.querySelector<HTMLElement>(`[role="tab"][data-tab-id="${target}"]`)?.focus();
		setTab(target);
	};
	const linksCard = (
		<div className="gx-br-card">
			<div className="gx-br-card-head">
				<IconFor name="link" color="#8abbff" />
				<span className="gx-br-card-title" title="Links">Links</span>
				<span className="gx-br-card-sum" title={`${uniqueLinks.length} ${uniqueLinks.length === 1 ? "object" : "objects"}, ${doc?.annotations.length ?? 0} ${doc?.annotations.length === 1 ? "tag" : "tags"}`}>
					{uniqueLinks.length} {uniqueLinks.length === 1 ? "object" : "objects"}, {doc?.annotations.length ?? 0} {doc?.annotations.length === 1 ? "tag" : "tags"}
				</span>
			</div>
			<div className="gx-br-card-body">
				{!uniqueLinks.length && <div className="gx-br-empty">No tagged objects yet.</div>}
				{linkRows(6)}
			</div>
			{uniqueLinks.length > 0 && (
				<div className="gx-br-card-foot">
					<Button size="small" variant="minimal" className="gx-br-viewall" text={`View all ${uniqueLinks.length}`} endIcon="arrow-right" onClick={() => viewAll("links")} />
				</div>
			)}
		</div>
	);

	return (
		<div className="gx-br">
			{dossierSource && (
				<BrowserDossier
					source={dossierSource}
					onClose={() => {
						setDossierSource("");
						const opener = dossierOpener.current;
						const restore = () => {
							const active = document.activeElement;
							if (active && active !== document.body && !active.closest(".bp6-overlay")) return;
							(opener?.isConnected ? opener : keywordRef.current)?.focus();
						};
						requestAnimationFrame(restore);
						setTimeout(restore, 350);
					}}
				/>
			)}
			<div className="gx-br-top">
				{!readOnly && <Button variant="minimal" size="small" icon="arrow-left" text="All results" onClick={clearFilters} />}
				{!readOnly && <span className="gx-br-top-sep" />}
				<span className="gx-br-top-title">{profile ? "Objects" : "Documents"}</span>
				<span className="gx-br-top-count">
					Showing {visible.length} of {all.length} results
				</span>
				<span className="gx-toolbar-spacer" />
				{!readOnly && (
					<Tooltip content="New document" compact placement="bottom" hoverOpenDelay={400} openOnTargetFocus={false} className="gx-br-tip" popoverClassName="gx-br-tooltip">
						<Button variant="minimal" size="small" icon="add" aria-label="New document" onClick={(event) => { if (heldKey.current) return; createOpener.current = event.currentTarget; setCreating(true); }} />
					</Tooltip>
				)}
			</div>
			<div className="gx-br-cols">
				{!readOnly && <aside id="browser-filters" className="gx-br-filters" aria-label="Filters" style={filterWidth === undefined ? undefined : { width: filterWidth }} onKeyUpCapture={(event) => { if (event.key === typeRemoveKey.current) typeRemoveKey.current = ""; }} onKeyDownCapture={(event) => { if (event.defaultPrevented || composingKey(event)) return; if (!event.repeat) typeRemoveKey.current = ""; if (event.key === typeRemoveKey.current && event.repeat) { event.preventDefault(); event.stopPropagation(); return; } if ((event.key === "Enter" || event.key === " ") && event.target instanceof HTMLButtonElement && event.target.matches(".bp6-tag-input-values > .bp6-tag > .bp6-tag-remove")) { typeRemoveKey.current = event.key; event.preventDefault(); event.stopPropagation(); event.target.click(); return; } if (!typeMenuOpen || event.key !== "Escape" || !(event.target instanceof Element)) return; if (event.target !== typeTrigger.current && !event.target.closest(".bp6-tag-input") && !event.target.closest(".bp6-overlay")?.querySelector(".gx-br-type-menu")) return; event.preventDefault(); event.stopPropagation(); typeEscape.current = true; setTypeMenuOpen(false); }}>
					<div className="gx-br-filters-head">
						<IconFor name="filter" size={14} />
						<span>Filters</span>
						<span className="gx-toolbar-spacer" />
						<Tooltip content="Clear filters" compact placement="bottom" hoverOpenDelay={400} openOnTargetFocus={false} className="gx-br-tip" popoverClassName="gx-br-tooltip">
							<Button variant="minimal" size="small" icon="filter-remove" aria-label="Clear filters" onClick={clearFilters} />
						</Tooltip>
					</div>
					<div className="gx-br-field">
						<span className="gx-br-field-label">Keyword</span>
						<HTMLSelect className="gx-br-match" aria-label="Keyword match mode" value={matchMode} onChange={(e) => setMatchMode(e.currentTarget.value)} options={["matches", "title only"]} />
					</div>
					<InputGroup inputRef={keywordRef} leftIcon="search" aria-label="Keyword" value={keyword} onValueChange={setKeyword} onKeyDown={(e) => e.key === "Enter" && !composingKey(e) && run()} />
					<div className="gx-br-field">
						<span className="gx-br-field-label">Type</span>
						<span className="gx-br-isany">is any of</span>
					</div>
					<TagInput
						values={kindFilter}
						onRemove={(v) => setKindFilter((k) => k.filter((x) => x !== v))}
						onAdd={(v) => setKindFilter((k) => [...new Set([...k, ...v.filter((x) => kinds.includes(x))])])}
						placeholder={kindFilter.length ? "" : "Any type"}
						inputProps={{ onKeyDownCapture: (event) => { if (event.key === "Enter" && event.nativeEvent.keyCode === 229 && !event.nativeEvent.isComposing) { event.preventDefault(); event.stopPropagation(); } } }}
						tagProps={{ minimal: true }}
						rightElement={
							<Popover
								ref={typePopover}
								onOpening={(node) => { for (const trap of node.closest(".bp6-overlay")?.querySelectorAll<HTMLElement>(".bp6-overlay-start-focus-trap, .bp6-overlay-end-focus-trap") ?? []) trap.inert = false; }}
								onClosing={() => { for (const trap of typePopover.current?.popoverElement?.closest(".bp6-overlay")?.querySelectorAll<HTMLElement>(".bp6-overlay-start-focus-trap, .bp6-overlay-end-focus-trap") ?? []) trap.inert = true; }}
								isOpen={typeMenuOpen}
								enforceFocus={false}
								onOpened={(node) => { const active = document.activeElement; if (!typeMenuOpen || !(active instanceof Element) || !active.classList.contains("bp6-overlay-start-focus-trap")) return; node.querySelector<HTMLElement>('[role="menuitemcheckbox"]')?.focus(); }}
								canEscapeKeyClose={false}
								onInteraction={(open, event) => { if (open) typeExitTab.current = false; if (event) typeEscape.current = !open && event.type === "keydown" && "key" in event && event.key === "Escape"; if (!open) typeFocus.current = ""; setTypeMenuOpen(open); }}
								popoverClassName="gx-br-type-menu"
								shouldReturnFocusOnClose={false}
								onClosed={(node) => { if (!typeEscape.current) return; typeEscape.current = false; const active = document.activeElement; if (!typeExitTab.current && (active === document.body || node.closest(".bp6-overlay")?.contains(active))) typeTrigger.current?.focus(); typeExitTab.current = false; }}
								placement="bottom-end"
								content={
									<Menu onClickCapture={(event) => { if (!typeMenuOpen) { event.preventDefault(); event.stopPropagation(); } }} onKeyDownCapture={(event) => { if (event.defaultPrevented || composingKey(event)) return; if (typeMenuOpen && event.key === "Tab") { typeEscape.current = false; typeExitTab.current = false; typeTrigger.current?.focus(); setTypeMenuOpen(false); return; } if (typeMenuOpen) return; if (event.key === "Tab" && typeEscape.current) { typeExitTab.current = true; typeTrigger.current?.focus(); return; } if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.stopPropagation(); } }} onKeyDown={(event) => { if (event.defaultPrevented || composingKey(event)) return; if (event.key === "Escape") typeEscape.current = true; navigateMenu(event); }} onClick={(event) => event.stopPropagation()}>
										{!kinds.length && <MenuItem disabled text={objectsLoading ? "Loading types" : objectError ? "Could not load types" : "No types available"} />}
										{kinds.map((k) => (
											<MenuItem key={k} text={k} htmlTitle={k} role="menuitemcheckbox" aria-checked={kindFilter.includes(k)} shouldDismissPopover={false} icon={kindFilter.includes(k) ? "tick" : "blank"} onClick={() => { typeFocus.current = k; setKindFilter((f) => (f.includes(k) ? f.filter((x) => x !== k) : [...f, k])); }} />
										))}
									</Menu>
								}
							>
								<Button ref={typeTrigger} variant="minimal" size="small" icon="caret-down" aria-label="Pick types" onClickCapture={(event) => { if (!heldKey.current) return; event.preventDefault(); event.stopPropagation(); }} />
							</Popover>
						}
					/>
					<Button intent="primary" fill text="Search" className="gx-br-search" onClick={run} />
				</aside>}
				{!readOnly && <BrowserFilterDivider width={filterWidth} onResize={setFilterWidth} />}
				<section ref={resultsRef} className="gx-br-results" aria-label="Results">
					<div className="gx-br-results-head" onKeyDownCapture={(event) => { if (composingKey(event) || event.key !== "Escape" || !(event.target instanceof Element)) return; const overlay = event.target.closest(".bp6-overlay"); if (bulkOpen && (event.target === bulkActionsRef.current || overlay?.querySelector(".gx-br-bulk-menu"))) { event.preventDefault(); event.stopPropagation(); bulkEscape.current = true; setBulkOpen(false); return; } if (sortOpen && (event.target === sortTrigger.current || overlay?.querySelector(".gx-br-sort-menu"))) { event.preventDefault(); event.stopPropagation(); sortReturn.current = true; setSortOpen(false); } }}>
						<span className="gx-muted">Sorted by</span>
						<Popover
							shouldReturnFocusOnClose={false}
							autoFocus={false}
							enforceFocus={false}
							isOpen={sortOpen}
							onOpened={(node) => { if (sortOpen && document.activeElement === sortTrigger.current) node.querySelector<HTMLElement>('[role="menuitemradio"][aria-checked="true"]')?.focus(); }}
							canEscapeKeyClose={false}
							onInteraction={(open, event) => { if (!event) return; if (open) sortExitTab.current = false; sortReturn.current = !open && ((event.type === "keydown" && "key" in event && event.key === "Escape") || event.target instanceof Node && !!sortTrigger.current?.contains(event.target) || event.target instanceof Element && !!event.target.closest(".gx-br-sort-menu [role=menuitemradio]")); setSortOpen(open); }}
							onClosed={(node) => { if (!sortReturn.current) return; sortReturn.current = false; const active = document.activeElement; if (!sortExitTab.current && (active === document.body || node.closest(".bp6-overlay")?.contains(active))) sortTrigger.current?.focus(); sortExitTab.current = false; }}
							placement="bottom-start"
							popoverClassName="gx-br-sort-menu"
							content={
								<Menu ulRef={(element) => { if (element && sortOpen && document.activeElement === sortTrigger.current) element.querySelector<HTMLElement>('[role="menuitemradio"][aria-checked="true"]')?.focus(); }} onClickCapture={(event) => { if (!sortOpen) { event.preventDefault(); event.stopPropagation(); } }} onKeyDownCapture={(event) => { if (event.defaultPrevented || composingKey(event)) return; if (sortOpen && event.key === "Tab") { sortReturn.current = false; sortExitTab.current = false; sortTrigger.current?.focus(); setSortOpen(false); return; } if (sortOpen) return; if (event.key === "Tab" && sortReturn.current) { sortExitTab.current = true; sortTrigger.current?.focus(); return; } if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.stopPropagation(); } }} onKeyDown={navigateMenu}>
									{["relevance", "title", "highlights"].map((value) => (
										<MenuItem key={value} text={value} role="menuitemradio" aria-checked={sortBy === value} icon={sortBy === value ? "tick" : "blank"} onClick={() => { sortReturn.current = true; setSortBy(value); }} />
									))}
								</Menu>
							}
						>
							<Button ref={sortTrigger} variant="minimal" size="small" className="gx-br-sortby" text={sortBy} endIcon="caret-down" onClickCapture={(event) => { if (!heldKey.current) return; event.preventDefault(); event.stopPropagation(); }} />
						</Popover>
						<span className="gx-toolbar-spacer" />
						{!readOnly && <Popover isOpen={bulkOpen} autoFocus={false} enforceFocus={false} onOpened={(node) => { if (bulkOpen && document.activeElement === bulkActionsRef.current && bulkActionsRef.current.matches(":focus-visible")) node.querySelector<HTMLElement>('[role="menuitem"]:not(.bp6-disabled)')?.focus(); }} canEscapeKeyClose={false} shouldReturnFocusOnClose={false} onInteraction={(open, event) => { if (!event) return; if (open) bulkExitTab.current = false; bulkEscape.current = !open && ((event.target instanceof Node && !!bulkActionsRef.current?.contains(event.target)) || (event.target instanceof Element && !!event.target.closest(".gx-br-bulk-menu .bp6-menu-item"))); setBulkOpen(open); }} onClosed={(node) => { if (!bulkEscape.current) return; bulkEscape.current = false; const active = document.activeElement; if (!bulkExitTab.current && (active === document.body || node.closest(".bp6-overlay")?.contains(active))) bulkActionsRef.current?.focus(); bulkExitTab.current = false; }} content={bulkActions} placement="bottom-end" modifiers={{ offset: { options: { offset: [-1, 9] } } }} popoverClassName="gx-br-menu gx-br-bulk-menu">
							<Button ref={bulkActionsRef} size="small" text="Actions" onClickCapture={(event) => { if (!heldKey.current) return; event.preventDefault(); event.stopPropagation(); }} />
						</Popover>}
					</div>
					<div className="gx-br-list" aria-busy={documentsLoading || objectsLoading}>
						{exportPending && <output className="gx-br-empty">Exporting results</output>}
						{exportError && <div role="alert" className="gx-br-empty">{exportError}</div>}
						{copyError && <div role="alert" className="gx-br-empty">{copyError}</div>}
						{objectError && <div className="gx-br-empty"><p role="alert">Could not load object documents.</p><Button text="Retry objects" aria-disabled={objectsLoading} onClick={retryObjects} /></div>}
						{!docs && <output aria-label="Loading documents"><Spinner size={20} className="gx-pad" /></output>}
						{docs && !loadError && objectsLoading && !sorted.length && <output aria-label="Loading object documents" className="gx-br-empty"><Spinner size={20} /></output>}
						{loadError && <div className="gx-br-empty"><p>Could not load documents.</p><Button text="Retry" aria-disabled={documentsLoading} onClick={retryDocuments} /></div>}
						{docs && !loadError && !objectError && !objectsLoading && !sorted.length && <output className="gx-br-empty">{all.length ? "No matching documents." : "No documents yet."}</output>}
						{sorted.map((d) => {
							const v = docVisual(d);
							const subtitle = `${kindOf(d)}${d.annotations.length ? ` • ${d.annotations.length} ${d.annotations.length === 1 ? "tag" : "tags"}` : ""}`;
							return (
								<Button variant="minimal" key={d.id} aria-pressed={d.id === doc?.id} draggable={!readOnly && !!(d.savedId || d.source)} onKeyDown={(event) => {
									if (event.defaultPrevented || composingKey(event) || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
									const items = [...(event.currentTarget.parentElement?.querySelectorAll<HTMLElement>(".gx-br-result") ?? [])];
									const current = items.indexOf(event.currentTarget);
									if (current < 0) return;
									const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : Math.min(items.length - 1, Math.max(0, current + (event.key === "ArrowDown" ? 1 : -1)));
									event.preventDefault();
									items[next]?.focus();
								}} onDragStart={(event) => {
									const url = d.source ? `/workspace/dossier?${new URLSearchParams({ object: d.source })}` : `/workspace/browser?document=${encodeURIComponent(d.savedId ?? "")}`;
									event.dataTransfer.effectAllowed = "copyLink";
									event.dataTransfer.setData("text/uri-list", new URL(url, location.origin).href);
									event.dataTransfer.setData("text/plain", d.title);
								}} onContextMenu={(event) => {
									if (readOnly) return;
									event.preventDefault();
									resultMenuKeyboard.current = event.button < 0;
									dossierOpener.current = event.currentTarget;
									showContextMenu({ content: resultMenu(d), canEscapeKeyClose: false, isDarkTheme: true, popoverClassName: "gx-br-result-menu", targetOffset: { left: event.clientX, top: event.clientY } });
								}} className={`gx-plain gx-br-result${d.id === doc?.id ? " gx-active" : ""}`} onAuxClick={(event) => { if (event.button !== 1 || !resultHref(d)) return; event.preventDefault(); openDoc(d); }} onMouseDown={(event) => { if (event.button === 1) event.preventDefault(); }} onClick={(event) => { if ((event.ctrlKey || event.metaKey) && resultHref(d)) { openDoc(d); return; } selectDocument(d.id); }}>
									<span className="gx-br-result-head">
										<IconFor name={v.icon} color={v.color} size={20} />
										<span className="gx-br-result-text">
											<span className="gx-br-result-title" title={d.title}>{mark(d.title)}</span>
											<span className="gx-br-result-sub" title={subtitle}>{subtitle}</span>
										</span>
									</span>
									{propsOf(d).map(([k, v]) => (
										<span key={k} className="gx-br-prop">
											<span title={k}>{k}</span>
											<span title={v}>{mark(v)}</span>
										</span>
									))}
								</Button>
							);
						})}
					</div>
				</section>
				<section ref={readerRef} className="gx-br-view">
					{documentFailure && documentFailure === new URLSearchParams(location.search).get("document") && (
						<div role="alert" className="gx-br-empty">
							<p>Could not open the requested document.</p>
							<Button text="Retry" aria-disabled={documentReloading} onClick={retryRequestedDocument} />
						</div>
					)}
					{openingObject && <Spinner size={20} aria-label="Opening object" className="gx-pad" />}
					{!openingObject && !documentFailure && awaitingDocument && <output aria-label="Opening document"><Spinner size={20} className="gx-pad" /></output>}
					{objectFailure && <NonIdealState icon="error" title={objectFailure} action={<Button text="Retry" aria-disabled={openingObject} onClick={retryOpenedObject} />} />}
					{!openingObject && !objectFailure && !doc && docs && loadError && <NonIdealState icon="error" title="Could not load documents" description="Try loading the document library again." action={<Button text="Retry" aria-disabled={documentsLoading} onClick={retryDocuments} />} />}
					{!openingObject && !objectFailure && !doc && docs && !loadError && !objectError && !objectsLoading && <NonIdealState icon={all.length ? "search" : "document"} title={all.length ? "No matching documents" : "No documents"} description={all.length ? "Change or clear the filters to see documents." : "Create a document to start reading and tagging."} action={all.length ? <Button text="Clear filters" onClick={() => { clearFilters(); keywordRef.current?.focus(); }} /> : <Button icon="add" text="New document" onClick={() => { if (heldKey.current) return; setCreating(true); }} />} />}
					{doc && (
						<div className="gx-br-frame">
							{documentMissing && <output className="gx-br-empty">The requested document is no longer available.</output>}
							{writeError && <p role="alert" className="gx-br-empty">{writeError}</p>}
							{writePending && <output className="gx-br-empty">Saving changes</output>}
							<div ref={readerHeadRef} className="gx-br-objhead" onKeyDownCapture={(event) => { if (!readerActionsOpen || composingKey(event) || event.key !== "Escape" || !(event.target instanceof Element)) return; if (event.target !== readerActionsTrigger.current && !event.target.closest(".bp6-overlay")?.querySelector(".gx-br-reader-menu")) return; event.preventDefault(); event.stopPropagation(); readerActionsReturn.current = true; if (readerOpenKey.current) readerSwallowClick.current = true; setReaderActionsOpen(false); }}>
								<span className="gx-br-avatar">
									{profile?.media[0] ? <img className="gx-br-avatar-img" src={profile.media[0].url} alt="" /> : <IconFor name={head.icon} color={head.color} size={20} />}
								</span>
								<span className="gx-br-objtext">
									<span className="gx-br-objtitle" title={doc.title}>{doc.title}</span>
									<span className="gx-br-objtype" title={kindOf(doc)}>{kindOf(doc)}</span>
								</span>
								<span className="gx-toolbar-spacer" />
								{!readOnly && doc.source && doc.source.indexOf("/") > 0 && doc.source.indexOf("/") < doc.source.length - 1 && (
									<Subscribe key={doc.source} target={{ alertType: "object", objectType: doc.source.slice(0, doc.source.indexOf("/")), primaryKey: doc.source.slice(doc.source.indexOf("/") + 1) }} title={`Watch: ${doc.title}`} />
								)}
								{!readOnly && <Popover isOpen={readerActionsOpen} autoFocus={false} enforceFocus={false} onOpened={(node) => { if (readerActionsOpen && document.activeElement === readerActionsTrigger.current) node.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')?.focus(); }} canEscapeKeyClose={false} shouldReturnFocusOnClose={false} onInteraction={(open, event) => { if (!event) return; if (open) readerExitTab.current = false; readerActionsReturn.current = !open && ((event.target instanceof Node && !!readerActionsTrigger.current?.contains(event.target)) || (event.target instanceof Element && !!event.target.closest(".gx-br-reader-menu .bp6-menu-item"))); setReaderActionsOpen(open); }} onClosed={(node) => { if (!readerActionsReturn.current) return; readerActionsReturn.current = false; const active = document.activeElement; if (!readerExitTab.current && (active === document.body || node.closest(".bp6-overlay")?.contains(active))) readerActionsTrigger.current?.focus(); readerExitTab.current = false; }} content={actions} placement="bottom-end" popoverClassName="gx-br-menu gx-br-reader-menu">
									<Button ref={readerActionsTrigger} className="browser-reader-actions" variant="minimal" text="Actions" endIcon="caret-down" onKeyDownCapture={(event) => { if (!event.repeat && (event.key === "Enter" || event.key === " ")) readerOpenKey.current = event.key; }} onClickCapture={(event) => { if (event.detail !== 0 || (!heldKey.current && !readerSwallowClick.current)) return; readerSwallowClick.current = false; event.preventDefault(); event.stopPropagation(); }} />
								</Popover>}
							</div>
							<Tabs id="browser-tabs" selectedTabId={profileTab} onChange={(id) => setTab(String(id))} className="gx-br-tabs">
								<Tab id="overview" title="Overview" />
								{profile && <Tab id="properties" title="Properties" />}
								{profile && <Tab id="links" title="Links" tagContent={profile.linkCount || undefined} tagProps={{ minimal: true }} />}
								{profile && !!profile.media.length && <Tab id="media" title="Media" tagContent={profile.media.length} tagProps={{ minimal: true }} />}
								<Tab id="document" title="Document" />
								{!profile && <Tab id="links" title="Links" tagContent={uniqueLinks.length || undefined} tagProps={{ minimal: true }} />}
								<Tab id="tags" title="Tags" tagContent={doc.annotations.length || undefined} tagProps={{ minimal: true }} />
							</Tabs>
							<div className="gx-br-pane">
								{profileTab === "overview" && !profile && (
									<div className="gx-br-overview">
										<div className="gx-br-colL">{documentCard}</div>
										<div className="gx-br-colR">
											{linksCard}
											{tagsCard}
										</div>
									</div>
								)}
								{profileTab === "overview" && profile && (
									<div className="gx-br-overview gx-br-profile-overview">
										<div className="gx-br-colL">
											<ProfilePropertiesCard profile={profile} hits={hits} limit={12} onViewAll={() => viewAll("properties")} />
										</div>
										<div className="gx-br-colR">
											<ProfileLinksCard key={doc.source} profile={profile} limit={6} onOpen={openProfileLink} onViewAll={() => viewAll("links")} />
											{!!profile.media.length && <ProfileMediaCard profile={profile} />}
											{!!uniqueLinks.length && taggedLinksCard}
										</div>
									</div>
								)}
								{profileTab === "properties" && profile && <div className="gx-br-single"><ProfilePropertiesCard profile={profile} hits={hits} /></div>}
								{profileTab === "media" && profile && <div className="gx-br-single"><ProfileMediaCard profile={profile} /></div>}
								{profileTab === "document" && <div className="gx-br-single">{documentCard}</div>}
								{profileTab === "links" && profile && <div className="gx-br-single"><ProfileLinksCard key={doc.source} profile={profile} onOpen={openProfileLink} /></div>}
								{profileTab === "links" && !profile && (
									<div className="gx-br-single">
										<div className="gx-br-card">
											<div className="gx-br-card-head">
												<IconFor name="link" color="#8abbff" />
												<span className="gx-br-card-title">Links</span>
											</div>
											<div className="gx-br-card-body">
												{!uniqueLinks.length && <div className="gx-br-empty">No tagged objects yet.</div>}
												{linkRows()}
											</div>
										</div>
									</div>
								)}
								{profileTab === "tags" && (
									<div className="gx-br-single">
										<div className="gx-br-card">{annotationList}</div>
										{profile && !!uniqueLinks.length && taggedLinksCard}
									</div>
								)}
							</div>
						</div>
					)}
				</section>
			</div>
			<Dialog isOpen={!!deleting} shouldReturnFocusOnClose={false} title="Delete document" icon="trash" className="bp6-dark gx-br-delete-dialog" onOpened={(node) => { const active = document.activeElement; if (active && active !== document.body && !active.classList.contains("bp6-overlay-start-focus-trap")) return; node.querySelector<HTMLElement>(".bp6-dialog-footer .bp6-button:not(.bp6-intent-danger):not([disabled])")?.focus(); }} onClosed={(node) => { const successful = deletedFocus.current; deletedFocus.current = false; const active = document.activeElement; const overlay = node.closest(".bp6-overlay"); if (active && active !== document.body && !overlay?.contains(active) && !active.classList.contains("browser-reader-actions")) return; const target = successful ? readerRef.current?.querySelector<HTMLElement>(".browser-reader-actions, .bp6-non-ideal-state button") : readerRef.current?.querySelector<HTMLElement>(".browser-reader-actions"); (target ?? keywordRef.current)?.focus(); }} onClose={() => !writePending && setDeleting(undefined)} isCloseButtonShown={!writePending} canEscapeKeyClose={!writePending} canOutsideClickClose={!writePending}>
				<DialogBody><p>Move {deleting?.title} to the trash?</p>{deleteError && <p role="alert">{deleteError}</p>}</DialogBody>
				<DialogFooter actions={<><Button text="Cancel" disabled={writePending} onClick={() => setDeleting(undefined)} /><Button intent="danger" text="Delete document" loading={writePending} onClick={removeDoc} /></>} />
			</Dialog>
			{listMode && <BrowserLists members={sorted.slice(0, 10_000).map(({ id, title, source }) => ({ id, title, source }))} create={listMode === "new"} remove={listMode === "remove"} onClose={() => { setListMode(""); bulkActionsRef.current?.focus(); }} />}
			<Dialog isOpen={creating} onClosed={(node) => { const opener = createOpener.current; createOpener.current = null; if (!opener?.isConnected) return; const active = document.activeElement; if (active && active !== document.body && !node.closest(".bp6-overlay")?.contains(active)) return; opener.focus(); }} onClose={() => { if (!createPending) { setCreating(false); setCreateError(""); } }} canEscapeKeyClose={!createPending} canOutsideClickClose={!createPending} isCloseButtonShown={!createPending} title="New document" icon="document" className="bp6-dark gx-br-new-dialog">
				<DialogBody>
					{createError && <p role="alert">{createError}</p>}
					<InputGroup readOnly={createPending} placeholder="Title" aria-label="Title" value={draft.title} onValueChange={(title) => setDraft((d) => ({ ...d, title }))} onKeyDown={(event) => {
						if (event.key !== "Enter" || composingKey(event)) return;
						event.preventDefault();
						createDoc();
					}} autoFocus />
					<TextArea readOnly={createPending} className="gx-br-draft" fill placeholder="Paste or write the document text" aria-label="Document text" value={draft.body} onChange={(e) => setDraft((d) => ({ ...d, body: e.target.value }))} />
				</DialogBody>
				<DialogFooter actions={[<Button key="c" text="Cancel" disabled={createPending} onClick={() => { setCreating(false); setCreateError(""); }} />, <Button key="s" intent="primary" text="Create" loading={createPending} disabled={!draft.title.trim() || createPending} onClick={createDoc} />]} />
			</Dialog>
		</div>
	);
};
