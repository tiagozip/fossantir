import { Alert, Button, ButtonGroup, Callout, Card, ContextMenuPopover, EditableText, FormGroup, InputGroup, Menu, MenuDivider, MenuItem, NonIdealState, Popover, Spinner, Tag, TextArea, mergeRefs } from "@blueprintjs/core";
import { type DragEvent, type KeyboardEvent, type MouseEvent as ReactMouseEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { getObject, type Obj, objectTypes, type ObjectType, propertiesOf, type Saved, saved, titleOf } from "./api";
import { ObjectSearch } from "./object-search";
import { flushSync } from "react-dom";
import { droppedObjectRef } from "./slides-drop";
import { outlineAction, presentationIndex, reorderSlides } from "./slides-order";
import { deckExportFilename, deckExportJson } from "./slides-export";
import { useSlideTriggerKeys } from "./slides-trigger-keys";
import { SlideRelatedFields } from "./slides-related";
import { SlideTemplateEditor, SlideTemplateOutline, SlideTemplatePreview } from "./slides-conditional";
import { relatedItemHref, type SlideTemplate, type TemplateDefinition, templateComplete } from "./slides-template";
import { createSlideAutosave } from "./slides-save";
import { copyShareLink, SLIDES_SHARE_SUCCESS } from "./slides-share";
import { SlidesStatus, SLIDES_SAVE_ERROR } from "./slides-status";
import { SlideTooltip as Tooltip } from "./slides-tooltip";
import { focusTitle, useArtifactFile } from "./files";
import { formatValue, humanize, IconFor, navigate, type Ref, useArtifactTitle, useCommands, useWorkspaceRefs, visualOf } from "./ui";
import { readOnly } from "./public-mode";
import "./slides.css";

type Slide = { id: string; kind: "text" | "object"; title: string; body: string; object?: { type: string; pk: string; title: string; props: [string, string][] }; template?: SlideTemplate };
type Deck = { id: string; title: string; slides: Slide[]; updatedAt?: string; revision: number };

const toDeck = (s: Saved): Deck => ({ id: s.id, title: String(s.title ?? "Untitled deck"), slides: (s.slides as Slide[]) ?? [], updatedAt: s.updatedAt, revision: Number(s.revision ?? 0) });

const filled = (s: Slide) => Boolean(s.title.trim() && (s.template?.definition ? templateComplete(s.template, s.object?.props) : s.body.trim() || s.object));
const saveKey = (d: Deck) => JSON.stringify({ title: d.title, slides: d.slides });
const EXPORT_CHANGED = "Deck changed during export. Try again.";
const EXPORT_FAILED = "Could not export deck. Try again.";
type DeckFeedback = { notice?: string; share?: string; export?: string };
const workspaceKey = "gotham.workspace";
const refKey = ({ type, pk }: Ref) => JSON.stringify([type, pk]);
const queuedWorkspaceRefs = (): Ref[] => {
	try {
		const refs = JSON.parse(localStorage.getItem(workspaceKey) ?? "[]");
		return Array.isArray(refs) ? refs.filter((ref): ref is Ref => typeof ref?.type === "string" && typeof ref?.pk === "string") : [];
	} catch {
		return [];
	}
};
const deckMenuItems = (menu: HTMLUListElement | null) => Array.from(menu?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])') ?? []);

const moveDeckMenuFocus = (event: KeyboardEvent<HTMLUListElement>) => {
	if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
	if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
	const items = deckMenuItems(event.currentTarget);
	if (!items.length) return;
	const focused = document.activeElement;
	const current = focused instanceof HTMLElement ? items.indexOf(focused) : -1;
	const last = items.length - 1;
	const target = event.key === "Home" ? 0 : event.key === "End" ? last : event.key === "ArrowDown" ? (current + 1) % items.length : current <= 0 ? last : current - 1;
	event.preventDefault();
	items[target]?.focus();
};

const guardComposingMenuActivation = (event: KeyboardEvent<HTMLUListElement>) => {
	if (event.key !== "Enter" && event.key !== " ") return;
	if (!event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) return;
	event.preventDefault();
	event.stopPropagation();
};

const handleSlideMenuKeys = (event: KeyboardEvent<HTMLUListElement>, close: () => void) => {
	if (event.key !== "Escape") {
		moveDeckMenuFocus(event);
		return;
	}
	if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
	event.preventDefault();
	event.stopPropagation();
	close();
};

const closeSlideMenu = (surface: HTMLElement, trigger: HTMLButtonElement | null) => {
	if (surface.contains(document.activeElement)) trigger?.focus();
	surface.inert = true;
};

const openSlideMenuSurface = (surface: HTMLElement) => {
	surface.inert = false;
};

const focusSlideMenu = (menu: HTMLUListElement | null, trigger: HTMLButtonElement | null, preferred?: HTMLElement) => {
	const focused = document.activeElement;
	if (focused !== document.body && focused !== trigger && !menu?.closest(".bp6-overlay")?.contains(focused)) return;
	(preferred ?? deckMenuItems(menu)[0])?.focus();
};

const focusObjectPicker = (picker: HTMLDivElement | null, trigger: HTMLButtonElement | null) => {
	const focused = document.activeElement;
	if (focused !== document.body && focused !== trigger && !picker?.contains(focused)) return;
	picker?.querySelector<HTMLInputElement>("input")?.focus();
};

const alignSlide = (stage: HTMLElement | null, slideIndex: number) => {
	const selected = stage?.children.item(slideIndex);
	if (!stage || !selected) return;
	const inset = Number.parseFloat(getComputedStyle(stage).paddingTop);
	stage.scrollTop += selected.getBoundingClientRect().top - stage.getBoundingClientRect().top - inset;
};

export const Slides = () => {
	const triggerKeys = useSlideTriggerKeys();
	const presentationKeys = useSlideTriggerKeys<HTMLDivElement>(true);
	const [decks, setDecks] = useState<Deck[]>();
	const [listFailed, setListFailed] = useState(false);
	const [listLoaded, setListLoaded] = useState(false);
	const [failedLink, setFailedLink] = useState<string | null>(null);
	const [retryingLink, setRetryingLink] = useState(false);
	const [creatingDeck, setCreatingDeck] = useState(false);
	const [types, setTypes] = useState<ObjectType[]>();
	const [typesFailed, setTypesFailed] = useState(false);
	const [deckId, setDeckId] = useState(() => new URLSearchParams(location.search).get("deck") ?? "");
	const [index, setIndex] = useState(0);
	const [presenting, setPresenting] = useState(false);
	const [contextMenu, setContextMenu] = useState<{ deckId: string; slideId: string; trigger: HTMLElement | null; targetOffset: { left: number; top: number } }>();
	const [formOpen, setFormOpen] = useState(true);
	const [thumbnailsOpen, setThumbnailsOpen] = useState(false);
	const [deckFeedback, setDeckFeedback] = useState<ReadonlyMap<string, DeckFeedback>>(() => new Map());
	const [pendingShares, setPendingShares] = useState<ReadonlyMap<string, number>>(() => new Map());
	const [confirmDelete, setConfirmDelete] = useState<{ id: string; title: string } | undefined>();
	const deleteDialogId = useId();
	const deleteDialogKeys = useSlideTriggerKeys<HTMLDivElement>(true);
	const [deckMenuOpen, setDeckMenuOpen] = useState(false);
	const [exportMenuOpen, setExportMenuOpen] = useState(false);
	const [objectPickerShown, setObjectPickerShown] = useState(false);
	const [deckExports, setDeckExports] = useState<Partial<Record<string, "pptx" | "pdf">>>({});
	const exporting = deckExports[deckId];
	const [saveStatuses, setSaveStatuses] = useState<Record<string, string>>({});
	const [conflicts, setConflicts] = useState<Record<string, boolean>>({});
	const [copyingDraft, setCopyingDraft] = useState(false);
	const copying = useRef(false);
	const revisions = useRef(new Map<string, number>());
	const presentRef = useRef<HTMLDivElement>(null);
	const presentButtonRef = useRef<HTMLButtonElement>(null);
	const previousPresentButton = useRef<HTMLButtonElement>(null);
	const nextPresentButton = useRef<HTMLButtonElement>(null);
	const presentationFocusChange = useRef(0);
	const wasPresenting = useRef(false);
	const activePresentation = useRef(presenting);
	const presentationSession = useRef(0);
	const fullscreenEntered = useRef(false);
	activePresentation.current = presenting;
	const stageRef = useRef<HTMLElement>(null);
	const autosave = useRef<ReturnType<typeof createSlideAutosave<Deck>> | undefined>(undefined);
	const latestSave = useRef(new Map<string, string>());
	const persistedSave = useRef(new Map<string, string>());
	const contentChanges = useRef(new Map<string, number>());
	const deletedDecks = useRef(new Set<string>());
	const shareWrite = useRef(Promise.resolve());
	const actionSequence = useRef(0);
	const latestDeckActions = useRef(new Map<string, number>());
	const copiedShareRequest = useRef(0);
	const activeDeckId = useRef(deckId);
	activeDeckId.current = deckId;
	const creating = useRef(false);
	const dragging = useRef<{ deckId: string; slideId: string } | null>(null);
	const deckMenuRef = useRef<HTMLUListElement>(null);
	const exportMenuRef = useRef<HTMLUListElement>(null);
	const exportMenuButton = useRef<HTMLButtonElement>(null);
	const textSlideButton = useRef<HTMLButtonElement>(null);
	const moveUpButton = useRef<HTMLButtonElement>(null);
	const moveDownButton = useRef<HTMLButtonElement>(null);
	const deleteSlideButton = useRef<HTMLButtonElement>(null);
	const deckMenuButton = useRef<HTMLButtonElement>(null);
	const saveButton = useRef<HTMLButtonElement>(null);
	const objectPickerRef = useRef<HTMLDivElement>(null);
	const objectPickerButton = useRef<HTMLButtonElement>(null);
	const objectPickerOpen = useRef(false);
	const insertDroppedObject = useRef<(o: Obj, after: string | null, selectInserted: boolean) => void>(() => undefined);

	useEffect(() => {
		if (!deckMenuOpen && !exportMenuOpen && !objectPickerShown) return;
		const dismiss = (event: globalThis.KeyboardEvent) => {
			if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
			event.preventDefault();
			setDeckMenuOpen(false);
			setExportMenuOpen(false);
			setObjectPickerShown(false);
		};
		document.addEventListener("keydown", dismiss);
		return () => document.removeEventListener("keydown", dismiss);
	}, [deckMenuOpen, exportMenuOpen, objectPickerShown]);

	useEffect(() => {
		if (listFailed) return;
		let live = true;
		saved
			.list("decks")
			.then((list) => {
				if (!live) return;
				const loaded = list.filter((item) => !deletedDecks.current.has(item.id)).map(toDeck);
				setDecks((known) => [...loaded.map((item) => known?.find((d) => d.id === item.id) ?? item), ...(known ?? []).filter((item) => !loaded.some((d) => d.id === item.id))]);
				setListLoaded(true);
			})
			.catch(() => {
				if (live) setListFailed(true);
			});
		return () => {
			live = false;
		};
	}, [listFailed]);

	useEffect(() => {
		if (typesFailed) return;
		let live = true;
		setTypes(undefined);
		objectTypes()
			.then((loaded) => {
				if (!live) return;
				setTypes(loaded);
				requestAnimationFrame(() => objectPickerOpen.current && focusObjectPicker(objectPickerRef.current, objectPickerButton.current));
			})
			.catch(() => {
				if (live) setTypesFailed(true);
			});
		return () => {
			live = false;
		};
	}, [typesFailed]);

	const deck = decks?.find((d) => d.id === deckId);
	const current = Math.min(index, Math.max((deck?.slides.length ?? 1) - 1, 0));
	const slide = deck?.slides[current];
	useArtifactTitle(deck?.title ?? "Slides");

	const setFeedback = useCallback((id: string, feedback: DeckFeedback) => {
		if (deletedDecks.current.has(id)) return;
		setDeckFeedback((previous) => new Map(previous).set(id, { ...previous.get(id), ...feedback }));
	}, []);

	const workspaceRefs = useWorkspaceRefs();
	const workspaceImports = useRef(new Map<string, { deckId: string; slideId: string; writeAttempted?: boolean }>());
	const addObjectsRef = useRef<(objects: { key: string; object: Obj }[]) => void>(() => undefined);
	useEffect(() => {
		if (readOnly || !deck?.id || !types || !workspaceRefs.length) return;
		const target = deck.id;
		const pending = new Map(queuedWorkspaceRefs().map((ref) => [refKey(ref), ref]));
		for (const key of workspaceImports.current.keys()) pending.delete(key);
		if (!pending.size) return;
		let live = true;
		Promise.all(Array.from(pending, async ([key, ref]) => ({ key, object: await getObject(ref.type, ref.pk).catch(() => undefined) }))).then((results) => {
			if (!live || activeDeckId.current !== target) return;
			const queued = new Set(queuedWorkspaceRefs().map(refKey));
			const found = results.filter(({ key }) => queued.has(key) && !workspaceImports.current.has(key));
			const objects = found.filter((entry): entry is { key: string; object: Obj } => !!entry.object);
			if (objects.length) flushSync(() => addObjectsRef.current(objects));
			if (found.length !== objects.length) setFeedback(target, { notice: "Some objects could not be added to the deck." });
		});
		return () => {
			live = false;
		};
	}, [deck?.id, setFeedback, types, workspaceRefs]);

	const acknowledgeWorkspaceImports = (snapshot: Deck, latest = false) => {
		const acknowledged = new Set<string>();
		for (const [key, { deckId, slideId, writeAttempted }] of workspaceImports.current) {
			if (deckId !== snapshot.id) continue;
			if (!(latest && writeAttempted) && !snapshot.slides.some(({ id }) => id === slideId)) continue;
			acknowledged.add(key);
			workspaceImports.current.delete(key);
		}
		if (!acknowledged.size) return;
		const queued = queuedWorkspaceRefs();
		const remaining = queued.filter((ref) => !acknowledged.has(refKey(ref)));
		if (remaining.length === queued.length) return;
		if (remaining.length) localStorage.setItem(workspaceKey, JSON.stringify(remaining));
		else localStorage.removeItem(workspaceKey);
	};

	useEffect(() => {
		if (!deck?.id || !slide?.id || presenting) return;
		const stage = stageRef.current;
		if (!stage) return;
		const align = () => alignSlide(stage, current);
		align();
		const observer = new ResizeObserver(align);
		observer.observe(stage);
		return () => observer.disconnect();
	}, [deck?.id, slide?.id, current, presenting]);

	if (!autosave.current) autosave.current = createSlideAutosave<Deck>(async (next) => {
		try {
			const key = saveKey(next);
			for (const pending of workspaceImports.current.values()) {
				if (pending.deckId === next.id && next.slides.some(({ id }) => id === pending.slideId)) pending.writeAttempted = true;
			}
			const result = await saved.update("decks", next.id, { title: next.title, slides: next.slides, revision: revisions.current.get(next.id) ?? next.revision });
			acknowledgeWorkspaceImports(next, latestSave.current.get(next.id) === key);
			revisions.current.set(next.id, Number(result.revision ?? next.revision + 1));
			setConflicts((previous) => ({ ...previous, [next.id]: false }));
			persistedSave.current.set(next.id, key);
			if (!latestSave.current.has(next.id) || latestSave.current.get(next.id) === key) setSaveStatuses((previous) => ({ ...previous, [next.id]: `Saved at ${new Date(result.updatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` }));
		} catch (error) {
			if (error instanceof Error && /^(409|404) /.test(error.message)) setConflicts((previous) => ({ ...previous, [next.id]: true }));
			if (!latestSave.current.has(next.id) || latestSave.current.get(next.id) === saveKey(next)) setSaveStatuses((previous) => ({ ...previous, [next.id]: SLIDES_SAVE_ERROR }));
			throw error;
		}
	});

	const preserveDraft = async (snapshot: Deck) => {
		if (copying.current) return;
		const sourceSession = presentationSession.current;
		copying.current = true;
		setCopyingDraft(true);
		try {
			const copy = toDeck(await saved.create("decks", { title: `${snapshot.title} (recovered draft)`, slides: snapshot.slides }));
			acknowledgeWorkspaceImports(snapshot);
			setDecks((list) => [...(list ?? []), copy]);
			if (activePresentation.current || presentationSession.current !== sourceSession) return;
			if (activeDeckId.current === snapshot.id && latestSave.current.get(snapshot.id) === saveKey(snapshot)) {
				autosave.current?.cancel(snapshot.id);
				open(copy.id);
				setFeedback(copy.id, { notice: "Draft saved as a new deck. The shared deck was not changed." });
			} else if (activeDeckId.current === snapshot.id) setFeedback(snapshot.id, { notice: "Draft copy saved. Newer edits remain here; save another copy to keep them." });
		} catch {
			if (activeDeckId.current === snapshot.id) setFeedback(snapshot.id, { notice: "Could not save draft copy. Your draft is still here. Try again or download it." });
		} finally {
			copying.current = false;
			setCopyingDraft(false);
		}
	};

	const saveThen = (snapshot: Deck, action: () => void) => {
		const key = saveKey(snapshot);
		const sourceSession = presentationSession.current;
		void autosave.current?.flush(snapshot).then(() => {
			if (activePresentation.current || presentationSession.current !== sourceSession) return;
			if (activeDeckId.current === snapshot.id && (latestSave.current.get(snapshot.id) ?? key) === key) action();
		}).catch(() => undefined);
	};

	const clearShareSuccess = (id: string) => setDeckFeedback((previous) => {
		const feedback = previous.get(id);
		if (feedback?.share !== SLIDES_SHARE_SUCCESS) return previous;
		return new Map(previous).set(id, { ...feedback, share: undefined });
	});

	const beginDeckAction = (id: string) => {
		const action = ++actionSequence.current;
		latestDeckActions.current.set(id, action);
		clearShareSuccess(id);
		return action;
	};

	const change = (next: Deck, immediate = false) => {
		if (readOnly) return;
		setDecks((list) => (list ?? []).map((d) => (d.id === next.id ? next : d)));
		const key = saveKey(next);
		const previousKey = latestSave.current.get(next.id) ?? (deck?.id === next.id ? saveKey(deck) : undefined);
		if (previousKey !== key) {
			contentChanges.current.set(next.id, (contentChanges.current.get(next.id) ?? 0) + 1);
			setFeedback(next.id, { share: undefined });
		}
		if (immediate) beginDeckAction(next.id);
		latestSave.current.set(next.id, key);
		setFeedback(next.id, { notice: undefined, export: undefined });
		if (!immediate || (deck?.id === next.id && saveKey(deck) !== key)) {
			setSaveStatuses((previous) => ({ ...previous, [next.id]: "You have unsaved changes." }));
		}
		if (immediate) return autosave.current?.flush(next).catch(() => undefined);
		autosave.current?.schedule(next);
	};

	const open = (id: string) => {
		clearShareSuccess(activeDeckId.current);
		setFeedback(activeDeckId.current, { notice: undefined });
		setContextMenu(undefined);
		setDeckId(id);
		setFailedLink(null);
		setRetryingLink(false);
		setIndex(0);
		history.replaceState(null, "", id ? `/workspace/slidesHomeApp?deck=${id}` : "/workspace/slidesHomeApp");
	};

	const { reload } = useArtifactFile(
		"decks",
		deck?.id,
		(item) => {
			if (new URLSearchParams(location.search).get("deck") !== item.id) return;
			setFailedLink(null);
			setRetryingLink(false);
			setDecks((list) => (list?.some((d) => d.id === item.id) ? list : [...(list ?? []), toDeck(item)]));
			if (item.id !== deckId) open(item.id);
		},
		(title) => deck && change({ ...deck, title }, true),
		() => {
			setFailedLink(new URLSearchParams(location.search).get("deck"));
			setRetryingLink(false);
		},
	);

	const newDeck = async () => {
		if (creating.current) return;
		const sourceDeckId = activeDeckId.current;
		const sourceSession = presentationSession.current;
		beginDeckAction(sourceDeckId);
		creating.current = true;
		setCreatingDeck(true);
		try {
			const created = toDeck(await saved.create("decks", { title: "Untitled deck", slides: [{ id: crypto.randomUUID(), kind: "text", title: "Title", body: "" }] }));
			setDecks((list) => [...(list ?? []), created]);
			if (activeDeckId.current === sourceDeckId && !activePresentation.current && presentationSession.current === sourceSession) {
				open(created.id);
				focusTitle();
			}
		} catch {
			if (activeDeckId.current === sourceDeckId) setFeedback(sourceDeckId, { notice: "Could not create deck. Try again." });
		} finally {
			creating.current = false;
			setCreatingDeck(false);
		}
	};

	useCommands({ save: () => (deck ? change(deck, true) : newDeck()), new: () => void newDeck() });

	const removeDeck = async (id: string) => {
		beginDeckAction(id);
		try {
			await saved.remove("decks", id);
			deletedDecks.current.add(id);
			latestDeckActions.current.delete(id);
			setDeckFeedback((previous) => {
				const next = new Map(previous);
				next.delete(id);
				return next;
			});
			autosave.current?.cancel(id);
			latestSave.current.delete(id);
			persistedSave.current.delete(id);
			contentChanges.current.delete(id);
			for (const [key, pending] of workspaceImports.current) if (pending.deckId === id) workspaceImports.current.delete(key);
			setDecks((list) => (list ?? []).filter((d) => d.id !== id));
			if (activeDeckId.current === id) {
				if (activePresentation.current) stop();
				open("");
			}
		} catch {
			if (activeDeckId.current === id) setFeedback(id, { notice: "Could not delete deck. Try again." });
		}
	};

	const insert = (s: Slide, after: string | null = slide?.id ?? null, selectInserted = true) => {
		if (!deck) return;
		const anchor = after === null ? -1 : deck.slides.findIndex((item) => item.id === after);
		if (after !== null && anchor < 0) {
			setFeedback(deck.id, { notice: "The slide you dropped onto was removed." });
			return;
		}
		const slides = [...deck.slides];
		slides.splice(anchor + 1, 0, s);
		change({ ...deck, slides }, true);
		setIndex(selectInserted && !activePresentation.current && (slide?.id ?? null) === after ? anchor + 1 : slides.findIndex((item) => item.id === slide?.id));
	};

	const objectSlide = (o: Obj): Slide => {
		const t = types?.find((x) => x.apiName === o.__apiName);
		return {
			id: crypto.randomUUID(),
			kind: "object",
			title: titleOf(o, t),
			body: "",
			object: {
				type: o.__apiName,
				pk: String(o.__primaryKey),
				title: titleOf(o, t),
				props: propertiesOf(o)
					.filter(([, v]) => typeof v !== "object" || v === null)
					.slice(0, 8)
					.map(([k, v]) => [t?.properties[k]?.displayName ?? humanize(k), formatValue(v)]),
			},
		};
	};

	const addObject = (o: Obj) => insert(objectSlide(o));

	const addObjects = (objects: { key: string; object: Obj }[]) => {
		if (!deck || !objects.length) return;
		const imported = objects.map(({ key, object }) => {
			const slide = objectSlide(object);
			workspaceImports.current.set(key, { deckId: deck.id, slideId: slide.id });
			return slide;
		});
		const slides = [...deck.slides];
		const at = deck.slides.length ? current + 1 : 0;
		slides.splice(at, 0, ...imported);
		change({ ...deck, slides }, true);
		if (!activePresentation.current) setIndex(at);
	};
	addObjectsRef.current = addObjects;

	const dropObject = async (event: DragEvent<HTMLElement>) => {
		if (!event.dataTransfer.types.includes("text/uri-list")) return;
		event.preventDefault();
		if (readOnly || !deck || dragging.current) return;
		const ref = droppedObjectRef(event.dataTransfer.getData("text/uri-list"), location.origin);
		if (!ref) return;
		const target = deck.id;
		const frame = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-preview-slide-id]") : null;
		const selected = slide?.id ?? null;
		const after = frame?.dataset.previewSlideId ?? selected;
		const selectInserted = after === selected;
		try {
			const object = await getObject(ref.type, ref.pk);
			if (activeDeckId.current === target) flushSync(() => insertDroppedObject.current(object, after, selectInserted));
		} catch {
			if (activeDeckId.current === target) setFeedback(target, { notice: "Could not add the dropped object. Try again." });
		}
	};

	insertDroppedObject.current = (object, after, selectInserted) => insert(objectSlide(object), after, selectInserted);

	const restoreToolbarFocus = (id: string, target: { current: HTMLButtonElement | null }) => {
		requestAnimationFrame(() => {
			if (activeDeckId.current === id && document.activeElement === document.body) target.current?.focus();
		});
	};

	const move = (by: number) => {
		if (!deck) return;
		const target = current + by;
		if (target < 0 || target >= deck.slides.length) return;
		const reachesBoundary = by < 0 ? target === 0 : target === deck.slides.length - 1;
		const restoreFocus = reachesBoundary && document.activeElement === (by < 0 ? moveUpButton.current : moveDownButton.current);
		change({ ...deck, slides: reorderSlides(deck.slides, current, target) }, true);
		setIndex(Math.max(0, Math.min(target, deck.slides.length - 1)));
		if (restoreFocus) restoreToolbarFocus(deck.id, by < 0 ? moveDownButton : moveUpButton);
	};

	const dropSlide = (target: number) => {
		const dragged = dragging.current;
		dragging.current = null;
		if (readOnly || !deck || dragged?.deckId !== deck.id) return;
		const source = deck.slides.findIndex((s) => s.id === dragged.slideId);
		if (source < 0 || source === target) return;
		change({ ...deck, slides: reorderSlides(deck.slides, source, target) }, true);
		setIndex(current === source ? target : source < current && target >= current ? current - 1 : source > current && target <= current ? current + 1 : current);
	};

	const dragProps = (deckId: string, slideId: string, index: number) => ({
		draggable: !readOnly,
		onDragStart: (e: DragEvent<HTMLElement>) => {
			dragging.current = { deckId, slideId };
			e.dataTransfer.effectAllowed = "move";
			e.dataTransfer.setData("text/plain", String(index));
		},
		onDragOver: (e: DragEvent<HTMLElement>) => {
			if (!dragging.current) return;
			e.preventDefault();
			e.dataTransfer.dropEffect = "move";
		},
		onDrop: (e: DragEvent<HTMLElement>) => {
			e.preventDefault();
			dropSlide(index);
		},
		onDragEnd: () => {
			dragging.current = null;
		},
	});

	const removeSlide = () => {
		if (!deck || !slide) return;
		const restoreFocus = document.activeElement === deleteSlideButton.current && deck.slides.length === 1;
		change({ ...deck, slides: deck.slides.filter((s) => s.id !== slide.id) }, true);
		setIndex(Math.max(current - 1, 0));
		if (restoreFocus) restoreToolbarFocus(deck.id, textSlideButton);
	};

	const duplicateSlide = (at: number) => {
		const source = deck?.slides[at];
		if (!deck || !source) return;
		const slides = [...deck.slides];
		slides.splice(at + 1, 0, { ...structuredClone(source), id: crypto.randomUUID() });
		change({ ...deck, slides }, true);
		setIndex(at + 1);
	};

	const menuIndex = contextMenu && deck && contextMenu.deckId === deck.id ? deck.slides.findIndex((item) => item.id === contextMenu.slideId) : -1;
	useEffect(() => {
		if (!contextMenu || menuIndex < 0) return;
		const { trigger } = contextMenu;
		const dismissOnEscape = (event: globalThis.KeyboardEvent) => {
			if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
			event.preventDefault();
			event.stopPropagation();
			const focused = document.activeElement;
			if (focused === document.body || focused?.closest(".gx-sl-context-menu")) trigger?.focus();
			setContextMenu(undefined);
		};
		window.addEventListener("keydown", dismissOnEscape, true);
		return () => window.removeEventListener("keydown", dismissOnEscape, true);
	}, [contextMenu, menuIndex]);

	const openSlideMenu = (event: ReactMouseEvent, at: number) => {
		const item = deck?.slides[at];
		if (readOnly || !deck || !item) return;
		event.preventDefault();
		if (at !== current) setIndex(at);
		const trigger = event.currentTarget instanceof HTMLButtonElement ? event.currentTarget : stageRef.current;
		setContextMenu({ deckId: deck.id, slideId: item.id, trigger, targetOffset: { left: Math.max(4, Math.min(event.clientX, window.innerWidth - 188)), top: event.clientY } });
	};

	const outlineKeys = (event: KeyboardEvent<HTMLElement>, at: number, group: string) => {
		if (!deck || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
		const action = outlineAction(event.key, at, deck.slides.length, { alt: event.altKey, ctrl: event.ctrlKey, meta: event.metaKey, shift: event.shiftKey });
		if (!action || (readOnly && action.type !== "select")) return;
		event.preventDefault();
		const focusRow = (row: number) => requestAnimationFrame(() => document.querySelectorAll<HTMLElement>(`${group} > button`)[row]?.focus());
		if (action.type === "select") {
			setIndex(action.to);
			document.querySelectorAll<HTMLElement>(`${group} > button`)[action.to]?.focus();
			return;
		}
		if (action.type === "move") {
			change({ ...deck, slides: reorderSlides(deck.slides, at, action.to) }, true);
			setIndex(action.to);
			focusRow(action.to);
			return;
		}
		if (action.type === "duplicate") {
			duplicateSlide(at);
			focusRow(at + 1);
			return;
		}
		change({ ...deck, slides: deck.slides.filter((_, i) => i !== at) }, true);
		const next = Math.max(Math.min(at, deck.slides.length - 2), 0);
		setIndex(next);
		if (deck.slides.length === 1) restoreToolbarFocus(deck.id, textSlideButton);
		else focusRow(next);
	};

	const slideMenu = (at: number) => {
		if (!deck) return <Menu />;
		const last = deck.slides.length - 1;
		const slideId = deck.slides[at].id;
		const focusAfterMenu = (row: number, empty = false) => {
			if (!document.activeElement?.closest(".gx-sl-context-menu")) return;
			const id = deck.id;
			const group = contextMenu?.trigger?.classList.contains("gx-sl-thumb") ? ".gx-sl-strip" : contextMenu?.trigger?.classList.contains("gx-sl-section") ? ".gx-sl-sections" : undefined;
			requestAnimationFrame(() => {
				if (activeDeckId.current !== id || document.activeElement !== document.body) return;
				if (empty) return textSlideButton.current?.focus();
				if (group) document.querySelectorAll<HTMLElement>(`${group} > button`)[row]?.focus();
				else stageRef.current?.focus();
			});
		};
		const run = (command: "duplicate" | "up" | "down" | "delete") => {
			setContextMenu(undefined);
			if (command === "duplicate") {
				duplicateSlide(at);
				focusAfterMenu(at + 1);
				return;
			}
			if (command === "delete") {
				const remaining = deck.slides.filter((s) => s.id !== slideId);
				const next = Math.max(at - 1, 0);
				change({ ...deck, slides: remaining }, true);
				setIndex(next);
				focusAfterMenu(next, !remaining.length);
				return;
			}
			const target = command === "up" ? at - 1 : at + 1;
			if (target < 0 || target > last) return;
			change({ ...deck, slides: reorderSlides(deck.slides, at, target) }, true);
			setIndex(target);
			focusAfterMenu(target);
		};
		return (
			<Menu onKeyDown={moveDeckMenuFocus} onKeyDownCapture={guardComposingMenuActivation} onKeyUpCapture={guardComposingMenuActivation}>
				<MenuItem icon="duplicate" text="Duplicate slide" onClick={() => run("duplicate")} />
				<MenuItem icon="arrow-up" text="Move up" disabled={at === 0} onClick={() => run("up")} />
				<MenuItem icon="arrow-down" text="Move down" disabled={at >= last} onClick={() => run("down")} />
				<MenuDivider />
				<MenuItem icon="trash" intent="danger" text="Delete slide" onClick={() => run("delete")} />
			</Menu>
		);
	};

	const editSlide = (patch: Partial<Slide>) => deck && slide && change({ ...deck, slides: deck.slides.map((s) => (s.id === slide.id ? { ...s, ...patch } : s)) });

	const present = () => {
		presentationSession.current++;
		setContextMenu(undefined);
		setPresenting(true);
	};

	const stop = useCallback(() => {
		if (presentRef.current && document.fullscreenElement === presentRef.current) document.exitFullscreen().catch(() => undefined);
		setPresenting(false);
	}, []);

	const selectPresentedSlide = useCallback((next: number, count: number) => {
		const change = ++presentationFocusChange.current;
		const focused = document.activeElement;
		const needsReplacement = (next === 0 && focused === previousPresentButton.current) || (next === count - 1 && focused === nextPresentButton.current);
		setIndex(next);
		if (!needsReplacement) return;
		const session = presentRef.current;
		requestAnimationFrame(() => {
			if (!session || session !== presentRef.current || change !== presentationFocusChange.current || (document.activeElement !== document.body && document.activeElement !== focused)) return;
			const replacement = next === 0 ? nextPresentButton.current : previousPresentButton.current;
			(replacement?.disabled ? session : replacement)?.focus();
		});
	}, []);

	useEffect(() => {
		if (!presenting) {
			if (wasPresenting.current) presentButtonRef.current?.focus();
			wasPresenting.current = false;
			return;
		}
		wasPresenting.current = true;
		fullscreenEntered.current = false;
		let live = true;
		const frame = requestAnimationFrame(() => {
			const element = presentRef.current;
			element?.focus();
			element?.requestFullscreen?.().then(() => {
				if (live && activePresentation.current && document.fullscreenElement === element) fullscreenEntered.current = true;
				if (!live && !activePresentation.current && document.fullscreenElement === element) return document.exitFullscreen();
			}).catch(() => undefined);
		});
		return () => {
			live = false;
			cancelAnimationFrame(frame);
		};
	}, [presenting]);

	useEffect(() => {
		if (!presenting) return;
		const exit = () => {
			if (!document.fullscreenElement && fullscreenEntered.current) setPresenting(false);
		};
		const keys = (e: globalThis.KeyboardEvent) => {
			if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey) return;
			if (e.key === "Escape") {
				e.preventDefault();
				stop();
				return;
			}
			const presentation = presentRef.current;
			if (e.key === "Tab" && presentation && document.fullscreenElement !== presentation) {
				e.preventDefault();
				const controls = Array.from(presentation.querySelectorAll<HTMLButtonElement>(".gx-sl-present-bar button:enabled"));
				const active = document.activeElement;
				const focused = active instanceof HTMLButtonElement ? controls.indexOf(active) : -1;
				const next = e.shiftKey ? (focused <= 0 ? controls.length - 1 : focused - 1) : (focused + 1 < controls.length ? focused + 1 : 0);
				(controls[next] ?? presentation).focus();
				return;
			}
			const count = deck?.slides.length ?? 1;
			const next = presentationIndex(current, count, e.key, e.target instanceof Element && Boolean(e.target.closest("button")));
			if (next === undefined) return;
			e.preventDefault();
			selectPresentedSlide(next, count);
		};
		document.addEventListener("fullscreenchange", exit);
		document.addEventListener("keydown", keys);
		return () => {
			document.removeEventListener("fullscreenchange", exit);
			document.removeEventListener("keydown", keys);
		};
	}, [presenting, deck?.slides.length, current, selectPresentedSlide, stop]);

	const exportDocument = async (snapshot: Deck, format: "pptx" | "pdf") => {
		if (exporting || !snapshot.slides.length) return;
		setDeckExports((pending) => ({ ...pending, [snapshot.id]: format }));
		setFeedback(snapshot.id, { export: undefined });
		const key = saveKey(snapshot);
		const contentChange = contentChanges.current.get(snapshot.id) ?? 0;
		const canDownload = () => {
			if (activeDeckId.current !== snapshot.id) return false;
			if ((latestSave.current.get(snapshot.id) ?? key) === key && (contentChanges.current.get(snapshot.id) ?? 0) === contentChange) return true;
			setFeedback(snapshot.id, { export: EXPORT_CHANGED });
			return false;
		};
		try {
			if (autosave.current?.hasPendingWrite(snapshot.id) || (latestSave.current.has(snapshot.id) && persistedSave.current.get(snapshot.id) !== key)) await autosave.current?.flush(snapshot, (pending) => saveKey(pending) === key);
			if (!canDownload()) return;
			const response = await fetch(`/gotham/api/v1/decks/${encodeURIComponent(snapshot.id)}/export/${format}`);
			if (!response.ok) throw new Error("export failed");
			const blob = await response.blob();
			if (!canDownload()) return;
			const url = URL.createObjectURL(blob);
			const link = document.createElement("a");
			link.href = url;
			link.download = deckExportFilename(snapshot.title).replace(/\.json$/, `.${format}`);
			link.click();
			setTimeout(() => URL.revokeObjectURL(url), 30_000);
		} catch {
			setFeedback(snapshot.id, { export: EXPORT_FAILED });
		} finally {
			setDeckExports(({ [snapshot.id]: _completed, ...pending }) => pending);
		}
	};

	const exportJson = () => {
		if (!deck) return;
		const a = document.createElement("a");
		const url = URL.createObjectURL(new Blob([deckExportJson(deck)], { type: "application/json" }));
		a.href = url;
		a.download = deckExportFilename(deck.title);
		a.click();
		setTimeout(() => URL.revokeObjectURL(url));
	};

	const renderSlide = (s: Slide, n: number) => {
		const t = s.object ? types?.find((x) => x.apiName === s.object?.type) : undefined;
		const v = visualOf(t?.apiName, t);
		return (
			<div className={`gx-sl-slide gx-sl-kind-${s.kind}`}>
				<div className="gx-sl-band" title={deck?.title}>{deck?.title}</div>
				<div className="gx-sl-body">
					<div className="gx-sl-copy">
						<h2>{s.title || "Untitled slide"}</h2>
						{s.body && <p>{s.body}</p>}
					</div>
					{s.template?.definition && <SlideTemplatePreview template={s.template} source={s.object?.props} />}
					{s.object && (
						<div className="gx-sl-object">
							<div className="gx-sl-object-head">
								<IconFor name={v.icon} color={v.color} size={18} />
								<span title={s.object.title}>{s.object.title}</span>
								<em title={t?.displayName ?? s.object.type}>{t?.displayName ?? s.object.type}</em>
							</div>
							<dl>
								{s.object.props.map(([k, value]) => (
									<div key={k}>
										<dt>{k}</dt>
										<dd>{value}</dd>
									</div>
								))}
							</dl>
						</div>
					)}
				</div>
				<div className="gx-sl-foot">{n + 1} of {deck?.slides.length ?? 1}</div>
			</div>
		);
	};

	if (presenting && deck && slide)
		return (
			<div ref={presentRef} className="gx-sl-present" tabIndex={-1}>
				<div className="gx-sl-present-frame">{renderSlide(slide, current)}</div>
				<div className="gx-sl-present-bar" {...presentationKeys}>
					<Button ref={previousPresentButton} variant="minimal" icon="chevron-left" aria-label="Previous slide" disabled={current === 0} onClick={() => selectPresentedSlide(current - 1, deck.slides.length)} />
					<span>
						{current + 1} / {deck.slides.length}
					</span>
					<Button ref={nextPresentButton} variant="minimal" icon="chevron-right" aria-label="Next slide" disabled={current >= deck.slides.length - 1} onClick={() => selectPresentedSlide(current + 1, deck.slides.length)} />
					<Button variant="minimal" icon="cross" aria-label="Exit presentation" onClick={stop} />
				</div>
			</div>
		);

	const deckMenu = (
		<Menu className="gx-sl-decks-menu" onKeyDownCapture={guardComposingMenuActivation} onKeyUpCapture={guardComposingMenuActivation} ulRef={deckMenuRef} onKeyDown={(event) => handleSlideMenuKeys(event, () => setDeckMenuOpen(false))}>
			{decks?.map((d) => (
				<MenuItem key={d.id} icon="presentation" text={d.title} active={d.id === deckId} aria-current={d.id === deckId || undefined} onClick={() => open(d.id)} />
			))}
			{!listLoaded && <MenuItem className="gx-sl-decks-state" disabled={!listFailed} icon={listFailed ? "refresh" : <Spinner size={16} />} text={listFailed ? "Could not load decks. Retry" : "Loading decks…"} onClick={(event) => {
				if (event.currentTarget === document.activeElement) {
					const items = deckMenuItems(deckMenuRef.current);
					items[items.indexOf(event.currentTarget) + 1]?.focus();
				}
				setListFailed(false);
			}} shouldDismissPopover={false} />}
			{decks?.length || !listLoaded ? <MenuDivider /> : null}
			<MenuItem icon="add" text="New deck" onClick={newDeck} />
			{deck && <MenuItem icon="trash" intent="danger" text="Delete deck" onClick={() => setConfirmDelete({ id: deck.id, title: deck.title })} />}
		</Menu>
	);

	const done = deck?.slides.filter(filled).length ?? 0;
	const templateDefinitions = (decks ?? []).flatMap((item) => item.slides.map((entry) => entry.template?.definition)).filter((definition, index, list): definition is TemplateDefinition => Boolean(definition && list.findIndex((other) => other?.id === definition.id && other.name === definition.name) === index));
	const sharing = pendingShares.has(deckId);
	const feedback = deckFeedback.get(deckId);
	const shareStatus = sharing ? "Sharing link…" : feedback?.share;
	const displayStatus = saveStatuses[deckId] === SLIDES_SAVE_ERROR ? SLIDES_SAVE_ERROR : shareStatus || feedback?.notice || feedback?.export || saveStatuses[deckId] || "";
	const emptyDeck = <NonIdealState icon="new-text-box" title="Empty deck" description={readOnly ? undefined : "Add a text slide or an object slide."} />;

	return (
		<div className="gx-sl">
			<div role="presentation" {...deleteDialogKeys}>
				<Alert
					className="bp6-dark gx-sl-alert"
					aria-labelledby={`${deleteDialogId}-name`}
					aria-describedby={`${deleteDialogId}-description`}
					isOpen={Boolean(confirmDelete)}
					intent="danger"
					icon="trash"
					canEscapeKeyCancel
					canOutsideClickCancel
					shouldReturnFocusOnClose={false}
					confirmButtonText="Delete deck"
					cancelButtonText="Cancel"
					onOpening={(node) => node.querySelector<HTMLButtonElement>(".bp6-alert-footer button:last-child")?.focus()}
					onClosed={(node) => {
						const active = document.activeElement;
						if (active === document.body || node.contains(active)) deckMenuButton.current?.focus();
					}}
					onCancel={(event) => {
						const keyEvent = event?.nativeEvent;
						if (keyEvent instanceof window.KeyboardEvent && (keyEvent.isComposing || keyEvent.keyCode === 229)) return;
						setConfirmDelete(undefined);
					}}
					onConfirm={() => {
						const target = confirmDelete;
						setConfirmDelete(undefined);
						if (target) void removeDeck(target.id);
					}}
				>
					<span id={`${deleteDialogId}-name`} hidden>Delete deck</span>
					<p id={`${deleteDialogId}-description`}>Delete {confirmDelete?.title ? `"${confirmDelete.title}"` : "this deck"} and all of its slides? This can't be undone.</p>
				</Alert>
			</div>
			{contextMenu && menuIndex >= 0 && <ContextMenuPopover key={`${contextMenu.deckId}:${contextMenu.slideId}:${contextMenu.targetOffset.left}:${contextMenu.targetOffset.top}`} isOpen isDarkTheme autoFocus={false} shouldReturnFocusOnClose={false} onOpening={(surface) => {
				deckMenuItems(surface.querySelector<HTMLUListElement>('[role="menu"]'))[0]?.focus();
			}} onOpened={(surface) => {
				const menu = surface.querySelector<HTMLUListElement>('[role="menu"]');
				const focused = document.activeElement;
				if (menu?.contains(focused)) return;
				if (focused !== document.body && focused !== contextMenu.trigger && !surface.contains(focused)) return;
				deckMenuItems(menu)[0]?.focus();
			}} canEscapeKeyClose={false} popoverClassName="gx-sl-context-menu" targetOffset={contextMenu.targetOffset} onClose={() => setContextMenu(undefined)} content={slideMenu(menuIndex)} />}
			<header className="gx-sl-head">
				<IconFor name="presentation" color="#D275D2" />
				{deck ? (
					<EditableText className="gx-sl-title" value={deck.title} placeholder="Deck title" disabled={readOnly} onChange={(title) => change({ ...deck, title })} />
				) : (
					<span className="gx-sl-title">Slides</span>
				)}
				{deck && !readOnly && <Tag minimal>Draft</Tag>}
				{!readOnly && <Popover content={deckMenu} placement="bottom-start" minimal autoFocus={false} isOpen={deckMenuOpen} onInteraction={setDeckMenuOpen} canEscapeKeyClose={false} enforceFocus={false} onOpening={openSlideMenuSurface} onClosing={(surface) => closeSlideMenu(surface, deckMenuButton.current)} onOpened={() => {
					const items = deckMenuItems(deckMenuRef.current);
					if (items.some((item) => item === document.activeElement)) return;
					focusSlideMenu(deckMenuRef.current, deckMenuButton.current, items.find((item) => item.getAttribute("aria-current") === "true"));
				}}>
					<Button ref={deckMenuButton} {...triggerKeys} variant="minimal" size="small" icon="caret-down" aria-label="Decks" />
				</Popover>}
				<span className="gx-sl-spacer" />
				{!readOnly && (
				<>
				<SlidesStatus status={deck || !listLoaded || listFailed ? displayStatus : ""} onRetry={() => {
					if (!deck) return;
					saveButton.current?.focus();
					void change(deck, true);
				}} />
				{deck && feedback?.export && displayStatus !== feedback.export && <SlidesStatus status={feedback.export} onRetry={() => {}} />}
				{deck && feedback?.notice && displayStatus !== feedback.notice && <SlidesStatus status={feedback.notice} onRetry={() => {}} />}
				{deck && displayStatus === SLIDES_SAVE_ERROR && !sharing && shareStatus && <SlidesStatus status={shareStatus} onRetry={() => {}} />}
				{displayStatus === SLIDES_SAVE_ERROR && <span id="gx-sl-save-help" className="gx-sl-save-help">{SLIDES_SAVE_ERROR}</span>}
				<Button ref={saveButton} intent="success" text="Save" aria-describedby={displayStatus === SLIDES_SAVE_ERROR ? "gx-sl-save-help" : undefined} disabled={!deck} onClick={() => deck && change(deck, true)} />
				<Button icon="people" text="Share" aria-busy={sharing} disabled={!deck || sharing} onClick={() => {
					if (!deck || sharing || !autosave.current) return;
					const snapshot = deck;
					const key = saveKey(snapshot);
					const href = location.href;
					const request = beginDeckAction(snapshot.id);
					const contentChange = contentChanges.current.get(snapshot.id) ?? 0;
					const sameContent = () => (latestSave.current.get(snapshot.id) ?? key) === key;
					const isCurrent = () => activeDeckId.current === snapshot.id && sameContent();
					setFeedback(snapshot.id, { share: undefined });
					setPendingShares((pending) => new Map(pending).set(snapshot.id, request));
					void autosave.current.flush(snapshot, (pending) => saveKey(pending) === key)
						.then(() => {
							shareWrite.current = shareWrite.current.catch(() => undefined).then(async () => {
								if (!isCurrent() || request < copiedShareRequest.current) return;
								const feedback = await copyShareLink(navigator.clipboard, href);
								if (feedback === SLIDES_SHARE_SUCCESS) copiedShareRequest.current = request;
								if (!sameContent() || (contentChanges.current.get(snapshot.id) ?? 0) !== contentChange) return;
								if (feedback === SLIDES_SHARE_SUCCESS && (!isCurrent() || latestDeckActions.current.get(snapshot.id) !== request)) return;
								setFeedback(snapshot.id, { share: feedback });
							});
							return shareWrite.current;
						})
						.catch(() => undefined)
						.finally(() => setPendingShares((pending) => {
							if (pending.get(snapshot.id) !== request) return pending;
							const next = new Map(pending);
							next.delete(snapshot.id);
							return next;
						}));
				}} />
				</>
				)}
			</header>
			{deck && conflicts[deck.id] && !readOnly && (
				<Callout compact intent="warning" role="alert">
					The shared deck changed or was deleted. Your unsaved draft is still here; it has not overwritten the shared deck. Save a separate copy to keep both versions. Save or download your draft before closing or reloading this tab.
					<Button text="Save my draft as a new deck" loading={copyingDraft} onClick={() => void preserveDraft(deck)} />
					<Button text="Download my draft" onClick={exportJson} />
				</Callout>
			)}
			{failedLink && failedLink !== deck?.id && failedLink === new URLSearchParams(location.search).get("deck") && (
				<Callout compact intent="danger" icon="error" role="alert" className="gx-sl-link-error">
					Could not open deck. <Button {...triggerKeys} size="small" text="Retry opening deck" aria-label="Retry opening deck" loading={retryingLink} onClick={() => { deckMenuButton.current?.focus(); setRetryingLink(true); reload(); }} />
				</Callout>
			)}
			{!deck && listFailed && (
				<NonIdealState className="gx-sl-home" icon="error" title="Could not load decks" description="Try loading the deck list again." action={<Button {...triggerKeys} icon="refresh" text="Retry" onClick={() => { deckMenuButton.current?.focus(); setListFailed(false); }} />} />
			)}
			{!deck && !listLoaded && !listFailed && <div className="gx-sl-home gx-sl-loading"><Spinner size={24} aria-label="Loading decks" /></div>}
			{decks && !deck && listLoaded && !listFailed && (
				<NonIdealState className="gx-sl-home" icon="presentation" title={decks.length ? "Pick a deck" : "No decks yet"} description="Briefing decks hold text slides and object cards." action={<><Button icon="add" text="New deck" aria-busy={creatingDeck} onClick={newDeck} />{creatingDeck && <output>Creating deck…</output>}{feedback?.notice && !creatingDeck && <p role="alert">{feedback.notice}</p>}</>}>
					{decks.length > 0 && (
						<Menu className="gx-sl-picklist" onKeyDownCapture={guardComposingMenuActivation} onKeyUpCapture={guardComposingMenuActivation} onKeyDown={moveDeckMenuFocus}>
							{decks.map((d) => (
								<MenuItem key={d.id} icon="presentation" text={d.title} label={`${d.slides.length}`} onClick={() => open(d.id)} />
							))}
						</Menu>
					)}
				</NonIdealState>
			)}
			{deck && (
				<div className="gx-sl-work">
					{formOpen && (
						<>
							<nav className="gx-sl-sections" aria-label="Slides">
								<div className="gx-sl-label">Sections</div>
								{deck.slides.map((s, i) => (
									<Button variant="minimal" key={s.id} aria-pressed={i === current} className={`gx-plain gx-sl-section${i === current ? " gx-active" : ""}`} onContextMenu={(e) => openSlideMenu(e, i)} onKeyDown={(e) => outlineKeys(e, i, ".gx-sl-sections")} {...dragProps(deck.id, s.id, i)} onClick={() => { if (i === current) alignSlide(stageRef.current, i); else setIndex(i); }}>
										<span className="gx-sl-section-mark" aria-label={filled(s) ? "Complete" : undefined}>
											{filled(s) && <IconFor name="tick-circle" size={10} />}
										</span>
										<span className="gx-sl-section-index" aria-hidden="true">{i + 1}.</span>
										<span className="gx-sl-section-name" title={s.title || "Untitled slide"}>{s.title || "Untitled slide"}</span>
										<SlideTemplateOutline template={s.template} source={s.object?.props} />
									</Button>
								))}
							</nav>
							{!readOnly && (
							<section className="gx-sl-form" aria-label="Slide fields">
								{slide ? (
									<>
										<h2>{slide.title || "Untitled slide"}</h2>
										<p className="gx-sl-hint">{slide.kind === "object" ? "Object card with a caption." : "Heading and free text."}</p>
										<div className="gx-sl-meta">
											<div>
												<div className="gx-sl-label">Slide</div>
												{current + 1} of {deck.slides.length}
											</div>
											<div>
												<div className="gx-sl-label">Type</div>
												<Tag minimal>{slide.kind === "object" ? "Object" : "Text"}</Tag>
											</div>
										</div>
										<Tag minimal intent={done === deck.slides.length ? "success" : "danger"} className="gx-sl-done">
											{done}/{deck.slides.length} completed
										</Tag>
										<FormGroup label="Title" helperText="Shown as the slide heading." labelFor="gx-sl-f-title">
											<InputGroup id="gx-sl-f-title" value={slide.title} onValueChange={(title) => editSlide({ title })} />
										</FormGroup>
										<FormGroup label="Text" helperText="Body text beside the object card." labelFor="gx-sl-f-body">
											<TextArea id="gx-sl-f-body" fill rows={5} value={slide.body} onChange={(e) => editSlide({ body: e.target.value })} />
										</FormGroup>
										<SlideTemplateEditor key={`${deck.id}-${slide.id}-template`} template={slide.template} source={slide.object?.props} definitions={templateDefinitions} onChange={(template) => editSlide({ template })} />
										<SlideRelatedFields key={slide.id} template={slide.template} onChange={(template) => editSlide({ template })} onOpen={(item) => saveThen(deck, () => location.assign(relatedItemHref(item)))} />
										{slide.object && (
											<FormGroup label="Object" helperText="Linked object shown on the slide.">
												<Card className="gx-sl-linked">
													<span>{slide.object.title}</span>
													<Tooltip content="Open in Dossier" compact placement="bottom" openOnTargetFocus={false} renderTarget={({ isOpen: _open, ref: targetRef, ...targetProps }) => (
														<Button
															{...targetProps}
															ref={targetRef}
															variant="minimal"
															size="small"
															icon="document-open"
															aria-label="Open in Dossier"
															onClick={() => saveThen(deck, () => navigate(`/workspace/dossier?object=${slide.object?.type}/${encodeURIComponent(slide.object?.pk ?? "")}`))}
														/>
													)} />
												</Card>
											</FormGroup>
										)}
									</>
								) : (
									emptyDeck
								)}
							</section>
							)}
						</>
					)}
					<section className="gx-sl-main">
						<div className="gx-sl-toolbar">
							<Button variant="minimal" size="small" icon={formOpen ? "menu-closed" : "menu-open"} text={readOnly ? (formOpen ? "Hide sections" : "Show sections") : formOpen ? "Hide form" : "Show form"} onClick={() => setFormOpen(!formOpen)} />
							{!readOnly && (
							<>
							<span className="gx-sl-divider" />
							<Button ref={textSlideButton} variant="minimal" size="small" icon="new-text-box" text="Add text slide" onClick={() => insert({ id: crypto.randomUUID(), kind: "text", title: "", body: "" })} />
							<Popover
								placement="bottom-start"
								isOpen={objectPickerShown}
								onInteraction={setObjectPickerShown}
								canEscapeKeyClose={false}
								autoFocus={false}
								enforceFocus={false}
								onOpening={(surface) => {
									openSlideMenuSurface(surface);
									objectPickerOpen.current = true;
								}}
								onClosing={(surface) => {
									objectPickerOpen.current = false;
									closeSlideMenu(surface, objectPickerButton.current);
								}}
								onOpened={() => objectPickerOpen.current && focusObjectPicker(objectPickerRef.current, objectPickerButton.current)}
								content={
									<div ref={objectPickerRef} className="gx-sl-picker">
										{typesFailed ? (
											<div role="alert">
												<p>Could not load object types.</p>
												<Button {...triggerKeys} variant="minimal" icon="refresh" text="Retry object types" onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") event.stopPropagation(); }} onClick={() => { objectPickerButton.current?.focus(); setTypesFailed(false); }} />
											</div>
										) : types ? (
											<ObjectSearch placeholder="Search objects" onPick={addObject} menuClassName="gx-sl-search-menu" />
										) : (
											<output aria-label="Loading object types"><Spinner size={20} /></output>
										)}
									</div>
								}
							>
								<Button ref={objectPickerButton} {...triggerKeys} variant="minimal" size="small" icon="cube-add" text="Add object slide" />
							</Popover>
							<ButtonGroup variant="minimal">
								<Tooltip content="Move slide up" disabled={!slide || current === 0} compact placement="bottom" openOnTargetFocus={false} renderTarget={({ isOpen: _open, ref: targetRef, ...targetProps }) => (<Button {...targetProps} ref={mergeRefs(targetRef, moveUpButton)} size="small" icon="arrow-up" aria-label="Move slide up" disabled={!slide || current === 0} onClick={() => move(-1)} />)} />
								<Tooltip content="Move slide down" disabled={!slide || current >= deck.slides.length - 1} compact placement="bottom" openOnTargetFocus={false} renderTarget={({ isOpen: _open, ref: targetRef, ...targetProps }) => (<Button {...targetProps} ref={mergeRefs(targetRef, moveDownButton)} size="small" icon="arrow-down" aria-label="Move slide down" disabled={!slide || current >= deck.slides.length - 1} onClick={() => move(1)} />)} />
								<Tooltip content="Delete slide" disabled={!slide} compact placement="bottom" openOnTargetFocus={false} renderTarget={({ isOpen: _open, ref: targetRef, ...targetProps }) => (<Button {...targetProps} ref={mergeRefs(targetRef, deleteSlideButton)} size="small" icon="trash" aria-label="Delete slide" disabled={!slide} onClick={removeSlide} />)} />
							</ButtonGroup>
							</>
							)}
							<span className="gx-sl-spacer" />
							<Button variant="minimal" size="small" icon="grid-view" text="Thumbnails" aria-pressed={thumbnailsOpen} onClick={() => setThumbnailsOpen(!thumbnailsOpen)} />
							<Button ref={presentButtonRef} variant="minimal" size="small" icon="presentation" text="Present" disabled={!slide} onClick={present} />
							{!readOnly && <Popover placement="bottom-end" autoFocus={false} isOpen={exportMenuOpen} onInteraction={setExportMenuOpen} canEscapeKeyClose={false} enforceFocus={false} onOpening={openSlideMenuSurface} onClosing={(surface) => closeSlideMenu(surface, exportMenuButton.current)} onOpened={() => {
								const items = deckMenuItems(exportMenuRef.current);
								if (items.some((item) => item === document.activeElement)) return;
								focusSlideMenu(exportMenuRef.current, exportMenuButton.current);
							}} content={<Menu className="gx-sl-export-menu" onKeyDownCapture={guardComposingMenuActivation} onKeyUpCapture={guardComposingMenuActivation} ulRef={exportMenuRef} onKeyDown={(event) => handleSlideMenuKeys(event, () => setExportMenuOpen(false))}><MenuItem text="PowerPoint (.pptx)" disabled={!deck.slides.length || Boolean(exporting)} label={exporting === "pptx" ? "Exporting…" : undefined} onClick={() => void exportDocument(deck, "pptx")} /><MenuItem text="PDF (.pdf)" disabled={!deck.slides.length || Boolean(exporting)} label={exporting === "pdf" ? "Exporting…" : undefined} onClick={() => void exportDocument(deck, "pdf")} /><MenuDivider /><MenuItem text="JSON backup" onClick={exportJson} /></Menu>}><Button ref={exportMenuButton} {...triggerKeys} variant="minimal" size="small" icon="export" text="Export" /></Popover>}
						</div>
						<div className="gx-sl-canvas" onDragOver={(e) => { if (e.dataTransfer.types.includes("text/uri-list")) { e.preventDefault(); e.dataTransfer.dropEffect = readOnly || dragging.current ? "none" : "copy"; } }} onDrop={(e) => void dropObject(e)}>
							<section
								className="gx-sl-stage"
								ref={stageRef}
								aria-label="Slide preview"
								tabIndex={0}
								onKeyDown={(event) => {
									if (event.target !== event.currentTarget || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || (event.shiftKey && event.key !== " ")) return;
									const stage = event.currentTarget;
									if (stage.scrollHeight <= stage.clientHeight) return;
									const page = stage.clientHeight * 0.875;
									const targets = new Map([
										["PageDown", stage.scrollTop + page],
										["PageUp", stage.scrollTop - page],
										[" ", stage.scrollTop + (event.shiftKey ? -page : page)],
										["ArrowDown", stage.scrollTop + 40],
										["ArrowUp", stage.scrollTop - 40],
										["Home", 0],
										["End", stage.scrollHeight],
									]);
									const top = targets.get(event.key);
									if (top === undefined) return;
									event.preventDefault();
									stage.scrollTo({ top, behavior: "instant" });
								}}
							>
								{(readOnly || !formOpen) && !slide && emptyDeck}
								{deck.slides.map((item, slideIndex) => (
									<div key={item.id} data-preview-slide-id={item.id} className={`gx-sl-frame${slideIndex === current ? " gx-active" : ""}`} onContextMenu={(e) => openSlideMenu(e, slideIndex)}>
										{renderSlide(item, slideIndex)}
									</div>
								))}
							</section>
							<nav className="gx-sl-strip" aria-label="Slide thumbnails" hidden={!thumbnailsOpen}>
								{deck.slides.map((s, i) => (
									<Button variant="minimal" key={s.id} className={`gx-plain gx-sl-thumb${i === current ? " gx-active" : ""}`} onClick={() => { if (i === current) alignSlide(stageRef.current, i); else setIndex(i); }} aria-label={`Slide ${i + 1}`} aria-pressed={i === current} onContextMenu={(e) => openSlideMenu(e, i)} onKeyDown={(e) => outlineKeys(e, i, ".gx-sl-strip")} {...dragProps(deck.id, s.id, i)}>
										<span className="gx-sl-mini">
											<span className="gx-sl-mini-band" />
											<span className="gx-sl-mini-title">{s.title}</span>
											{s.object && <span className="gx-sl-mini-card" />}
										</span>
										<span className="gx-sl-thumb-cap">
											<span className="gx-sl-thumb-num">{i + 1}</span>
											<span className="gx-sl-thumb-name" title={s.title || "Untitled"}>{s.title || "Untitled"}</span>
										</span>
									</Button>
								))}
							</nav>
						</div>
					</section>
				</div>
			)}
		</div>
	);
};
