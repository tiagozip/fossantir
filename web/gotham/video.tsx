import { Button, InputGroup, Menu, MenuDivider, MenuItem, NonIdealState, Popover, Spinner, TextArea, Tooltip } from "@blueprintjs/core";
import { type ComponentProps, type ReactElement, useCallback, useEffect, useRef, useState } from "react";
import { listObjectsOrNone, type Obj, pointOf, type Saved, saved, titleOf, videoDetections } from "./api";
import { useArtifactFile } from "./files";
import { moveMenuFocus } from "./menu-exit";
import { annotationWriter } from "./video-annotation-writer";
import { detectionHistogram, type VideoDetection } from "./video-detections";
import { IconFor, navigate, PersonAvatar, useArtifactTitle, useCommands, useMe, usePeople, visualOf } from "./ui";
import "./video.css";
import { readOnly } from "./public-mode";
import "./video-frame.css";

type Source = { id: string; obj: Obj; title: string; duration: number; lon: number; lat: number; heading: number; start: number };
type Note = { id: string; t: number; text: string; by?: string; object?: string; status?: string };

const Tip = ({ label, children }: { label: string; children: (props: Record<string, unknown>) => ReactElement }) => {
	const [open, setOpen] = useState(false);
	const suppressed = useRef(false);
	useEffect(() => {
		const leave = () => {
			suppressed.current = true;
			setOpen(false);
		};
		const cancelPending = (event: KeyboardEvent) => {
			if (event.key === "Escape" && !event.isComposing && event.keyCode !== 229) suppressed.current = true;
		};
		addEventListener("popstate", leave);
		document.addEventListener("keydown", cancelPending, true);
		return () => {
			removeEventListener("popstate", leave);
			document.removeEventListener("keydown", cancelPending, true);
		};
	}, []);
	useEffect(() => {
		if (!open) return;
		const dismiss = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			if (event.isComposing || event.keyCode === 229) {
				event.stopImmediatePropagation();
				return;
			}
			if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable='true']")) {
				setOpen(false);
				return;
			}
			event.preventDefault();
			event.stopImmediatePropagation();
			setOpen(false);
		};
		document.addEventListener("keydown", dismiss, true);
		return () => document.removeEventListener("keydown", dismiss, true);
	}, [open]);
	return <Tooltip portalClassName="gx-vd-tooltip-portal" content={label} compact placement="top" hoverOpenDelay={400} openOnTargetFocus={false} isOpen={open} onInteraction={(next) => {
		if (next && suppressed.current) return;
		if (!next) suppressed.current = false;
		setOpen(next);
	}} renderTarget={({ isOpen: _open, ...props }) => children({
		...props,
		onMouseEnter: (event: unknown) => {
			suppressed.current = false;
			(props.onMouseEnter as ((entry: unknown) => void) | undefined)?.(event);
		},
	})} />;
};

const ZOOM = 15;
const speeds = [0.5, 1, 2, 4];
const qcStates = ["Unvalidated", "Validated", "Needs review"];
const pad = (n: number) => String(Math.floor(n)).padStart(2, "0");
const clock = (t: number) => `${pad(t / 60)}:${pad(t % 60)}`;
const zulu = (ms: number) => `${new Date(ms).toISOString().slice(11, 19)} Z`;
const hhmm = (ms: number) => new Date(ms).toISOString().slice(11, 19);
const tile = (z: number, x: number, y: number) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;

const seeded = (text: string) => {
	let h = 2166136261;
	for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
	return () => {
		h = Math.imul(h ^ (h >>> 15), 2246822507);
		h ^= h >>> 13;
		return (h >>> 0) / 4294967296;
	};
};

const VideoPopover = (props: ComponentProps<typeof Popover>) => {
	const popover = useRef<Popover>(null);
	const closeFocus = useRef<HTMLElement | null>(null);
	const focusAtClose = useRef<Element | null>(null);
	const closeTracking = useRef<AbortController | null>(null);
	const openingKeys = useRef(new Set<string>());
	const heldKeys = useRef(new Set<string>());
	const handleClose: NonNullable<ComponentProps<typeof Popover>["onClose"]> = (event) => {
		for (const key of openingKeys.current) heldKeys.current.add(key);
		const native = event?.nativeEvent ?? event;
		const target = native?.target;
		const outside = target instanceof HTMLElement && !popover.current?.popoverElement?.contains(target);
		focusAtClose.current = document.activeElement;
		const trigger = popover.current?.targetRef.current?.querySelector<HTMLElement>("button");
		const escapeKey = native instanceof KeyboardEvent && native.key === "Escape";
		const sentinel = target instanceof Element && target.matches(".bp6-overlay-start-focus-trap, .bp6-overlay-end-focus-trap");
		closeFocus.current = escapeKey || sentinel ? trigger ?? null : outside ? target.closest<HTMLElement>("input, textarea, button, a[href], [tabindex], [contenteditable=true]") ?? trigger ?? null : trigger ?? null;
		closeTracking.current?.abort();
		const tracking = new AbortController();
		closeTracking.current = tracking;
		const overlay = popover.current?.popoverElement?.closest(".bp6-overlay");
		for (const trap of overlay?.querySelectorAll<HTMLElement>(".bp6-overlay-start-focus-trap, .bp6-overlay-end-focus-trap") ?? []) trap.inert = true;
		document.addEventListener("pointerdown", (pointer) => {
			if (!(pointer.target instanceof Element) || overlay?.contains(pointer.target)) return;
			const next = pointer.target.closest<HTMLElement>('button, input, textarea, select, a[href], [tabindex], [contenteditable="true"]');
			if (!next || next === closeFocus.current) return;
			focusAtClose.current = closeFocus.current;
			closeFocus.current = next;
		}, { capture: true, signal: tracking.signal });
		let tabbing = false;
		let anchoringTab = false;
		document.addEventListener("click", (click) => {
			if (!(click.target instanceof Node) || !popover.current?.popoverElement?.contains(click.target)) return;
			click.preventDefault();
			click.stopImmediatePropagation();
		}, { capture: true, signal: tracking.signal });
		document.addEventListener("keydown", (key) => {
			tabbing = key.key === "Tab";
			const active = document.activeElement;
			if (tabbing && trigger?.isConnected && (active === focusAtClose.current || overlay?.contains(active) || ((escapeKey || sentinel) && active === document.body))) {
				anchoringTab = true;
				trigger.focus();
				anchoringTab = false;
				focusAtClose.current = trigger;
				return;
			}
			if (!["Enter", " "].includes(key.key) || !(key.target instanceof Node) || !popover.current?.popoverElement?.contains(key.target)) return;
			key.preventDefault();
			key.stopImmediatePropagation();
		}, { capture: true, signal: tracking.signal });
		document.addEventListener("focusin", (focus) => {
			const next = focus.target;
			if (!tabbing || anchoringTab || !(next instanceof HTMLElement) || next.matches(".bp6-overlay-start-focus-trap, .bp6-overlay-end-focus-trap") || popover.current?.popoverElement?.contains(next)) return;
			tabbing = false;
			closeFocus.current = next;
		}, { signal: tracking.signal });
		props.onClose?.(event);
	};
	useEffect(() => {
		const target = popover.current?.targetRef.current;
		if (!target) return;
		const onKey = (event: KeyboardEvent) => {
			if (!popover.current?.state.isOpen || !["Escape", "Enter", " "].includes(event.key)) return;
			if (event.isComposing || event.keyCode === 229) return;
			event.preventDefault();
			event.stopImmediatePropagation();
			popover.current.setState({ isOpen: false });
			handleClose(event as unknown as React.SyntheticEvent<HTMLElement>);
		};
		target.addEventListener("keydown", onKey, true);
		return () => target.removeEventListener("keydown", onKey, true);
	});
	useEffect(() => () => closeTracking.current?.abort(), []);
	useEffect(() => {
		const leave = () => {
			if (!popover.current?.state.isOpen) return;
			popover.current.setState({ isOpen: false });
			handleClose(undefined);
		};
		addEventListener("popstate", leave);
		return () => removeEventListener("popstate", leave);
	});
	useEffect(() => {
		const held = heldKeys.current;
		const opening = openingKeys.current;
		const target = popover.current?.targetRef.current;
		const onKeyDown = (event: KeyboardEvent) => {
			const content = popover.current?.popoverElement;
			if ((event.isComposing || event.keyCode === 229) && popover.current?.state.isOpen && event.target instanceof Node && content?.contains(event.target)) {
				event.stopImmediatePropagation();
				return;
			}
			if (event.key === "Tab" && popover.current?.state.isOpen && event.target instanceof Node && content?.closest(".bp6-overlay")?.contains(event.target)) {
				if (content.querySelector("input")) {
					const internal = Array.from(content.querySelectorAll<HTMLElement>('button, input, textarea, select, a[href], [tabindex]')).filter((element) => element.tabIndex >= 0 && !element.closest('[disabled], [aria-disabled="true"], [inert]') && element.getClientRects().length > 0);
					const edge = event.shiftKey ? internal[0] : internal.at(-1);
					if (event.target !== edge) return;
				}
				event.preventDefault();
				const trigger = target?.querySelector<HTMLElement>("button");
				const controls = Array.from(document.querySelectorAll<HTMLElement>('button, input, textarea, select, a[href], [tabindex]')).filter((element) => element.tabIndex >= 0 && !element.closest('.bp6-overlay, [inert], [disabled], [aria-disabled="true"]') && element.getClientRects().length > 0);
				const index = trigger ? controls.indexOf(trigger) : -1;
				const next = index >= 0 ? controls[index + (event.shiftKey ? -1 : 1)] ?? trigger : trigger;
				popover.current.setState({ isOpen: false });
				handleClose(event as unknown as React.SyntheticEvent<HTMLElement>);
				closeFocus.current = next ?? null;
				next?.focus();
				return;
			}
			if (!["Enter", " "].includes(event.key) || !(event.target instanceof Node)) return;
			if (!popover.current?.state.isOpen) {
				if (target?.contains(event.target)) opening.add(event.key);
				return;
			}
			const overlay = popover.current.popoverElement?.closest(".bp6-overlay");
			if (overlay?.contains(event.target) || target?.contains(event.target)) held.add(event.key);
		};
		const onKeyUp = (event: KeyboardEvent) => {
			if (held.has(event.key) || opening.has(event.key)) setTimeout(() => {
				held.delete(event.key);
				opening.delete(event.key);
			}, 0);
		};
		const onBlur = () => {
			held.clear();
			opening.clear();
		};
		const onClick = (event: MouseEvent) => {
			if (event.detail !== 0 || held.size === 0 || popover.current?.state.isOpen) return;
			event.preventDefault();
			event.stopImmediatePropagation();
		};
		document.addEventListener("keydown", onKeyDown, true);
		document.addEventListener("keyup", onKeyUp, true);
		window.addEventListener("blur", onBlur);
		target?.addEventListener("click", onClick, true);
		return () => {
			document.removeEventListener("keydown", onKeyDown, true);
			document.removeEventListener("keyup", onKeyUp, true);
			window.removeEventListener("blur", onBlur);
			target?.removeEventListener("click", onClick, true);
		};
	});
	return <Popover enforceFocus={false} portalClassName="gx-vd-portal" modifiers={{ preventOverflow: { options: { altAxis: true, tether: false, padding: { top: 8, bottom: 8, left: 0, right: 0 } } } }} {...props} ref={popover} onOpening={(element) => {
		for (const trap of element.closest(".bp6-overlay")?.querySelectorAll<HTMLElement>(".bp6-overlay-start-focus-trap, .bp6-overlay-end-focus-trap") ?? []) trap.inert = false;
		closeTracking.current?.abort();
		closeTracking.current = null;
		props.onOpening?.(element);
	}} onOpened={(element) => {
		const active = document.activeElement;
		if (active?.matches(".bp6-overlay-start-focus-trap, .bp6-overlay-end-focus-trap") && element.closest(".bp6-overlay")?.contains(active) && !element.querySelector("input")) {
			element.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')?.focus();
		}
		props.onOpened?.(element);
	}} onClose={handleClose} onClosed={(element) => {
		closeTracking.current?.abort();
		closeTracking.current = null;
		const active = document.activeElement;
		const trigger = popover.current?.targetRef.current?.querySelector<HTMLElement>("button");
		if (closeFocus.current?.isConnected && (active === document.body || active === trigger || active === closeFocus.current || active === focusAtClose.current || (active instanceof Node && element.contains(active)))) closeFocus.current.focus();
		closeFocus.current = null;
		focusAtClose.current = null;
		props.onClosed?.(element);
	}} />;
};

const sourceWarning = "Save changes before opening the source.";

export const Video = () => {
	const [sources, setSources] = useState<Source[]>();
	const [sourceLoadFailed, setSourceLoadFailed] = useState(false);
	const [clipLoadFailed, setClipLoadFailed] = useState(false);
	const [clipRetryPending, setClipRetryPending] = useState(() => Boolean(new URLSearchParams(location.search).get("clip")));
	const [airports, setAirports] = useState<Obj[]>([]);
	const [assets, setAssets] = useState<Obj[]>([]);
	const [assetLoad, setAssetLoad] = useState<"loading" | "failed" | "ready">("loading");
	const objects = [...airports, ...assets];
	const [clips, setClips] = useState<Saved[]>([]);
	const [detections, setDetections] = useState<VideoDetection[]>([]);
	const [detectionLoad, setDetectionLoad] = useState<"loading" | "ready" | "failed">("loading");
	const [detectionRetry, setDetectionRetry] = useState(0);
	const [clipListState, setClipListState] = useState<"loading" | "failed" | "ready">("loading");
	const [clip, setClip] = useState<Saved>();
	const [draftNotes, setDraftNotes] = useState<Note[]>();
	const writer = useRef<ReturnType<typeof annotationWriter<Note, Saved>>>(undefined);
	const [active, setActive] = useState<string>();
	const [time, setTime] = useState(0);
	const [playing, setPlaying] = useState(false);
	const [speed, setSpeed] = useState(1);
	const [note, setNote] = useState("");
	const noteInput = useRef<HTMLInputElement>(null);
	const noteEditor = useRef<HTMLTextAreaElement>(null);
	const [markIn, setMarkIn] = useState<number>();
	const [openNote, setOpenNote] = useState<string>();
	const [notesShown, setNotesShown] = useState(true);
	const [query, setQuery] = useState("");
	const linkSearch = useRef<HTMLInputElement>(null);
	const [message, setMessage] = useState("");
	const canvas = useRef<HTMLCanvasElement>(null);
	const tiles = useRef(new Map<string, HTMLImageElement>());
	const timeline = useRef<HTMLDivElement>(null);
	const selectionVersion = useRef(0);
	const historyClip = useRef(new URLSearchParams(location.search).get("clip"));
	const cutting = useRef(false);
	const sourceRetryFocus = useRef(false);
	const sourceRetryButton = useRef<HTMLButtonElement>(null);
	const clipRetryFocus = useRef(false);
	const clipRetryButton = useRef<HTMLButtonElement>(null);
	const clipListRetryFocus = useRef(false);
	const clipListRetryButton = useRef<HTMLButtonElement>(null);
	const detectionRetryFocus = useRef(false);
	const detectionRetryButton = useRef<HTMLButtonElement>(null);

	useEffect(() => {
		if (!detectionRetryFocus.current || detectionLoad === "loading") return;
		detectionRetryFocus.current = false;
		if (document.activeElement !== document.body) return;
		if (detectionLoad === "failed") detectionRetryButton.current?.focus();
		else timeline.current?.focus();
	}, [detectionLoad]);

	useEffect(() => {
		if (!clipListRetryFocus.current || clipListState === "loading") return;
		clipListRetryFocus.current = false;
		if (document.activeElement !== noteInput.current && document.activeElement !== document.body) return;
		if (clipListState === "failed") clipListRetryButton.current?.focus();
	}, [clipListState]);

	useEffect(() => {
		const cancelRetryFocus = () => {
			sourceRetryFocus.current = false;
			clipRetryFocus.current = false;
			detectionRetryFocus.current = false;
			clipListRetryFocus.current = false;
		};
		document.addEventListener("focusin", cancelRetryFocus, true);
		document.addEventListener("pointerdown", cancelRetryFocus, true);
		window.addEventListener("blur", cancelRetryFocus);
		return () => {
			document.removeEventListener("focusin", cancelRetryFocus, true);
			document.removeEventListener("pointerdown", cancelRetryFocus, true);
			window.removeEventListener("blur", cancelRetryFocus);
		};
	}, []);

	useEffect(() => {
		if (!sourceRetryFocus.current || (!sourceLoadFailed && !sources)) return;
		sourceRetryFocus.current = false;
		if (document.activeElement !== document.body) return;
		if (sourceLoadFailed) sourceRetryButton.current?.focus();
		else timeline.current?.focus();
	}, [sourceLoadFailed, sources]);

	useEffect(() => {
		if (!clipRetryFocus.current || clipRetryPending || (!clipLoadFailed && !sourceLoadFailed && !sources)) return;
		clipRetryFocus.current = false;
		if (document.activeElement !== document.body) return;
		if (clipLoadFailed) clipRetryButton.current?.focus();
		else if (sourceLoadFailed) sourceRetryButton.current?.focus();
		else timeline.current?.focus();
	}, [clipLoadFailed, clipRetryPending, sourceLoadFailed, sources]);

	useEffect(() => {
		if (sourceLoadFailed) return;
		let current = true;
		listObjectsOrNone("airports").then(({ data: airports }) => {
			if (!current) return;
			const built = airports.flatMap((obj, i): Source[] => {
				const point = pointOf(obj);
				if (!point) return [];
				return [{ id: `feed-${obj.__primaryKey}`, obj, title: `${titleOf(obj)} apron camera`, duration: 120 + (i % 4) * 60, lon: point[0], lat: point[1], heading: (i * 47) % 360, start: Date.UTC(2026, 10, 28, 14 + (i % 5), (i * 13) % 60) }];
			}).slice(0, 10);
			setSources(built);
			setAirports(airports);
			setActive((a) => a ?? built[0]?.id);
		}).catch(() => {
			if (current) setSourceLoadFailed(true);
		});
		return () => { current = false; };
	}, [sourceLoadFailed]);

	useEffect(() => {
		if (assetLoad !== "loading" || !sources?.length) return;
		let current = true;
		listObjectsOrNone("tracked_assets", 40).then(({ data }) => {
			if (!current) return;
			setAssets(data);
			setAssetLoad("ready");
		}).catch(() => {
			if (current) setAssetLoad("failed");
		});
		return () => { current = false; };
	}, [assetLoad, sources]);

	useEffect(() => {
		const source = sources?.find((candidate) => candidate.id === active);
		if (!source) {
			setDetections([]);
			setDetectionLoad("ready");
			return;
		}
		setDetectionLoad("loading");
		let current = true;
		videoDetections.list(source.id, new Date(source.start).toISOString(), new Date(source.start + source.duration * 1000).toISOString(), detectionRetry).then((items) => {
			if (!current) return;
			setDetections(items);
			setDetectionLoad("ready");
		}).catch(() => {
			if (current) setDetectionLoad("failed");
		});
		return () => { current = false; };
	}, [active, detectionRetry, sources]);

	useEffect(() => {
		if (clipListState !== "loading" || !sources?.length) return;
		let current = true;
		saved.list("clips").then((list) => {
			if (!current) return;
			setClips((all) => [...list.filter((item) => !all.some((clip) => clip.id === item.id)), ...all]);
			setClipListState("ready");
		}).catch(() => {
			if (current) setClipListState("failed");
		});
		return () => { current = false; };
	}, [clipListState, sources]);

	const source = sources?.find((s) => s.id === active);
	const notes = (draftNotes ?? ((clip?.annotations ?? []) as Note[])).slice().sort((a, b) => a.t - b.t);
	const find = usePeople(notes.map((n) => n.by));
	const me = useMe();
	useArtifactTitle(clip ? String(clip.title) : "Video");

	const openClip = (item: Saved) => {
		selectionVersion.current++;
		setDraftNotes(writer.current?.open(item, (item.annotations ?? []) as Note[]));
		setClipLoadFailed(false);
		setClipRetryPending(false);
		setClip(item);
		setActive(String(item.sourceId));
		setTime(Number(item.start ?? 0));
		setPlaying(false);
		setMarkIn(undefined);
		setOpenNote(undefined);
		setNote("");
		setQuery("");
		const status = writer.current?.status();
		setMessage(status === "failed" ? "Could not save" : status === "saving" ? "Saving…" : "");
	};

	const clipFile = useArtifactFile("clips", clip?.id, openClip, (title) => {
		setClip((c) => c && { ...c, title });
		setClips((all) => all.map((c) => (c.id === clip?.id ? { ...c, title } : c)));
	}, () => {
		setClipLoadFailed(true);
		setClipRetryPending(false);
	});

	const remember = (item: Saved) => {
		setClips((all) => [...all.filter((c) => c.id !== item.id), item]);
		setClip(item);
		setMessage((current) => current === "Could not save clip" || (current === sourceWarning && hasUnsavedWork()) ? current : `Saved ${new Date(item.updatedAt).toLocaleTimeString()}`);
	};

	const hasUnsavedWork = useCallback(() => {
		const editor = noteEditor.current;
		return Boolean(cutting.current || writer.current?.hasUnsaved() || (editor && editor.value !== editor.defaultValue) || noteInput.current?.value.trim());
	}, []);
	const clearSourceWarning = () => {
		if (!hasUnsavedWork()) setMessage((current) => current === sourceWarning ? "" : current);
	};
	const saveContext = useRef({ source, remember });
	saveContext.current = { source, remember };
	if (!writer.current) {
		writer.current = annotationWriter<Note, Saved>(
			async (annotations) => {
				const current = saveContext.current.source;
				if (!current) throw new Error("No source selected");
				return saved.create("clips", { title: current.title, sourceId: current.id, start: 0, end: current.duration, annotations });
			},
			(id, annotations) => saved.update("clips", id, { annotations }),
			(item, selected) => {
				const wanted = new URLSearchParams(location.search).get("clip");
				if (selected && (!wanted || wanted === item.id)) saveContext.current.remember(item);
				else {
					setClips((all) => [...all.filter((c) => c.id !== item.id), item]);
					clearSourceWarning();
				}
			},
			(selected) => selected && setMessage("Could not save"),
		);
	}
	const saveNotes = (next: Note[]) => {
		if (readOnly) return;
		if (!source) return;
		setDraftNotes(next);
		setMessage("Saving…");
		const pending = writer.current?.save(next, (annotations) => saved.create("clips", { title: source.title, sourceId: source.id, start: 0, end: source.duration, annotations }));
		writer.current?.rememberDraft(source.id);
		return pending;
	};
	useCommands({
		save: () => {
			if (sourceLoadFailed || clipLoadFailed || clipRetryPending || !sources?.length) return;
			saveNotes(writer.current?.notes() ?? notes);
		},
	});

	useEffect(() => {
		const beforeUnload = (event: BeforeUnloadEvent) => {
			if (!hasUnsavedWork()) return;
			event.preventDefault();
			event.returnValue = "";
		};
		addEventListener("beforeunload", beforeUnload);
		return () => removeEventListener("beforeunload", beforeUnload);
	}, [hasUnsavedWork]);

	useEffect(() => {
		if (message === sourceWarning && !note.trim() && !hasUnsavedWork()) setMessage("");
	}, [message, note, hasUnsavedWork]);

	const resetClip = useCallback((sourceId = active) => {
		selectionVersion.current++;
		setDraftNotes(writer.current?.openDraft(sourceId));
		setClip(writer.current?.clip());
		setTime(0);
		setPlaying(false);
		setMarkIn(undefined);
		setOpenNote(undefined);
		setNote("");
		setQuery("");
		const status = writer.current?.status();
		setMessage(status === "failed" ? "Could not save" : status === "saving" ? "Saving…" : "");
		const url = new URL(location.href);
		if (url.searchParams.has("clip")) {
			url.searchParams.delete("clip");
			history.replaceState(history.state, "", `${url.pathname}${url.search}${url.hash}`);
		}
	}, [active]);

	useEffect(() => {
		historyClip.current = new URLSearchParams(location.search).get("clip");
		const leave = () => {
			const wanted = new URLSearchParams(location.search).get("clip");
			const previous = historyClip.current;
			historyClip.current = wanted;
			if (wanted !== previous) selectionVersion.current++;
			if (wanted !== clip?.id && document.activeElement === noteEditor.current) noteEditor.current?.blur();
			clipRetryFocus.current = false;
			setClipLoadFailed(false);
			setClipRetryPending(Boolean(wanted && wanted !== clip?.id));
			if (!wanted && clip?.id) resetClip();
		};
		addEventListener("popstate", leave);
		return () => removeEventListener("popstate", leave);
	}, [clip?.id, resetClip]);

	useEffect(() => {
		if (!playing || !source) return;
		let last = performance.now();
		let frame = requestAnimationFrame(function step(now) {
			const dt = ((now - last) / 1000) * speed;
			last = now;
			setTime((t) => {
				if (t + dt < source.duration) return t + dt;
				setPlaying(false);
				return source.duration;
			});
			frame = requestAnimationFrame(step);
		});
		return () => cancelAnimationFrame(frame);
	}, [playing, speed, source]);

	useEffect(() => {
		const el = canvas.current;
		const ctx = el?.getContext("2d");
		if (!el || !ctx || !source) return;
		const n = 2 ** ZOOM;
		const rad = (source.lat * Math.PI) / 180;
		const travel = (time / source.duration) * 900;
		const angle = (source.heading * Math.PI) / 180;
		const wx = ((source.lon + 180) / 360) * n * 256 + Math.cos(angle) * (travel - 450);
		const wy = ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n * 256 + Math.sin(angle) * (travel - 450);
		const left = wx - el.width / 2;
		const top = wy - el.height / 2;
		ctx.fillStyle = "#0e1013";
		ctx.fillRect(0, 0, el.width, el.height);
		const redraw = () => setTime((t) => t + 1e-9);
		for (let ty = Math.floor(top / 256); ty <= Math.floor((top + el.height) / 256); ty++) {
			for (let tx = Math.floor(left / 256); tx <= Math.floor((left + el.width) / 256); tx++) {
				const key = `${tx}/${ty}`;
				const cached = tiles.current.get(key);
				const img = cached ?? new Image();
				if (!cached) {
					img.onload = redraw;
					img.src = tile(ZOOM, tx, ty);
					tiles.current.set(key, img);
				}
				if (img.complete && img.naturalWidth) ctx.drawImage(img, tx * 256 - left, ty * 256 - top);
			}
		}
		const cx = el.width / 2;
		const cy = el.height / 2;
		ctx.strokeStyle = "rgba(246, 247, 249, 0.85)";
		ctx.lineWidth = 1.5;
		ctx.beginPath();
		for (const [dx, dy] of [
			[1, 0],
			[-1, 0],
			[0, 1],
			[0, -1],
		]) {
			ctx.moveTo(cx + dx * 10, cy + dy * 10);
			ctx.lineTo(cx + dx * 26, cy + dy * 26);
		}
		ctx.stroke();
		ctx.beginPath();
		ctx.moveTo(cx - 170, 40);
		ctx.lineTo(cx + 170, 40);
		for (let i = -8; i <= 8; i++) {
			ctx.moveTo(cx + i * 20, 40);
			ctx.lineTo(cx + i * 20, i % 4 === 0 ? 30 : 35);
		}
		ctx.stroke();
		ctx.shadowColor = "#000";
		ctx.shadowBlur = 3;
		ctx.fillStyle = "#f6f7f9";
		ctx.font = "600 14px 'Courier New', monospace";
		const hud = [`HDG ${String(Math.round(source.heading)).padStart(3, "0")}`, "ALT  120M", `LAT ${source.lat.toFixed(4)}`, `LON ${source.lon.toFixed(4)}`];
		for (const [i, line] of hud.entries()) ctx.fillText(line, 24, 70 + i * 18);
		const right = [`CAM  ${source.id.toUpperCase()}`, `FOV  ${(18 + (source.heading % 7)).toFixed(1)}`, `ZM   ${ZOOM}`, `SPD  ${speed}X`];
		for (const [i, line] of right.entries()) ctx.fillText(line, el.width - 170, el.height - 92 + i * 18);
		ctx.fillText(`REC ${zulu(source.start + time * 1000)}`, 24, el.height - 24);
		ctx.shadowBlur = 0;
		for (const a of notes) {
			if (Math.abs(a.t - time) > 6) continue;
			const r = seeded(a.id);
			const x = cx + (r() - 0.5) * el.width * 0.6;
			const y = cy + (r() - 0.5) * el.height * 0.5;
			ctx.fillStyle = a.id === openNote ? "#fbb360" : "#c87619";
			ctx.beginPath();
			ctx.moveTo(x - 9, y - 8);
			ctx.lineTo(x + 9, y - 8);
			ctx.lineTo(x, y + 6);
			ctx.closePath();
			ctx.fill();
			ctx.fillStyle = "#f6f7f9";
			ctx.font = "600 13px source-sans-pro, sans-serif";
			ctx.shadowBlur = 3;
			ctx.fillText(a.text.slice(0, 28), x + 12, y + 4);
			ctx.shadowBlur = 0;
		}
	}, [time, source, notes, openNote, speed]);

	const seek = (t: number) => setTime(Math.max(0, Math.min(source?.duration ?? 0, t)));

	const togglePlayback = () => {
		if (!source) return;
		if (!playing && time >= source.duration) seek(0);
		setPlaying(!playing);
	};

	const addNote = () => {
		if (!note.trim() || !source) return;
		const id = crypto.randomUUID();
		saveNotes([...(writer.current?.notes() ?? notes), { id, t: Math.round(time * 10) / 10, text: note.trim(), status: "Unvalidated", by: me?.id }]);
		setNotesShown(true);
		setOpenNote(id);
		setNote("");
	};
	const patchNote = (id: string, patch: Partial<Note>) => saveNotes((writer.current?.notes() ?? notes).map((n) => (n.id === id ? { ...n, ...patch } : n)));

	const cut = async () => {
		if (readOnly) return;
		if (!source || cutting.current) return;
		if (markIn === undefined) {
			setMarkIn(time);
			setMessage((current) => current === "Clip is too short" ? "" : current);
			return;
		}
		const [rawStart, rawEnd] = [Math.min(markIn, time), Math.max(markIn, time)];
		setMarkIn(undefined);
		setMessage((current) => current === "Could not save clip" ? "" : current);
		if (rawEnd - rawStart < 0.5) return setMessage("Clip is too short");
		const [start, end] = [Math.round(rawStart * 10) / 10, Math.round(rawEnd * 10) / 10];
		const version = selectionVersion.current;
		const urlClip = new URLSearchParams(location.search).get("clip");
		const annotationsBeforeCut = writer.current?.notes();
		cutting.current = true;
		const result = await saved
			.create("clips", { title: `${source.title} ${clock(start)}`, sourceId: source.id, start, end, annotations: (annotationsBeforeCut ?? notes).filter((n) => n.t >= start && n.t <= end).sort((a, b) => a.t - b.t) })
			.catch(() => undefined);
		cutting.current = false;
		clearSourceWarning();
		if (version !== selectionVersion.current || new URLSearchParams(location.search).get("clip") !== urlClip) {
			if (result) setClips((all) => [...all.filter((c) => c.id !== result.id), result]);
			else setMessage("Could not save clip");
			return;
		}
		if (!result) return setMessage("Could not save clip");
		const editor = noteEditor.current;
		if (writer.current?.notes() !== annotationsBeforeCut || (editor && editor.value !== editor.defaultValue) || noteInput.current?.value.trim()) {
			setClips((all) => [...all.filter((c) => c.id !== result.id), result]);
			return;
		}
		if (result) {
			selectionVersion.current++;
			writer.current?.open(result, (result.annotations ?? []) as Note[]);
			setDraftNotes(undefined);
			remember(result);
		}
	};

	useEffect(() => {
		const key = (event: KeyboardEvent) => {
			if (sourceLoadFailed || clipLoadFailed || clipRetryPending || !sources?.length) return;
			if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey) return;
			if ((event.target as HTMLElement)?.closest?.("input, textarea, select, a[href], [contenteditable], button, [role='button'], [role='slider'], [role='menu'], [role='menuitem']")) return;
			if (event.key === " ") {
				event.preventDefault();
				if (!event.repeat) togglePlayback();
			}
			if (event.key === "Escape" && markIn !== undefined) setMarkIn(undefined);
			if (event.key === "ArrowLeft") seek(time - 15);
			if (event.key === "ArrowRight") seek(time + 15);
			if (!event.repeat && event.key.toLowerCase() === "i") cut();
		};
		addEventListener("keydown", key);
		return () => removeEventListener("keydown", key);
	});

	if (clipLoadFailed) return <div className="gx-vd-loading"><NonIdealState icon="error" title="Could not load clip" description={<span role="alert">The requested clip is unavailable.</span>} action={<Button ref={clipRetryButton} text="Retry" onClick={() => {
		clipRetryFocus.current = document.activeElement === clipRetryButton.current;
		setClipLoadFailed(false);
		setClipRetryPending(true);
		clipFile.reload();
	}} />} /></div>;
	if (clipRetryPending) return <output className="gx-vd-loading" aria-busy="true" aria-label="Loading clip"><Spinner size={24} /></output>;
	if (sourceLoadFailed) {
		return (
			<div className="gx-vd-loading">
				<NonIdealState icon="error" title="Could not load video sources" description={<span role="alert">Video sources are unavailable.</span>} action={<Button ref={sourceRetryButton} text="Retry" onClick={() => {
					sourceRetryFocus.current = document.activeElement === sourceRetryButton.current;
					setSourceLoadFailed(false);
				}} />} />
			</div>
		);
	}
	if (!sources) return <output className="gx-vd-loading" aria-busy="true" aria-label="Loading video sources"><Spinner size={24} /></output>;
	if (!sources.length) return <div className="gx-vd-loading"><NonIdealState icon="video" title="No video sources" description="Cameras appear here for airports that have a location." /></div>;

	const pickSource = (id: string) => {
		if (id === active && clip) writer.current?.detachDraft(id);
		setActive(id);
		resetClip(id);
	};
	const needle = query.trim().toLowerCase();
	const linkable = objects.filter((o) => !needle || titleOf(o).toLowerCase().includes(needle)).slice(0, 30);
	const sourceClips = clips.filter((c) => c.sourceId === active && !c.inTrash);
	const duration = source?.duration ?? 1;
	const pct = (t: number) => `${(t / duration) * 100}%`;
	const histogram = detectionHistogram(detections.filter((detection) => detection.sourceId === source?.id), source?.start ?? 0, duration);
	const tickEvery = duration > 200 ? 30 : 15;
	const ticks = Array.from({ length: Math.floor(duration / tickEvery) + 1 }, (_, i) => i * tickEvery);

	return (
		<div className="gx-vd">
			<aside className="gx-vd-panel" aria-label="Tagging">
				<header className="gx-vd-panel-head">
					<IconFor name="tag" size={16} />
					<span className="gx-vd-panel-title">Tagging</span>
				</header>
				<div className="gx-vd-panel-bar">
					{!readOnly && <VideoPopover
						minimal
						placement="bottom-start"
						content={
							<Menu onKeyDown={moveMenuFocus}>
								<MenuItem icon="floppy-disk" text="Save clip" disabled={!source} onClick={() => saveNotes(writer.current?.notes() ?? notes)} />
								<MenuItem icon="cut" text={markIn === undefined ? "Mark in" : `Mark out (in at ${clock(markIn)})`} onClick={cut} />
								{markIn !== undefined && <MenuItem icon="cross" text="Cancel clip" onClick={() => setMarkIn(undefined)} />}
							</Menu>
						}
					>
						<Button size="small" variant="minimal" icon="tick-circle" endIcon="caret-down" text="Actions" />
					</VideoPopover>}
					<span className="gx-vd-bar-label">Source</span>
					<VideoPopover
						disabled={readOnly}
						minimal
						placement="bottom-start"
						className="gx-vd-source-picker"
						content={
							<Menu className="gx-vd-source-menu" onKeyDown={moveMenuFocus}>
								{sources.map((s) => (
									<MenuItem key={s.id} icon="video" text={s.title} label={clock(s.duration)} active={s.id === active} onClick={() => pickSource(s.id)} />
								))}
							</Menu>
						}
					>
						<Button size="small" variant="minimal" className="gx-vd-select" disabled={readOnly} endIcon="caret-down" text={source?.title ?? "Pick a source"} />
					</VideoPopover>
				</div>
				<div className="gx-vd-context">
					Tagging to
					<span className="gx-vd-context-pill">
						<IconFor name="film" size={12} />
						<span className="gx-vd-context-title">{clip ? String(clip.title) : "New clip"}</span>
						{clip && !readOnly && (
							<Tip label="Close clip">{(tip) => <Button {...tip} variant="minimal" className="gx-plain" aria-label="Close clip" onClick={(event) => {
								if (document.activeElement === event.currentTarget) timeline.current?.focus();
								pickSource(String(clip.sourceId));
							}}>
								<IconFor name="cross" size={12} />
							</Button>}</Tip>
						)}
					</span>
					{!readOnly && <Button size="small" intent={markIn === undefined ? "primary" : "warning"} text={markIn === undefined ? "Mark in" : "Mark out"} onClick={cut} style={{ flexShrink: 0, marginLeft: "auto", minHeight: 20, whiteSpace: "nowrap" }} />}
				</div>
				<div className="gx-vd-cards">
					{source && (
						<Button variant="minimal" className="gx-plain gx-vd-source" disabled={readOnly} onClick={() => {
							if (hasUnsavedWork()) return setMessage(sourceWarning);
							navigate(`/workspace/dossier?object=airports/${encodeURIComponent(String(source.obj.__primaryKey))}`);
						}}>
							<span className="gx-vd-thumb">
								<IconFor name="video" size={16} />
							</span>
							<span className="gx-vd-card-text">
								<strong>{source.title}</strong>
								<small>Camera, {clip ? `${clock(Number(clip.start ?? 0))} to ${clock(Number(clip.end ?? source.duration))}` : clock(source.duration)}</small>
							</span>
							<IconFor name="chevron-right" size={16} />
						</Button>
					)}
					<button type="button" className="gx-vd-count gx-vd-count-toggle" aria-expanded={notesShown} onClick={() => setNotesShown(!notesShown)}>
						<IconFor name={notesShown ? "caret-down" : "caret-right"} size={12} />
						{notes.length} linked observation{notes.length === 1 ? "" : "s"}
					</button>
					{(notesShown ? notes : []).map((a) => {
						const open = a.id === openNote;
						const linked = objects.find((o) => `${o.__apiName}/${o.__primaryKey}` === a.object);
						const visual = linked && visualOf(linked.__apiName);
						const author = find(a.by);
						return (
							<div key={a.id} className={`gx-vd-note${open ? " gx-on" : ""}`}>
								<Button
									variant="minimal"
									className="gx-plain gx-vd-note-head"
									aria-expanded={open}
									aria-controls={open ? `video-observation-${a.id}` : undefined}
									onClick={() => {
										setOpenNote(open ? undefined : a.id);
										if (!open) seek(a.t);
									}}
								>
									<span className="gx-vd-thumb">
										<IconFor name="eye-open" size={14} />
									</span>
									<span className="gx-vd-card-text">
										<strong>{a.text}</strong>
										<small>Observation</small>
									</span>
									<span className="gx-vd-stamp">{zulu((source?.start ?? 0) + a.t * 1000).slice(0, 8)}</span>
									<IconFor name={open ? "chevron-up" : "chevron-down"} size={16} />
								</Button>
								{open && source && (
									<div id={`video-observation-${a.id}`} className="gx-vd-note-body">
										<dl>
											<dt>Time</dt>
											<dd>
												{zulu(source.start + a.t * 1000)} <span className="gx-vd-faint">at {clock(a.t)}</span>
											</dd>
											<dt>Location</dt>
											<dd>
												{source.lat.toFixed(4)}, {source.lon.toFixed(4)}
											</dd>
											<dt>Date</dt>
											<dd>{new Date(source.start).toISOString().slice(0, 10)}</dd>
											<dt>Note</dt>
											<dd>
												{readOnly ? a.text : <TextArea
													className="gx-vd-note-text"
													inputRef={noteEditor}
													fill
													autoResize
													defaultValue={a.text}
													onKeyDown={(event) => {
														if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
														if (event.key === "Escape") {
															event.stopPropagation();
															event.currentTarget.value = a.text;
															event.currentTarget.blur();
														}
														if (event.key === "Enter" && !event.shiftKey) {
															event.preventDefault();
															event.currentTarget.blur();
														}
													}}
													onBlur={(event) => {
														const value = event.currentTarget.value.trim();
														event.currentTarget.value = value || a.text;
														if (value && value !== a.text) patchNote(a.id, { text: value });
														else clearSourceWarning();
													}}
												/>}
											</dd>
										</dl>
										<div className="gx-vd-qc">
											<span>QC status</span>
											<VideoPopover
												minimal
												placement="bottom-start"
												disabled={readOnly}
												content={
													<Menu onKeyDown={moveMenuFocus}>
														{qcStates.map((q) => (
															<MenuItem key={q} text={q} active={(a.status ?? "Unvalidated") === q} onClick={() => patchNote(a.id, { status: q })} />
														))}
													</Menu>
												}
											>
												<Button size="small" variant="minimal" disabled={readOnly} endIcon="double-caret-vertical" text={a.status ?? "Unvalidated"} />
											</VideoPopover>
										</div>
										<VideoPopover
											placement="bottom-start"
											fill
											disabled={readOnly}
											onOpening={() => setQuery("")}
											onOpened={(element) => {
												const active = document.activeElement;
												if (active?.matches(".bp6-overlay-start-focus-trap, .bp6-overlay-end-focus-trap") && element.closest(".bp6-overlay")?.contains(active)) linkSearch.current?.focus();
											}}
											content={
												<div className="gx-vd-link">
													<InputGroup inputRef={linkSearch} leftIcon="search" placeholder="Find object" value={query} onValueChange={setQuery} onKeyDown={(event) => {
														if ((event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) && event.key === "Escape") event.stopPropagation();
													}} autoFocus />
													<Menu onKeyDown={moveMenuFocus}>
														{linkable.map((o) => {
															const v = visualOf(o.__apiName);
															return <MenuItem key={`${o.__apiName}/${o.__primaryKey}`} icon={<IconFor name={v.icon} color={v.color} />} text={titleOf(o)} onClick={() => patchNote(a.id, { object: `${o.__apiName}/${o.__primaryKey}` })} />;
														})}
														{assetLoad === "loading" && <MenuItem disabled text="Loading tracked assets" />}
														{assetLoad === "failed" && <MenuItem icon="refresh" text="Retry loading tracked assets" shouldDismissPopover={false} onClick={() => {
															linkSearch.current?.focus();
															setAssetLoad("loading");
														}} />}
														{assetLoad === "ready" && linkable.length === 0 && <MenuItem disabled text="No matches" />}
														<MenuDivider />
														<MenuItem icon="disable" text="Unlink" disabled={!a.object} onClick={() => patchNote(a.id, { object: undefined })} />
													</Menu>
												</div>
											}
										>
											<Button className="gx-vd-linked" fill disabled={readOnly} icon={visual ? <IconFor name={visual.icon} color={visual.color} size={14} /> : "link"} text={linked ? `Linked to ${titleOf(linked)}` : "Link to object"} />
										</VideoPopover>
										<div className="gx-vd-note-foot">
											<PersonAvatar person={author} fallback={a.by} size={14} />
											<span className="gx-vd-note-author" title={author?.displayName ?? "Unknown"}>{author?.displayName ?? "Unknown"}</span>
											<span className="gx-vd-spacer" />
											{!readOnly && <Tip label="Delete observation">{(tip) => <Button {...tip} size="small" variant="minimal" icon="trash" aria-label="Delete observation" onClick={(event) => {
												if (document.activeElement === event.currentTarget) noteInput.current?.focus();
												saveNotes((writer.current?.notes() ?? notes).filter((n) => n.id !== a.id));
											}} />}</Tip>}
										</div>
									</div>
								)}
							</div>
						);
					})}
					{clipListState === "loading" && <output className="gx-vd-count" aria-busy="true" aria-label="Loading saved clips">Loading saved clips</output>}
					{clipListState === "failed" && <Button ref={clipListRetryButton} size="small" variant="minimal" icon="refresh" text="Retry loading saved clips" onClick={() => {
						if (document.activeElement === clipListRetryButton.current) {
							noteInput.current?.focus();
							clipListRetryFocus.current = true;
						}
						setClipListState("loading");
					}} />}
					{sourceClips.filter((c) => c.id !== clip?.id).length > 0 && <div className="gx-vd-count">Other clips from this source</div>}
					{sourceClips
						.filter((c) => c.id !== clip?.id)
						.map((c) => (
							<Button variant="minimal" key={c.id} className="gx-plain gx-vd-source gx-vd-other" onClick={(event) => {
								if (document.activeElement === event.currentTarget) timeline.current?.focus();
								openClip(c);
							}}>
								<span className="gx-vd-thumb">
									<IconFor name="film" size={14} />
								</span>
								<span className="gx-vd-card-text">
									<strong>{String(c.title)}</strong>
									<small>
										Clip, {clock(Number(c.start ?? 0))} to {clock(Number(c.end ?? 0))}
									</small>
								</span>
								<IconFor name="chevron-right" size={16} />
							</Button>
						))}
				</div>
				<footer className="gx-vd-panel-foot">
					{!readOnly && <InputGroup
						inputRef={noteInput}
						leftIcon="annotation"
						placeholder={`Tag observation at ${clock(time)}`}
						value={note}
						onValueChange={setNote}
						onKeyDown={(event) => {
							if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
							if (event.key === "Enter") addNote();
							if (event.key === "Escape") setNote("");
						}}
						rightElement={<Tip label="Add observation">{(tip) => <Button {...tip} variant="minimal" icon="add" aria-label="Add observation" disabled={!note.trim()} onClick={(event) => {
							if (document.activeElement === event.currentTarget) noteInput.current?.focus();
							addNote();
						}} />}</Tip>}
					/>}
					{message && <span className="gx-vd-saved" role={message.startsWith("Could not") || message === sourceWarning ? "alert" : "status"}>{message}</span>}
				</footer>
			</aside>
			<div className="gx-vd-stage">
				{source ? (
					<>
						<div className="gx-vd-topbar">
							<Tip label="Full screen">{(tip) => <Button {...tip} size="small" variant="minimal" icon="fullscreen" aria-label="Full screen" onClick={async () => {
								const player = canvas.current?.parentElement;
								const failure = "Could not enter full screen";
								if (!player?.requestFullscreen) return setMessage(failure);
								try {
									await player.requestFullscreen();
									setMessage((current) => current === failure ? "" : current);
								} catch {
									setMessage(failure);
								}
							}} />}</Tip>
							<span className="gx-vd-spacer" />
							<span className="gx-vd-title">
								<strong>{source.title}</strong>
								<small>{new Date(source.start + time * 1000).toISOString().slice(0, 19).replace("T", " ")}Z</small>
							</span>
							<span className="gx-vd-spacer" />
							<span className="gx-vd-feed">
								<IconFor name="feed" size={14} />
							</span>
						</div>
						<div className="gx-vd-player">
							<canvas ref={canvas} width={1280} height={720} onClick={togglePlayback} />
						</div>
						<div className="gx-vd-transport">
							<span className="gx-vd-clock">{zulu(source.start + time * 1000)}</span>
							<span className="gx-vd-spacer" />
							<Tip label="Go to start">{(tip) => <Button {...tip} size="small" variant="minimal" icon="step-backward" aria-label="Go to start" onClick={() => seek(0)} />}</Tip>
							<VideoPopover
								minimal
								placement="top"
								content={
									<Menu onKeyDown={moveMenuFocus}>
										{speeds.map((s) => (
											<MenuItem key={s} text={`${s}x`} active={speed === s} onClick={() => setSpeed(s)} />
										))}
									</Menu>
								}
							>
								<Button size="small" variant="minimal" icon="fast-backward" text={`${speed}x`} />
							</VideoPopover>
							<Button size="small" variant="minimal" icon="reset" text="15s" aria-label="Back 15 seconds" onClick={() => seek(time - 15)} />
							<Tip label="Back one second">{(tip) => <Button {...tip} size="small" variant="minimal" icon="chevron-left" aria-label="Back one second" onClick={() => seek(time - 1)} />}</Tip>
							<Button size="small" intent="primary" className="gx-vd-play" icon={playing ? "pause" : "play"} text={playing ? "Pause" : "Play"} onClick={togglePlayback} />
							<Tip label="Forward one second">{(tip) => <Button {...tip} size="small" variant="minimal" icon="chevron-right" aria-label="Forward one second" onClick={() => seek(time + 1)} />}</Tip>
							<Button size="small" variant="minimal" endIcon="refresh" text="15s" aria-label="Forward 15 seconds" onClick={() => seek(time + 15)} />
							<Button size="small" variant="minimal" endIcon="fast-forward" text={`${speed}x`} aria-label="Speed" onClick={() => setSpeed(speeds[(speeds.indexOf(speed) + 1) % speeds.length])} />
							<span className="gx-vd-archived">Archived</span>
							<span className="gx-vd-spacer" />
							<span className="gx-vd-faint">
								{clock(time)} / {clock(source.duration)}
							</span>
						</div>
						<div
							ref={timeline}
							className="gx-vd-timeline"
							role="slider"
							tabIndex={0}
							aria-label="Timeline"
							aria-valuemin={0}
							aria-valuemax={source.duration}
							aria-valuenow={Math.round(time)}
							aria-valuetext={zulu(source.start + time * 1000)}
							onKeyDown={(event) => {
								if (event.target !== event.currentTarget || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey) return;
								if (event.key === "Escape" && markIn !== undefined) {
									event.preventDefault();
									setMarkIn(undefined);
									return;
								}
								const destination = ({ ArrowLeft: time - 1, ArrowRight: time + 1, ArrowDown: time - 1, ArrowUp: time + 1, PageDown: time - 15, PageUp: time + 15, Home: 0, End: source.duration } as Record<string, number>)[event.key];
								if (destination === undefined) return;
								event.preventDefault();
								seek(destination);
							}}
							onPointerDown={(event) => {
								if (event.button !== 0 || !event.isPrimary) return;
								const rect = timeline.current?.getBoundingClientRect();
								if (!rect?.width) return;
								event.currentTarget.focus();
								event.currentTarget.setPointerCapture(event.pointerId);
								seek(((event.clientX - rect.left) / rect.width) * source.duration);
							}}
							onPointerMove={(event) => {
								const rect = timeline.current?.getBoundingClientRect();
								if (!rect?.width || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
								seek(((event.clientX - rect.left) / rect.width) * source.duration);
							}}
						>
							<div className="gx-vd-ticks">
								<span className="gx-vd-zone">ZULU</span>
								{ticks.map((t) => (
									<span key={t} className="gx-vd-tick" style={{ left: pct(t) }}>
										{hhmm(source.start + t * 1000)}
									</span>
								))}
							</div>
							<div className="gx-vd-rail">
								{notes.map((a) => (
									<Tip key={a.id} label={a.text}>{(tip) => <button
										{...tip}
										type="button"
										className={`gx-vd-marker${a.id === openNote ? " gx-on" : ""}`}
										style={{ left: `clamp(6px, ${pct(a.t)}, 100% - 6px)`, padding: 0, cursor: "pointer" }}
										aria-label={`Observation: ${a.text}`}
										aria-pressed={a.id === openNote}
										onPointerDown={(event) => event.stopPropagation()}
										onClick={() => {
											setNotesShown(true);
											setOpenNote(a.id);
											seek(a.t);
										}}
									/>}</Tip>
								))}
							</div>
							<div className="gx-vd-histogram" aria-busy={detectionLoad === "loading"}>
								{histogram.map((b) => (
									<span key={b.i} style={{ height: `${b.h}%` }} />
								))}
							</div>
							{detectionLoad === "failed" && <Button ref={detectionRetryButton} className="gx-vd-density-retry" size="small" variant="minimal" icon="refresh" text="Retry detection density" onPointerDown={(event) => event.stopPropagation()} onClick={() => {
								detectionRetryFocus.current = document.activeElement === detectionRetryButton.current;
								setDetectionRetry((attempt) => attempt + 1);
							}} />}
							{clip && clip.start !== undefined && <span className="gx-vd-range" style={{ left: pct(Number(clip.start)), width: pct(Number(clip.end) - Number(clip.start)) }} />}
							{markIn !== undefined && <span className="gx-vd-range gx-vd-range-pending" style={{ left: pct(Math.min(markIn, time)), width: pct(Math.abs(time - markIn)) }} />}
							<span className="gx-vd-head-line" style={{ left: `clamp(1px, ${pct(time)}, 100% - 1px)` }}>
								<span style={{ translate: `${pct(-time)} 0` }}>{zulu(source.start + time * 1000).slice(0, 8)}</span>
							</span>
						</div>
					</>
				) : (
					<NonIdealState icon="video" title="No source selected" description={readOnly ? "The camera for this clip is unavailable." : "Choose a camera from the source picker to start tagging."} />
				)}
			</div>
		</div>
	);
};
