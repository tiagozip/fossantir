import { Button, Checkbox, Menu, MenuItem, NonIdealState, Popover, Slider, Spinner } from "@blueprintjs/core";
import { type KeyboardEvent as ReactKeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listObjectsOrNone, type Obj, pointOf, type Saved, titleOf } from "./api";
import { useArtifactFile } from "./files";
import { draftEntry, ensureDraftEntry, observeReview, writer } from "./maverick-session";
import { MaverickOverlay } from "./maverick-overlay";
import { maverickLabels, type MaverickStatus, normalizeLabel, normalizeStatus, reviewIsOpening, type StoredImages } from "./maverick-review";
import { IconFor, navigate, sendTo, useArtifactTitle, useCommands, visualOf } from "./ui";
import { readOnly } from "./public-mode";
import "./maverick.css";

const labels = maverickLabels;
type Status = MaverickStatus;
type Box = { id: string; label: string; model: string; confidence: number; x: number; y: number; w: number; h: number; status: Status };
type Image = { id: string; obj: Obj; z: number; tx: number; ty: number; lon: number; lat: number; captured: string; boxes: Box[] };
type Stored = StoredImages;

const colors: Record<string, string> = { Vehicle: "#FBB360", Building: "#4C90F0", Vessel: "#68C1EE", Aircraft: "#BDADFF" };
const statusText: Record<Status, string> = { pending: "Unreviewed", accepted: "Confirmed", rejected: "Dismissed" };
const reveal = (pane: HTMLElement | null, selector: string, axis: "x" | "y") => {
	const item = pane?.querySelector(selector);
	if (!pane || !item) return;
	const outer = pane.getBoundingClientRect();
	const inner = item.getBoundingClientRect();
	const start = axis === "x" ? inner.left - outer.left : inner.top - outer.top;
	const end = axis === "x" ? inner.right - outer.left - pane.clientWidth : inner.bottom - outer.top - pane.clientHeight;
	const offset = start < 0 ? start : Math.max(0, end);
	if (!offset) return;
	if (axis === "x") pane.scrollLeft += offset;
	else pane.scrollTop += offset;
};

const enabledMenuItems = (menu: HTMLElement) => Array.from(menu.querySelectorAll<HTMLElement>("[role=menuitem]:not([aria-disabled=true]):not(.bp6-disabled)"));
const focusFirstMenuItem = (node: HTMLElement) => {
	const items = enabledMenuItems(node);
	(items.find((item) => item.classList.contains("bp6-active")) ?? items[0] ?? node.querySelector<HTMLElement>("[role=menu]"))?.focus();
};
const navigateMenu = (event: ReactKeyboardEvent<HTMLUListElement>) => {
	if (event.nativeEvent.isComposing || event.keyCode === 229 || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
	const items = enabledMenuItems(event.currentTarget);
	if (!items.length) return;
	event.preventDefault();
	const current = items.indexOf(document.activeElement as HTMLElement);
	const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (current + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
	items[next].focus();
};
const guardMenuItemComposition = (event: ReactKeyboardEvent<HTMLUListElement>) => {
	if (event.key !== "Enter" && event.key !== " ") return;
	if (event.nativeEvent.isComposing || event.keyCode === 229) event.stopPropagation();
};
const useMenuFocus = () => {
	const trigger = useRef<HTMLElement | null>(null);
	const outsideTarget = useRef<HTMLElement | null>(null);
	const portal = useRef<HTMLElement | null>(null);
	const restored = useRef(false);
	const activationKeys = useRef(new Set<string>());
	const suppressClick = useRef(false);
	const [isOpen, setOpen] = useState(false);
	useEffect(() => {
		let release: ReturnType<typeof setTimeout> | undefined;
		const clear = () => {
			clearTimeout(release);
			activationKeys.current.clear();
			suppressClick.current = false;
		};
		const releaseActivationKey = (event: KeyboardEvent) => {
			if (!activationKeys.current.delete(event.key) || activationKeys.current.size) return;
			clearTimeout(release);
			release = setTimeout(clear, 0);
		};
		const trackActivationKey = (event: KeyboardEvent) => {
			if ((event.key !== " " && event.key !== "Enter") || event.repeat || event.isComposing || event.keyCode === 229) return;
			clearTimeout(release);
			suppressClick.current = false;
			activationKeys.current.add(event.key);
		};
		document.addEventListener("keydown", trackActivationKey, true);
		window.addEventListener("keyup", releaseActivationKey, true);
		window.addEventListener("blur", clear);
		return () => {
			document.removeEventListener("keydown", trackActivationKey, true);
			window.removeEventListener("keyup", releaseActivationKey, true);
			window.removeEventListener("blur", clear);
			clear();
		};
	}, []);
	useEffect(() => {
		if (!isOpen) return;
		const closeOnExit = (event: KeyboardEvent) => {
			if (event.isComposing || event.keyCode === 229 || !["Escape", "Tab"].includes(event.key) || event.defaultPrevented) return;
			const inPortal = event.target instanceof Node && portal.current?.contains(event.target) === true;
			const onTrigger = event.target instanceof Node && trigger.current?.contains(event.target) === true;
			if (event.key === "Tab" && !inPortal && !onTrigger) return;
			if (event.key === "Escape") event.preventDefault();
			if (activationKeys.current.size) suppressClick.current = true;
			restored.current = true;
			if (!onTrigger) trigger.current?.focus();
			if (portal.current) portal.current.inert = true;
			setOpen(false);
		};
		const closeOnHistory = () => {
			if (activationKeys.current.size) suppressClick.current = true;
			restored.current = true;
			if (document.activeElement instanceof Node && portal.current?.contains(document.activeElement)) trigger.current?.focus();
			if (portal.current) portal.current.inert = true;
			setOpen(false);
		};
		document.addEventListener("keydown", closeOnExit);
		window.addEventListener("popstate", closeOnHistory);
		return () => {
			document.removeEventListener("keydown", closeOnExit);
			window.removeEventListener("popstate", closeOnHistory);
		};
	}, [isOpen]);
	return {
		isOpen,
		autoFocus: true,
		enforceFocus: false,
		canEscapeKeyClose: false,
		shouldReturnFocusOnClose: false,
		onInteraction: (open: boolean, event?: { nativeEvent?: Event; target: EventTarget | null }) => {
			const nativeEvent = event?.nativeEvent ?? event;
			if (nativeEvent instanceof KeyboardEvent && (nativeEvent.repeat || nativeEvent.isComposing || nativeEvent.keyCode === 229)) return;
			if (!open) {
				if (activationKeys.current.size) suppressClick.current = true;
				const menuPortal = portal.current;
				if (event?.target instanceof Node && menuPortal?.contains(event.target) && menuPortal.contains(document.activeElement)) {
					restored.current = true;
					trigger.current?.focus();
					menuPortal.inert = true;
				}
				setOpen(false);
				return;
			}
			if (suppressClick.current && nativeEvent instanceof MouseEvent && nativeEvent.detail === 0) {
				suppressClick.current = false;
				return;
			}
			suppressClick.current = false;
			if (event?.target instanceof Element) trigger.current = event.target.closest<HTMLElement>("button");
			setOpen(true);
		},
		onOpening: (node: HTMLElement) => {
			portal.current = node.closest<HTMLElement>(".bp6-portal");
			if (portal.current) portal.current.inert = false;
			restored.current = false;
			outsideTarget.current = null;
		},
		onClosing: (node: HTMLElement) => node.closest(".bp6-portal")?.setAttribute("inert", ""),
		onClose: (event?: { nativeEvent?: Event; target: EventTarget | null }) => {
			if ((event?.nativeEvent ?? event) instanceof MouseEvent && event?.target instanceof Element && !event.target.closest(".bp6-popover")) outsideTarget.current = event.target.closest<HTMLElement>("input, button, a, textarea, select, [tabindex]");
		},
		onClosed: (node: HTMLElement) => {
			if (restored.current) return;
			if (document.activeElement !== document.body && document.activeElement !== trigger.current && !node.contains(document.activeElement)) return;
			(outsideTarget.current ?? trigger.current)?.focus();
		},
		onOpened: focusFirstMenuItem,
	};
};
const ZOOM = 17;
const tile = (z: number, x: number, y: number) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;

const rng = (text: string) => {
	let h = 2166136261;
	for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
	return () => {
		h = Math.imul(h ^ (h >>> 15), 2246822507);
		h = Math.imul(h ^ (h >>> 13), 3266489909);
		h ^= h >>> 16;
		return (h >>> 0) / 4294967296;
	};
};

const zulu = (iso: string) => {
	const d = new Date(iso);
	return `${String(d.getUTCDate()).padStart(2, "0")}${d.toLocaleString("en", { month: "short", timeZone: "UTC" }).toUpperCase()}${d.getUTCFullYear()} ${d.toISOString().slice(11, 19)}Z`;
};

const Chip = ({ image, box, size = 40 }: { image: Image; box: Box; size?: number }) => {
	const scale = size / (Math.max(box.w, box.h) * 768);
	return (
		<span className="gx-mv-chip" style={{ width: size, height: size }}>
			<span className="gx-mv-chip-img" style={{ width: 768 * scale, left: -(box.x + box.w / 2) * 768 * scale + size / 2, top: -(box.y + box.h / 2) * 768 * scale + size / 2 }}>
				{[0, 1, 2].flatMap((dy) => [0, 1, 2].map((dx) => <img key={`${dx}-${dy}`} alt="" src={tile(image.z, image.tx + dx, image.ty + dy)} />))}
			</span>
		</span>
	);
};

export const Maverick = () => {
	const actionsMenuFocus = useMenuFocus();
	const showMenuFocus = useMenuFocus();
	const classificationMenuFocus = useMenuFocus();
	const [images, setImages] = useState<Image[]>();
	const [loadError, setLoadError] = useState(false);
	const [loadAttempt, setLoadAttempt] = useState(0);
	const retryButton = useRef<HTMLButtonElement>(null);
	const linkedRetryButton = useRef<HTMLButtonElement>(null);
	const panelRef = useRef<HTMLElement>(null);
	const restoreReviewFocus = useRef(false);
	const navigationFocus = useRef<Element | null>(null);
	const restoreRetryFocus = useRef(false);
	const [review, setReview] = useState<Saved>();
	const [draftImages, setDraftImages] = useState<Stored>({});
	const activeEntry = useRef<string | undefined>(undefined);
	const reviewPath = useRef(location.pathname);
	const ownsEntry = useCallback(() => location.pathname === reviewPath.current && activeEntry.current === draftEntry(), []);
	const [index, setIndex] = useState(0);
	const [boxIndex, setBoxIndex] = useState(0);
	const [minConfidence, setMinConfidence] = useState(0.3);
	const [queueFilter, setQueueFilter] = useState("all");
	const [hidden, setHidden] = useState<string[]>([]);
	const [showBoxes, setShowBoxes] = useState(true);
	const [legendOpen, setLegendOpen] = useState(true);
	const [message, setMessage] = useState("");
	const [reviewError, setReviewError] = useState(false);
	const [reviewRetrying, setReviewRetrying] = useState(false);
	const cardsPane = useRef<HTMLDivElement>(null);
	const imageStrip = useRef<HTMLDivElement>(null);

	useEffect(() => {
		void loadAttempt;
		let live = true;
		Promise.all([listObjectsOrNone("airports").then((r) => r.data), listObjectsOrNone("tracked_assets", 24).then((r) => r.data), listObjectsOrNone("stores").then((r) => r.data)]).then(([airports, assets, stores]) => {
			const built = [...airports, ...assets, ...stores].flatMap((obj): Image[] => {
				const point = pointOf(obj);
				if (!point) return [];
				const id = `${obj.__apiName}/${obj.__primaryKey}`;
				const n = 2 ** ZOOM;
				const tx = Math.floor(((point[0] + 180) / 360) * n);
				const rad = (point[1] * Math.PI) / 180;
				const ty = Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n);
				const rand = rng(id);
				const pool = obj.__apiName === "airports" ? ["Aircraft", "Aircraft", "Building", "Vehicle"] : obj.__apiName === "tracked_assets" && labels.includes(String(obj.kind) as (typeof labels)[number]) ? [String(obj.kind), String(obj.kind), "Building", "Vehicle"] : ["Building", "Vehicle", "Vehicle"];
				const captured = new Date(Date.UTC(2026, 10, 1 + Math.floor(rand() * 27), Math.floor(rand() * 24), Math.floor(rand() * 60))).toISOString();
				const boxes = Array.from({ length: 4 + Math.floor(rand() * 5) }, (_, i): Box => {
					const w = 0.05 + rand() * 0.12;
					const h = 0.05 + rand() * 0.12;
					const model = pool[Math.floor(rand() * pool.length)];
					return { id: `${id}#${i}`, model, label: model, confidence: Math.round((0.2 + rand() * 0.79) * 100) / 100, x: rand() * (1 - w), y: rand() * (1 - h), w, h, status: "pending" };
				});
				return [{ id, obj, z: ZOOM, tx: tx - 1, ty: ty - 1, lon: point[0], lat: point[1], captured, boxes }];
			});
			if (!live) return;
			restoreRetryFocus.current = retryButton.current !== null && document.activeElement === retryButton.current;
			setImages(built);
		}).catch(() => {
			if (live) setLoadError(true);
		});
		return () => { live = false; };
	}, [loadAttempt]);

	useEffect(() => {
		if (!images || !restoreRetryFocus.current) return;
		restoreRetryFocus.current = false;
		if (document.activeElement === document.body) panelRef.current?.focus();
	}, [images]);

	useEffect(() => {
		const source = navigationFocus.current;
		navigationFocus.current = null;
		if (source && (document.activeElement === document.body || (document.activeElement === source && (source.matches(":disabled") || source.closest(".gx-mv-card-head, .gx-mv-box, .gx-mv-thumb") !== null)))) {
			const panel = panelRef.current;
			const target = source.closest(".gx-mv-thumb") ? imageStrip.current?.querySelector<HTMLElement>(".gx-mv-thumb.gx-on") : source.closest(".gx-mv-box") ? document.querySelector<HTMLElement>(".gx-mv-box[aria-pressed=true]") : panel?.querySelector<HTMLElement>(".gx-mv-card.gx-on .gx-mv-card-head");
			(target ?? panel)?.focus();
		}
		if (!restoreReviewFocus.current) return;
		restoreReviewFocus.current = false;
		if (document.activeElement !== document.body && !(document.activeElement instanceof HTMLElement && document.activeElement.matches(":disabled"))) return;
		const panel = panelRef.current;
		(panel?.querySelector<HTMLElement>(".gx-mv-card.gx-on .gx-mv-card-head") ?? panel)?.focus();
	});

	useArtifactTitle(review ? String(review.title) : "Maverick");
	const stored = draftImages;
	const merged = useMemo(
		() =>
			(images ?? []).map((img) => {
				const kept = stored[img.id];
				if (!kept) return img;
				return {
					...img,
					boxes: img.boxes.map((b) => {
						const match = kept.find((s) => s.id === b.id);
						if (!match) return b;
						return {
							...b,
							label: normalizeLabel(match.label, b.model),
							status: normalizeStatus(match.status),
						};
					}),
				};
			}),
		[images, stored],
	);

	const rememberDraft = () => {
		if (new URLSearchParams(location.search).has("review")) return;
		activeEntry.current = ensureDraftEntry();
		writer.remember(activeEntry.current);
	};
	const canWrite = () => {
		if (!reviewIsOpening(location.search, review?.id)) return true;
		if (!reviewError) setMessage("Open the linked review before saving changes");
		return false;
	};
	useCommands({
		save: () => {
			if (canWrite()) {
				rememberDraft();
				void writer.save();
			}
		},
	});
	const reviewFile = useArtifactFile(
		"detections",
		review?.id,
		(item) => {
			if (new URLSearchParams(location.search).get("review") !== item.id) return;
			const nextImages = writer.open(item);
			if ((linkedRetryButton.current && document.activeElement === linkedRetryButton.current) || (document.activeElement instanceof HTMLElement && document.activeElement.closest(".gx-mv-panel, .gx-mv-box, .gx-mv-transport") !== null)) restoreReviewFocus.current = true;
			setReviewError(false);
			setReviewRetrying(false);
			setDraftImages(nextImages);
			setReview(item);
			setIndex(0);
			setBoxIndex(0);
			const state = writer.status();
			setMessage(state === "saving" ? "Saving…" : state === "failed" ? "Could not save" : "");
		},
		(title) => setReview((r) => r && { ...r, title }),
		() => {
			setReviewError(true);
			setReviewRetrying(false);
		},
		ownsEntry,
	);
	useEffect(() => {
		const entry = activeEntry.current;
		if (entry && ownsEntry() && review && new URLSearchParams(location.search).get("review") === review.id) writer.forget(entry);
	}, [review, ownsEntry]);

	useEffect(() => {
		const path = reviewPath.current;
		const unobserve = observeReview({
			saved: (next, latest) => {
				if (!ownsEntry() || reviewIsOpening(location.search, next.id)) return;
				setDraftImages(latest);
				setReview((current) => ({ ...next, title: current?.title ?? next.title }));
				setMessage(`Saved ${new Date(next.updatedAt).toLocaleTimeString()}`);
			},
			message: (text) => {
				if (ownsEntry() && !reviewIsOpening(location.search, writer.id())) setMessage(text);
			},
		});
		const restore = () => {
			if (location.pathname !== path) return;
			if (document.activeElement instanceof HTMLElement && document.activeElement.closest(".gx-mv-panel, .gx-mv-box, .gx-mv-transport, .gx-mv-menu")) navigationFocus.current = document.activeElement;
			activeEntry.current = draftEntry();
			setReviewError(false);
			setReviewRetrying(false);
			if (new URLSearchParams(location.search).has("review")) return;
			const resumed = writer.resume(activeEntry.current);
			setDraftImages(writer.images());
			setReview(resumed);
			setIndex(0);
			setBoxIndex(0);
			setMessage(writer.status() === "saving" ? "Saving…" : writer.status() === "failed" ? "Could not save" : "");
		};
		restore();
		addEventListener("popstate", restore);
		return () => { unobserve(); removeEventListener("popstate", restore); };
	}, [ownsEntry]);

	const visibleBox = (b: Box) => b.confidence >= minConfidence && !hidden.includes(b.label);
	const queue = merged.filter((img) => {
		const pending = img.boxes.some((b) => b.status === "pending" && visibleBox(b));
		if (queueFilter === "pending") return pending;
		if (queueFilter === "done") return !pending;
		return true;
	});
	const imageIndex = Math.max(0, Math.min(index, queue.length - 1));
	const image = queue[imageIndex];
	const boxes = image?.boxes.filter(visibleBox) ?? [];
	const currentBoxIndex = Math.max(0, Math.min(boxIndex, boxes.length - 1));
	const box = boxes[currentBoxIndex];
	const hasPendingVisibleBox = boxes.some((b) => b.status === "pending");
	const keepSelection = (nextHidden: string[], nextMin: number) => {
		const next = image?.boxes.filter((b) => b.confidence >= nextMin && !nextHidden.includes(b.label)) ?? [];
		setBoxIndex(Math.max(0, next.findIndex((b) => b.id === box?.id)));
	};

	useEffect(() => {
		if (image?.id) reveal(imageStrip.current, ".gx-mv-thumb.gx-on", "x");
	}, [image?.id]);

	useEffect(() => {
		if (box?.id) reveal(cardsPane.current, ".gx-mv-card.gx-on .gx-mv-card-head", "y");
	}, [box?.id]);

	const write = (img: Image, nextBoxes: Box[]) => {
		if (!canWrite()) return false;
		const serialized = nextBoxes.map(({ id, label, status }) => ({ id, label, status }));
		setDraftImages((prev) => ({ ...prev, [img.id]: serialized }));
		rememberDraft();
		void writer.change(img.id, serialized);
		return true;
	};

	const change = (target: Box | undefined, patch: Partial<Box>, advance = false) => {
		if (readOnly) return;
		if (!image || !target) return;
		if (!advance && Object.entries(patch).every(([key, value]) => target[key as keyof Box] === value)) return;
		const nextBoxes = image.boxes.map((b) => (b.id === target.id ? { ...b, ...patch } : b));
		if (!write(image, nextBoxes)) return;
		if (advance && document.activeElement instanceof HTMLElement && document.activeElement.closest(".gx-mv-card-head, .gx-mv-box")) navigationFocus.current = document.activeElement;
		restoreReviewFocus.current = document.activeElement instanceof HTMLElement && document.activeElement.closest(".gx-mv-panel, .gx-mv-box, .gx-mv-transport, .bp6-popover [role=menu]") !== null;
		const hasPending = nextBoxes.some((b) => b.status === "pending" && visibleBox(b));
		const leavesQueue = (queueFilter === "pending" && !hasPending) || (queueFilter === "done" && hasPending);
		if (leavesQueue) {
			setBoxIndex(0);
			return;
		}
		if (!advance) return;
		setBoxIndex(Math.min(boxes.length - 1, currentBoxIndex + 1));
	};

	const go = (delta: number) => {
		const next = Math.max(0, Math.min(queue.length - 1, imageIndex + delta));
		if (next === imageIndex) return;
		if (document.activeElement instanceof HTMLElement && document.activeElement.closest(".gx-mv-card, .gx-mv-box, .gx-mv-transport, .gx-mv-thumb")) navigationFocus.current = document.activeElement;
		setIndex(next);
		setBoxIndex(0);
	};

	const bulk = (status: Status) => {
		if (readOnly) return;
		if (!image) return;
		const changed = write(
			image,
			image.boxes.map((b) => (visibleBox(b) && b.status === "pending" ? { ...b, status } : b)),
		);
		if (changed && queueFilter === "pending") setBoxIndex(0);
	};

	useEffect(() => {
		const key = (event: KeyboardEvent) => {
			if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.ctrlKey || event.metaKey || event.altKey) return;
			if (event.target instanceof Element && !event.target.closest(".gx-mv") && event.target !== document.body) return;
			if (Array.from(document.querySelectorAll(".bp6-popover [role=menu]")).some((menu) => !menu.closest("[inert]"))) return;
			if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable], [role=slider], [role=menu], [role=dialog]")) return;
			const k = event.key.toLowerCase();
			if (event.repeat && ["a", "r", "u", "1", "2", "3", "4"].includes(k)) return;
			if (k === "a") change(box, { status: "accepted" }, true);
			if (k === "r") change(box, { status: "rejected" }, true);
			if (k === "u") change(box, { status: "pending" });
			if (["1", "2", "3", "4"].includes(k)) change(box, { label: labels[Number(k) - 1] });
			if (k === "j" || k === "arrowdown") {
				event.preventDefault();
				if (currentBoxIndex < boxes.length - 1 && event.target instanceof Element && event.target.closest(".gx-mv-card, .gx-mv-box")) navigationFocus.current = event.target;
				setBoxIndex(Math.min(boxes.length - 1, currentBoxIndex + 1));
			}
			if (k === "k" || k === "arrowup") {
				event.preventDefault();
				if (currentBoxIndex > 0 && event.target instanceof Element && event.target.closest(".gx-mv-card, .gx-mv-box")) navigationFocus.current = event.target;
				setBoxIndex(Math.max(0, currentBoxIndex - 1));
			}
			if (k === "n" || k === "arrowright") {
				event.preventDefault();
				go(1);
			}
			if (k === "p" || k === "arrowleft") {
				event.preventDefault();
				go(-1);
			}
		};
		addEventListener("keydown", key);
		return () => removeEventListener("keydown", key);
	});

	if (!images) {
		const loading = <output aria-label="Loading images"><Spinner size={24} /></output>;
		return (
			<div className="gx-mv-loading">
				{loadError || loadAttempt > 0 ? (
					<NonIdealState
						icon={loadError ? "error" : loading}
						title={loadError ? "Could not load images" : undefined}
						action={<Button ref={retryButton} text="Retry" aria-disabled={!loadError} aria-busy={!loadError} className={!loadError ? "bp6-disabled" : undefined} onClick={() => {
							if (!loadError) return;
							setLoadError(false);
							setLoadAttempt((n) => n + 1);
						}} />}
					/>
				) : loading}
			</div>
		);
	}

	const all = merged.flatMap((img) => img.boxes);
	const reviewed = all.filter((b) => b.status !== "pending").length;
	const confirmed = merged.filter((img) => img.boxes.some((b) => b.status === "accepted"));
	const filterLabel = { all: "All images", pending: "Unreviewed", done: "Reviewed" }[queueFilter];

	return (
		<div className="gx-mv">
			<aside ref={panelRef} tabIndex={-1} className="gx-mv-panel" aria-label="Detections">
				<header className="gx-mv-panel-head">
					<IconFor name="media" size={16} />
					<span className="gx-mv-panel-title">Detections</span>
					{!readOnly && <Button size="small" intent="primary" text="Send to Gaia" disabled={!confirmed.length} onClick={() => sendTo("gaia", confirmed.map((img) => img.obj))} />}
				</header>
				<div className="gx-mv-panel-bar">
					{!readOnly && <Popover
						{...actionsMenuFocus}
						modifiers={{ preventOverflow: { options: { altAxis: true, tether: false, padding: 5 } } }}
						popoverClassName="gx-mv-menu"
						minimal
						placement="bottom-start"
						content={
							<Menu tabIndex={-1} onKeyDownCapture={guardMenuItemComposition} onKeyDown={navigateMenu}>
								<MenuItem icon="tick" text="Confirm all shown" disabled={!hasPendingVisibleBox} onClick={() => bulk("accepted")} />
								<MenuItem icon="cross" text="Dismiss all shown" disabled={!hasPendingVisibleBox} onClick={() => bulk("rejected")} />
							</Menu>
						}
					>
						<Button size="small" variant="minimal" className="gx-mv-actions-trigger" icon="tick-circle" endIcon="caret-down" text="Actions" />
					</Popover>}
					<span className="gx-mv-bar-label">Show</span>
					<Popover
						{...showMenuFocus}
						modifiers={{ preventOverflow: { options: { altAxis: true, tether: false, padding: 5 } } }}
						popoverClassName="gx-mv-menu"
						minimal
						placement="bottom-start"
						content={
							<Menu onKeyDownCapture={guardMenuItemComposition} onKeyDown={navigateMenu}>
								{(["all", "pending", "done"] as const).map((f) => (
									<MenuItem
										key={f}
										text={{ all: "All images", pending: "Unreviewed", done: "Reviewed" }[f]}
										active={queueFilter === f}
										onClick={() => {
											const nextQueue = merged.filter((img) => {
												const pending = img.boxes.some((b) => b.status === "pending" && visibleBox(b));
												return f === "all" || (f === "pending" ? pending : !pending);
											});
											const kept = nextQueue.findIndex((img) => img.id === image?.id);
											setQueueFilter(f);
											setIndex(Math.max(0, kept));
											if (kept < 0) setBoxIndex(0);
										}}
									/>
								))}
							</Menu>
						}
					>
						<Button size="small" variant="minimal" className="gx-mv-select" endIcon="caret-down" text={filterLabel} />
					</Popover>
				</div>
				{image && (
					<div className="gx-mv-context">
						Reviewing <span className="gx-mv-context-pill"><IconFor name="map-marker" size={12} /><span title={titleOf(image.obj)}>{titleOf(image.obj)}</span></span>
					</div>
				)}
				<div className="gx-mv-progress">
					<span>
						{reviewed} of {all.length} reviewed
					</span>
					<span className="gx-mv-progress-track">
						<span style={{ width: `${(reviewed / Math.max(1, all.length)) * 100}%` }} />
					</span>
				</div>
				<div className="gx-mv-cards" ref={cardsPane}>
					{boxes.length === 0 && <NonIdealState icon="tick-circle" description={image ? "No detections match the filters." : merged.length ? "No detections to display." : "No images available."} action={image && (hidden.length > 0 || minConfidence > 0) ? <Button text="Clear detection filters" onClick={() => { navigationFocus.current = document.activeElement; setHidden([]); setMinConfidence(0); setBoxIndex(0); }} /> : undefined} />}
					{image &&
						boxes.map((b, i) => {
							const open = b === box;
							return (
								<div key={b.id} className={`gx-mv-card gx-mv-card-${b.status}${open ? " gx-on" : ""}`}>
									<Button variant="minimal" className="gx-plain gx-mv-card-head" aria-expanded={open} onClick={() => setBoxIndex(i)}>
										<Chip image={image} box={b} />
										<span className="gx-mv-card-text">
											<span className="gx-mv-card-title">
												{b.label} detection
											</span>
											<span className="gx-mv-card-sub">
												{Math.round(b.confidence * 100)}% confidence, {statusText[b.status]}
											</span>
										</span>
										<span className="gx-mv-badge" style={{ background: colors[b.label] }}>
											{String(i + 1)}
										</span>
										<IconFor name={open ? "chevron-down" : "chevron-right"} size={16} />
									</Button>
									{open && (
										<div className="gx-mv-card-body">
											<dl>
												<dt>Classification</dt>
												<dd>
													{readOnly ? b.label : <Popover
														{...classificationMenuFocus}
														modifiers={{ preventOverflow: { options: { altAxis: true, tether: false, padding: 5 } } }}
														popoverClassName="gx-mv-menu"
														minimal
														placement="bottom-start"
														content={
															<Menu onKeyDownCapture={guardMenuItemComposition} onKeyDown={navigateMenu}>
																{labels.map((l, n) => (
																	<MenuItem key={l} text={l} label={String(n + 1)} active={b.label === l} icon={<i className="gx-mv-swatch" style={{ background: colors[l] }} />} onClick={() => change(b, { label: l })} />
																))}
															</Menu>
														}
													>
														<Button size="small" variant="minimal" className="gx-mv-select" icon={<i className="gx-mv-swatch" style={{ background: colors[b.label] }} />} endIcon="caret-down" text={b.label} />
													</Popover>}
												</dd>
												<dt>Model label</dt>
												<dd>{b.model}</dd>
												<dt>Confidence</dt>
												<dd>{Math.round(b.confidence * 100)}%</dd>
												<dt>Location</dt>
												<dd>
													{image.lat.toFixed(5)}, {image.lon.toFixed(5)}
												</dd>
												<dt>Captured</dt>
												<dd>{zulu(image.captured)}</dd>
											</dl>
											<div className={`gx-mv-qc gx-mv-qc-${b.status}`}>
												<span>Review status</span>
												<strong>{statusText[b.status]}</strong>
												{!readOnly && b.status !== "pending" && <Button size="small" variant="minimal" icon="undo" aria-label="Reset" onClick={() => change(b, { status: "pending" })} />}
											</div>
											{!readOnly && <div className="gx-mv-card-actions">
												<Button intent="success" icon="tick" text="Confirm" onClick={() => change(b, { status: "accepted" }, true)} />
												<Button icon="cross" text="Dismiss" onClick={() => change(b, { status: "rejected" }, true)} />
											</div>}
										</div>
									)}
								</div>
							);
						})}
				</div>
				{(image || reviewError || message) && (
					<footer className="gx-mv-panel-foot">
						{image && !reviewError && !readOnly && <Button size="small" variant="minimal" icon="document-open" text="Open dossier" onClick={() => navigate(`/workspace/dossier?object=${image.obj.__apiName}/${encodeURIComponent(String(image.obj.__primaryKey))}`)} />}
						<span className="gx-mv-spacer" />
						{reviewError && <span className="gx-mv-saved" role="alert">Could not load review</span>}
						{reviewError && <Button ref={linkedRetryButton} size="small" variant="minimal" text="Retry" aria-label="Retry loading review" aria-disabled={reviewRetrying} aria-busy={reviewRetrying} className={reviewRetrying ? "bp6-loading" : undefined} icon={reviewRetrying ? <Spinner className="bp6-button-spinner" size={20} /> : undefined} onClick={() => { if (reviewRetrying) return; setReviewRetrying(true); setMessage(""); reviewFile.reload(); }} />}
						{!reviewError && message && <output className="gx-mv-saved">{message}</output>}
					</footer>
				)}
			</aside>
			<div className="gx-mv-stage">
				<div className="gx-mv-hud-bar">
					<Button size="small" variant="minimal" icon={showBoxes ? "eye-open" : "eye-off"} aria-label={showBoxes ? "Hide detections" : "Show detections"} onClick={() => setShowBoxes(!showBoxes)} />
					<span className="gx-mv-spacer" />
					{image && (
						<span className="gx-mv-hud-title">
							<strong>{titleOf(image.obj)}</strong>
							<small>{zulu(image.captured)}</small>
						</span>
					)}
					<span className="gx-mv-spacer" />
					<span className="gx-mv-bar-label">Min confidence</span>
					<div className="gx-mv-slider">
						<Slider
							min={0}
							max={1}
							stepSize={0.05}
							labelRenderer={false}
							handleHtmlProps={{ "aria-label": "Min confidence" }}
							value={minConfidence}
							onChange={(v) => {
								setMinConfidence(v);
								keepSelection(hidden, v);
							}}
						/>
					</div>
					<span className="gx-mv-hud-value">{Math.round(minConfidence * 100)}%</span>
				</div>
				{image ? (
					<div className="gx-mv-canvas">
						<div className="gx-mv-image">
							{[0, 1, 2].flatMap((dy) => [0, 1, 2].map((dx) => <img key={`${dx}-${dy}`} alt="" draggable={false} src={tile(image.z, image.tx + dx, image.ty + dy)} />))}
							{showBoxes &&
								boxes.map((b, i) => (
									<Button
										variant="minimal"
										key={b.id}
										aria-label={`${b.label} ${Math.round(b.confidence * 100)}%`}
										aria-pressed={b === box}
										className={`gx-plain gx-mv-box gx-mv-box-${b.status}${b === box ? " gx-mv-box-active" : ""}`}
										style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%`, color: colors[b.label] }}
										onClick={() => setBoxIndex(i)}
									>
										<MaverickOverlay number={i + 1} color={colors[b.label]} caption={b === box ? `${b.label} ${Math.round(b.confidence * 100)}%` : undefined} right={b.x + b.w / 2 > 0.5} above={b.y + b.h / 2 > 0.5} />
									</Button>
								))}
							<span className="gx-mv-north">N</span>
						</div>
						<div className="gx-mv-hud gx-mv-hud-left">
							<span>{image.lat.toFixed(5)}</span>
							<span>{image.lon.toFixed(5)}</span>
							<span>Z{image.z}</span>
						</div>
						<div className="gx-mv-legend">
							<header>
								<Button size="small" variant="minimal" className="gx-mv-legend-toggle" aria-expanded={legendOpen} icon={legendOpen ? "chevron-down" : "chevron-right"} text="AI detections" onClick={() => setLegendOpen(!legendOpen)} />
							</header>
							{legendOpen && labels.map((l) => (
								<Checkbox key={l} className="gx-mv-legend-row" checked={!hidden.includes(l)} onChange={() => { navigationFocus.current = document.activeElement; const nextHidden = hidden.includes(l) ? hidden.filter((x) => x !== l) : [...hidden, l]; setHidden(nextHidden); keepSelection(nextHidden, minConfidence); }}>
									<i className="gx-mv-swatch" style={{ background: colors[l] }} />
									<span>{l}</span>
									<b>{image.boxes.filter((b) => b.label === l && b.confidence >= minConfidence).length}</b>
								</Checkbox>
							))}
						</div>
					</div>
				) : (
					<NonIdealState icon="media" title={merged.length ? "No images match this view" : "No image selected"} action={merged.length ? <Button text="Show all images" onClick={() => { navigationFocus.current = document.activeElement; setQueueFilter("all"); setIndex(0); setBoxIndex(0); }} /> : undefined} />
				)}
				<div className="gx-mv-transport">
					<span className="gx-mv-clock">
						{queue.length ? imageIndex + 1 : 0} / {queue.length}
					</span>
					<span className="gx-mv-spacer" />
					<Button size="small" variant="minimal" icon="chevron-backward" aria-label="First image" disabled={imageIndex === 0} onClick={() => go(-queue.length)} />
					<Button size="small" variant="minimal" icon="chevron-left" aria-label="Previous image" disabled={imageIndex === 0} onClick={() => go(-1)} />
					{!readOnly && <Button size="small" intent="success" icon="tick" text="Confirm" disabled={!box} onClick={() => change(box, { status: "accepted" }, true)} />}
					{!readOnly && <Button size="small" icon="cross" text="Dismiss" disabled={!box} onClick={() => change(box, { status: "rejected" }, true)} />}
					<Button size="small" variant="minimal" icon="chevron-right" aria-label="Next image" disabled={imageIndex >= queue.length - 1} onClick={() => go(1)} />
					<Button size="small" variant="minimal" icon="chevron-forward" aria-label="Last image" disabled={imageIndex >= queue.length - 1} onClick={() => go(queue.length)} />
					<span className="gx-mv-spacer" />
					<span className="gx-mv-keys">
						{!readOnly && <><kbd>A</kbd> confirm <kbd>R</kbd> dismiss <kbd>1</kbd>-<kbd>4</kbd> relabel </>}<kbd>N</kbd>/<kbd>P</kbd> image
					</span>
				</div>
				<div className="gx-mv-strip" ref={imageStrip}>
					{queue.map((img, i) => {
						const pending = img.boxes.filter((b) => b.status === "pending" && visibleBox(b)).length;
						const visual = visualOf(img.obj.__apiName);
						return (
							<Button
								variant="minimal"
								key={img.id}
								className={`gx-plain gx-mv-thumb${img === image ? " gx-on" : ""}`}
								aria-label={titleOf(img.obj)}
								aria-pressed={img === image}
								title={titleOf(img.obj)}
								onClick={() => {
									setIndex(i);
									setBoxIndex(0);
								}}
							>
								<img src={tile(img.z, img.tx + 1, img.ty + 1)} alt="" loading="lazy" />
								<span className="gx-mv-thumb-meta">
									<IconFor name={visual.icon} color={visual.color} size={12} />
									{pending ? <b>{pending}</b> : <IconFor name="tick" size={12} color="#72CA9B" />}
								</span>
							</Button>
						);
					})}
				</div>
			</div>
		</div>
	);
};
