import { Button, Callout, ContextMenu, Dialog, DialogBody, DialogFooter, Icon, InputGroup, Menu, MenuDivider, MenuItem, NonIdealState, Popover, Spinner, Tooltip } from "@blueprintjs/core";
import type { IconName } from "@blueprintjs/icons";
import { type KeyboardEvent as ReactKeyboardEvent, useCallback, useEffect, useRef, useState } from "react";
import { fetchMe, knownPerson, prefs, resolvePeople, type Saved, saved } from "./api";
import type { Message } from "./chat";
import { RichText } from "./chat-text";
import { IconFor, navigate, useArtifactTitle } from "./ui";
import { archiveChange, inboxRead, unreadCursor } from "./inbox-read";
import { InboxWatch } from "./inbox-watch";
import { moveMenuFocus } from "./menu-exit";
import "./inbox.css";

type Category = "mentions" | "assigned" | "shares" | "subscriptions";
type Note = {
	key: string;
	category: Category;
	icon: IconName;
	title: string;
	detail: string;
	from: string;
	feed: string;
	app: string;
	at: string;
	href: string;
	read: boolean;
	seenAt?: string;
	channel?: string;
	starred: boolean;
	archived: boolean;
	state?: Saved;
	subscriptionId?: string;
	alertType?: "object" | "search" | "geofence" | "external";
	formatStyle?: "UNFORMATTED" | "PREFORMATTED" | "MARKDOWN";
	markings?: string[];
	transition?: string;
	object?: { type: string; pk: string };
	thumbnail?: string;
	before?: Record<string, string> | null;
	after?: Record<string, string> | null;
};

const artifactKinds: { kind: string; label: string; icon: IconName; href: (s: Saved) => string }[] = [
	{ kind: "maps", label: "Map", icon: "globe-network", href: (s) => `/workspace/gaiaHomeApp?map=${encodeURIComponent(s.id)}` },
	{ kind: "graphs", label: "Graph", icon: "graph", href: (s) => `/workspace/graph?graph=${encodeURIComponent(s.id)}` },
	{ kind: "dossiers", label: "Dossier", icon: "document", href: (s) => `/workspace/dossier?dossier=${encodeURIComponent(s.id)}` },
	{ kind: "boards", label: "Board", icon: "column-layout", href: (s) => `/workspace/targetWorkbench?board=${encodeURIComponent(s.id)}` },
	{ kind: "decks", label: "Deck", icon: "presentation", href: (s) => `/workspace/slidesHomeApp?deck=${encodeURIComponent(s.id)}` },
	{ kind: "sheets", label: "Sheet", icon: "th", href: (s) => `/workspace/sheets?sheet=${encodeURIComponent(s.id)}` },
];

const loadNotes = async (): Promise<Note[]> => {
	const [stored, me, states, hits, channels, messages, ...lists] = await Promise.all([
		prefs.get().catch(() => undefined),
		fetchMe(),
		saved.list("notifications"),
		saved.list("inboxmessages"),
		saved.list("channels"),
		saved.list("messages"),
		...artifactKinds.map((k) => saved.list(k.kind)),
	]);
	const owners = lists.flat().map((s) => String(s.owner ?? s.createdBy ?? ""));
	await resolvePeople([...owners, ...(messages as Message[]).map((m) => m.author)]);
	const nameOf = (key: string, fallback: string) => knownPerson(key)?.displayName ?? fallback;
	const dms = new Set(channels.filter((c) => c.kind === "dm").map((c) => c.id));
	const shares = artifactKinds.flatMap((k, i) =>
		lists[i]
			.filter((s) => Boolean(s.owner ?? s.createdBy) && String(s.owner ?? s.createdBy) !== me.id)
			.map((s) => ({
			key: `${k.kind}:${s.id}`,
			category: "shares" as const,
			icon: k.icon,
			title: String(s.title ?? s.name ?? `Untitled ${k.label.toLowerCase()}`),
			detail: `${k.label} ${s.createdAt === s.updatedAt ? "created" : "updated"}`,
			from: nameOf(String(s.owner ?? s.createdBy ?? ""), "Unknown"),
			feed: `${k.label}s`,
			app: k.label,
			at: s.updatedAt,
			href: k.href(s),
		})),
	);
	const boards = lists[artifactKinds.findIndex((k) => k.kind === "boards")];
	const assigned = boards.flatMap((b) =>
		((b.cards as { id: string; title: string; assignee?: string; stage: string; created: string; archived?: boolean }[]) ?? [])
			.filter((c) => !c.archived && c.stage !== "done" && (c.assignee === me.id || c.assignee === me.username))
			.map((c) => ({
				key: `card:${b.id}:${c.id}`,
				category: "assigned" as const,
				icon: "person" as IconName,
				title: c.title,
				detail: `Assigned to you on ${String(b.name ?? "a board")}`,
				from: String(b.name ?? "Workbench"),
				feed: "Workbench",
				app: "Workbench",
				at: c.created,
				href: b.id && c.id ? `/workspace/targetWorkbench?board=${encodeURIComponent(b.id)}&card=${encodeURIComponent(c.id)}` : "/workspace/targetWorkbench",
			})),
	);
	const mentions = (messages as Message[])
		.filter((m) => m.author !== me.id && (dms.has(m.channel) || m.mentions?.some((x) => x.type === "user" && x.pk === me.id) || m.text.includes(`@${me.username}`)))
		.map((m) => ({
			channel: m.channel,
			seenAt: stored?.seen?.[m.channel],
			key: `message:${m.id}`,
			category: "mentions" as const,
			icon: "chat" as IconName,
			title: dms.has(m.channel) ? `${nameOf(m.author, "Someone")} sent you a message` : `${nameOf(m.author, "Someone")} in #${String(channels.find((c) => c.id === m.channel)?.name ?? "channel")}`,
			detail: m.text,
			from: nameOf(m.author, "Someone"),
			feed: String(channels.find((c) => c.id === m.channel)?.name ?? "Chat"),
			app: "Chat",
			at: m.createdAt,
			href: `/workspace/gothamChatApp?channel=${m.channel}&message=${encodeURIComponent(m.id)}`,
		}));
	const subscriptions = hits.map((h) => ({
		key: String(h.key),
		category: "subscriptions" as const,
		icon: (h.alertType === "geofence" ? "map-marker" : h.alertType === "search" ? "search" : h.alertType === "external" ? "notifications" : "eye-open") as IconName,
		title: String(h.title),
		detail: String(h.detail),
		from: String(h.from),
		feed: String(h.feed),
		app: String(h.app),
		at: String(h.at),
		href: String(h.href),
		subscriptionId: typeof h.subscriptionId === "string" ? h.subscriptionId : undefined,
		alertType: h.alertType === "object" || h.alertType === "search" || h.alertType === "geofence" || h.alertType === "external" ? h.alertType : undefined,
		formatStyle: h.formatStyle === "PREFORMATTED" || h.formatStyle === "MARKDOWN" ? h.formatStyle : undefined,
		markings: Array.isArray(h.markings) ? h.markings.map(String) : undefined,
		transition: typeof h.transition === "string" ? h.transition : undefined,
		object: h.object && typeof h.object === "object" ? (h.object as { type: string; pk: string }) : undefined,
		thumbnail: h.alertType === "object" && typeof (h.thumbnail as { property?: unknown } | undefined)?.property === "string" ? `/gotham/api/v1/inboxmessages/${encodeURIComponent(String(h.id))}/thumbnail` : undefined,
		before: (h.before as Record<string, string> | null | undefined) ?? null,
		after: (h.after as Record<string, string> | null | undefined) ?? null,
	}));
	return [...mentions, ...assigned, ...shares, ...subscriptions]
		.map((n) => {
			const state = states.find((s) => s.key === n.key);
			const seenAt = "seenAt" in n ? n.seenAt : undefined;
			return { ...n, state, read: inboxRead(n.at, seenAt, state), starred: Boolean(state?.starred), archived: Boolean(state?.archived) };
		})
		.sort((a, b) => b.at.localeCompare(a.at));
};

const NoteIcon = ({ note }: { note: Pick<Note, "icon" | "thumbnail"> }) => {
	const [failed, setFailed] = useState<string>();
	if (note.thumbnail && failed !== note.thumbnail) return <img className="gx-ib-thumb" src={note.thumbnail} alt="" width={16} height={16} onError={() => setFailed(note.thumbnail)} />;
	return <IconFor name={note.icon} size={12} />;
};

const mutePrefix = "inbox:";

export const useInboxCount = (enabled = true) => {
	const [count, setCount] = useState(0);
	useEffect(() => {
		if (!enabled) {
			setCount(0);
			return;
		}
		let revision = 0;
		const load = () => {
			const current = ++revision;
			return Promise.all([loadNotes(), fetch("/gotham/api/users/me/prefs", { cache: "no-store" }).then((response) => {
				if (!response.ok) throw new Error(`Could not load feed preferences (${response.status})`);
				return response.json() as Promise<{ muted?: string[]; seen?: Record<string, string> }>;
			})])
				.then(([notes, stored]) => {
					if (current !== revision) return;
					const silenced = (stored.muted ?? []).filter((m) => m.startsWith(mutePrefix)).map((m) => m.slice(mutePrefix.length));
					setCount(notes.filter((n) => !(n.channel ? inboxRead(n.at, stored.seen?.[n.channel], n.state) : n.read) && !n.archived && !silenced.includes(n.feed)).length);
				})
				.catch(() => undefined);
		};
		load();
		addEventListener("gotham:inbox", load);
		const timer = setInterval(load, 30000);
		return () => {
			revision++;
			clearInterval(timer);
			removeEventListener("gotham:inbox", load);
		};
	}, [enabled]);
	return count;
};

const views: { id: string; label: string; test: (n: Note) => boolean }[] = [
	{ id: "all", label: "All messages", test: (n) => !n.archived },
	{ id: "assigned", label: "Requests", test: (n) => !n.archived && n.category === "assigned" },
	{ id: "mentions", label: "High priority topics", test: (n) => !n.archived && n.category === "mentions" },
	{ id: "shares", label: "Shared with me", test: (n) => !n.archived && n.category === "shares" },
	{ id: "subscriptions", label: "Subscription alerts", test: (n) => !n.archived && n.category === "subscriptions" },
	{ id: "starred", label: "Starred", test: (n) => n.starred },
	{ id: "archived", label: "Archived", test: (n) => n.archived },
];

type FeedGroup = { category: Category; alertType?: Note["alertType"]; label: string; icon: IconName };
const inGroup = (n: Note, g: FeedGroup) => n.category === g.category && (!g.alertType || n.alertType === g.alertType);
const groups: FeedGroup[] = [
	{ category: "mentions", label: "Chat feeds", icon: "chat" },
	{ category: "assigned", label: "Workbench feeds", icon: "person" },
	{ category: "shares", label: "Artifact feeds", icon: "document" },
	{ category: "subscriptions", alertType: "object", label: "Object watch feeds", icon: "eye-open" },
	{ category: "subscriptions", alertType: "search", label: "Search feeds", icon: "search" },
	{ category: "subscriptions", alertType: "geofence", label: "Geofence alerts", icon: "map-marker" },
	{ category: "subscriptions", alertType: "external", label: "External alerts", icon: "notifications" },
];

const day = (at: string) => new Date(at).toLocaleDateString([], { month: "2-digit", day: "2-digit", year: "numeric" });

export const Inbox = () => {
	useArtifactTitle("Inbox");
	const [notes, setNotes] = useState<Note[]>();
	const [view, setView] = useState("all");
	const [feed, setFeed] = useState<string>();
	const [unreadOnly, setUnreadOnly] = useState(false);
	const [grouped, setGrouped] = useState(false);
	const [query, setQuery] = useState("");
	const [feedQuery, setFeedQuery] = useState("");
	const [selected, setSelected] = useState<string>();
	const [closed, setClosed] = useState<string[]>([]);
	const [more, setMore] = useState(false);
	const [muted, setMuted] = useState<string[]>([]);
	const [channels, setChannels] = useState<Record<string, string>>({});
	const [moving, setMoving] = useState<string>();
	const [dragging, setDragging] = useState<string>();
	const [dragOver, setDragOver] = useState<string>();
	const [channelName, setChannelName] = useState("");
	const [error, setError] = useState("");
	const [preferenceError, setPreferenceError] = useState(false);
	const [writeError, setWriteError] = useState("");
	const [channelError, setChannelError] = useState("");
	const [tip, setTip] = useState<string>();
	const [savingFeed, setSavingFeed] = useState(false);
	const feedWrite = useRef(false);
	const feedWriteRevision = useRef(0);
	const loadRevision = useRef(0);
	const settingsButton = useRef<HTMLButtonElement>(null);
	const groupButton = useRef<HTMLButtonElement>(null);
	const filterInput = useRef<HTMLInputElement>(null);
	const pending = useRef(new Map<string, Promise<{ state?: Saved; read: boolean; starred: boolean; archived: boolean }>>());
	const pendingFields = useRef(new Map<string, number>());
	const revisions = useRef(new Map<string, number>());
	const feedButtons = useRef(new Map<string, HTMLButtonElement>());
	const noteButtons = useRef(new Map<string, HTMLButtonElement>());
	const menuRemoval = useRef<{ key: string; row?: HTMLButtonElement; overlay: Element | null; run: () => void; focus: () => void }>();
	const archiveLatest = useRef<(note: Note) => void>(() => undefined);
	const noteMenuClosing = useRef<string>();
	const movingFeed = useRef<string>();
	const feedSearch = useRef<HTMLInputElement>(null);
	const loadRetry = useRef<HTMLButtonElement>(null);
	const retryFocus = useRef<HTMLButtonElement>();
	const listActions = useRef<HTMLButtonElement>(null);
	const filtersButton = useRef<HTMLButtonElement>(null);
	const openHeaderPopovers = useRef(new Set<HTMLElement>());
	const escapedFrom = useRef<{ trigger: HTMLButtonElement | null; at: number }>({ trigger: null, at: 0 });
	useEffect(() => {
		const held = new Set<EventTarget>();
		const hold = (event: KeyboardEvent) => {
			if (event.key !== "Enter" || !escapedFrom.current.trigger || event.target !== escapedFrom.current.trigger) return;
			if (performance.now() - escapedFrom.current.at > 500) return;
			held.add(event.target);
			event.preventDefault();
			event.stopImmediatePropagation();
		};
		const release = (event: KeyboardEvent) => {
			if (event.key !== "Enter" || !event.target || !held.delete(event.target)) return;
			event.preventDefault();
			event.stopImmediatePropagation();
		};
		const reset = () => {
			escapedFrom.current = { trigger: null, at: 0 };
			held.clear();
		};
		window.addEventListener("keydown", hold, true);
		window.addEventListener("keyup", release, true);
		window.addEventListener("pointerdown", reset, true);
		return () => {
			window.removeEventListener("keydown", hold, true);
			window.removeEventListener("keyup", release, true);
			window.removeEventListener("pointerdown", reset, true);
		};
	}, []);
	useEffect(() => {
		const closeTransient = () => {
			for (const node of openHeaderPopovers.current) node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
			setTip(undefined);
			if (!feedWrite.current) {
				setChannelError("");
				setMoving(undefined);
			}
		};
		addEventListener("popstate", closeTransient);
		return () => removeEventListener("popstate", closeTransient);
	}, []);
	const popoverLifecycle = (trigger: { current: HTMLButtonElement | null }) => ({
		onOpening: (node: HTMLElement) => {
			openHeaderPopovers.current.add(node);
			node.inert = false;
			if (node.parentElement) node.parentElement.inert = false;
			requestAnimationFrame(() => {
				if (node.inert) return;
				const active = document.activeElement;
				if (active && active !== document.body && active !== trigger.current && !active.classList.contains("bp6-overlay-start-focus-trap")) return;
				node.querySelector<HTMLElement>('input, button:not(:disabled), [role="menuitem"]:not([aria-disabled="true"])')?.focus();
			});
			node.onkeydown = (event) => {
				if (event.isComposing || event.keyCode === 229) {
					if (event.key === "Escape") event.stopPropagation();
					return;
				}
				if (event.key === "Escape") escapedFrom.current = { trigger: trigger.current, at: performance.now() };
				const menu = node.querySelector<HTMLElement>(".bp6-menu");
				if (menu) moveMenuFocus({ key: event.key, currentTarget: menu, preventDefault: () => event.preventDefault() } as unknown as ReactKeyboardEvent<HTMLElement>);
				if (event.key !== "Tab") return;
				const controls = [...node.querySelectorAll<HTMLElement>('input, button:not(:disabled), [role="menuitem"]:not([aria-disabled="true"])')];
				const index = controls.indexOf(document.activeElement as HTMLElement);
				if (index < 0 || (event.shiftKey ? index !== 0 : index !== controls.length - 1)) return;
				if (event.shiftKey) event.preventDefault();
				node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, which: 27, bubbles: true, cancelable: true }));
			};
		},
		onClosing: (node: HTMLElement) => {
			openHeaderPopovers.current.delete(node);
			const overlay = node.parentElement ?? node;
			if (overlay.contains(document.activeElement) || document.activeElement === trigger.current) {
				cancelRelease(trigger.current);
				trigger.current?.focus();
			}
			node.inert = true;
			overlay.inert = true;
			requestAnimationFrame(() => {
				if (node.inert && (!document.activeElement || document.activeElement === document.body || overlay.contains(document.activeElement))) trigger.current?.focus();
			});
		},
	});
	const contextMenuLifecycle = (trigger: () => HTMLButtonElement | undefined, onClosingExtra?: () => void) => ({
		onOpening: (node: HTMLElement) => {
			openHeaderPopovers.current.add(node);
			node.inert = false;
			if (node.parentElement) node.parentElement.inert = false;
			requestAnimationFrame(() => {
				if (node.inert) return;
				const active = document.activeElement;
				if (active && active !== document.body && active !== trigger() && !active.classList.contains("bp6-overlay-start-focus-trap")) return;
				node.querySelector<HTMLElement>('.bp6-menu > li > .bp6-menu-item:not(.bp6-disabled):not([aria-disabled="true"]), .bp6-menu > li > .bp6-popover-target[role="menuitem"]:not(.bp6-disabled):not([aria-disabled="true"])')?.focus();
			});
			node.onkeydown = (event) => {
				if (event.isComposing || event.keyCode === 229) {
					if (event.key === "Escape") event.stopPropagation();
					return;
				}
				const menu = node.querySelector<HTMLElement>(".bp6-menu");
				if (menu) moveMenuFocus({ key: event.key, currentTarget: menu, preventDefault: () => event.preventDefault() } as unknown as ReactKeyboardEvent<HTMLElement>);
				if (event.key !== "Tab") return;
				const controls = [...node.querySelectorAll<HTMLElement>('.bp6-menu > li > .bp6-menu-item:not(.bp6-disabled):not([aria-disabled="true"]), .bp6-menu > li > .bp6-popover-target[role="menuitem"]:not(.bp6-disabled):not([aria-disabled="true"])')];
				const index = controls.indexOf(document.activeElement as HTMLElement);
				if (index < 0 || (event.shiftKey ? index !== 0 : index !== controls.length - 1)) return;
				if (event.shiftKey) event.preventDefault();
				node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, which: 27, bubbles: true, cancelable: true }));
			};
		},
		onClosing: (node: HTMLElement) => {
			openHeaderPopovers.current.delete(node);
			const overlay = node.parentElement ?? node;
			if (overlay.contains(document.activeElement)) trigger()?.focus();
			onClosingExtra?.();
			node.inert = true;
			overlay.inert = true;
		},
	});
	const cancelRelease = (trigger: HTMLButtonElement | null) => {
		if (!trigger) return;
		const release = (event: KeyboardEvent) => {
			if (event.key !== " " && event.key !== "Enter") return;
			event.preventDefault();
			event.stopImmediatePropagation();
			clear();
		};
		const reset = (event: KeyboardEvent) => {
			if ((event.key === " " || event.key === "Enter") && !event.repeat) clear();
		};
		const clear = () => {
			trigger.removeEventListener("keyup", release, true);
			trigger.removeEventListener("keydown", reset, true);
			trigger.removeEventListener("blur", clear);
			trigger.removeEventListener("pointerdown", clear);
		};
		trigger.addEventListener("keyup", release, true);
		trigger.addEventListener("keydown", reset, true);
		trigger.addEventListener("blur", clear);
		trigger.addEventListener("pointerdown", clear);
	};
	const keys = useRef<{ move: (step: number) => void; act: (key: string, target?: HTMLElement | null) => void }>({ move: () => undefined, act: () => undefined });

	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			const target = event.target as HTMLElement | null;
			const rowEnter = event.key === "Enter" && Boolean(target?.closest(".gx-ib-open"));
			if ((event.defaultPrevented && !rowEnter) || event.isComposing || event.keyCode === 229 || event.metaKey || event.ctrlKey || event.altKey) return;
			if (event.key === "Enter" && noteMenuClosing.current && target && noteButtons.current.get(noteMenuClosing.current)?.contains(target)) {
				event.preventDefault();
				return;
			}
			if (target?.closest("input, textarea, [contenteditable='true'], .bp6-overlay")) return;
			if (event.key === "Enter" && target?.closest("button, a, summary, [role='button'], [role='tab'], [role='menuitem']") && !target.closest(".gx-ib-open")) return;
			if (event.key === "Escape" && document.querySelector(".bp6-popover-content")) return;
			if (event.key === "ArrowDown" || event.key === "j") {
				event.preventDefault();
				return keys.current.move(1);
			}
			if (event.key === "ArrowUp" || event.key === "k") {
				event.preventDefault();
				return keys.current.move(-1);
			}
			if (!"esu".includes(event.key) && event.key !== "Enter" && event.key !== "Escape") return;
			event.preventDefault();
			keys.current.act(event.key, target);
		};
		addEventListener("keydown", onKey);
		return () => removeEventListener("keydown", onKey);
	}, []);

	const refresh = useCallback(() => {
		const revision = ++loadRevision.current;
		const fieldsAtStart = new Set(pendingFields.current.keys());
		const versionsAtStart = new Map(revisions.current);
		const prefRevision = feedWriteRevision.current;
		const preferenceWritePending = feedWrite.current;
		const prefsRead = fetch("/gotham/api/users/me/prefs", { cache: "no-store" })
			.then((response) => (response.ok ? (response.json() as Promise<{ muted?: string[]; feedChannels?: Record<string, string>; seen?: Record<string, string> }>) : undefined))
			.catch(() => undefined);
		setError("");
		return Promise.all([loadNotes(), prefsRead])
			.then(([loaded, stored]) => {
				if (loadRevision.current !== revision) return;
				setPreferenceError(!stored);
				if (stored && !preferenceWritePending && !feedWrite.current && feedWriteRevision.current === prefRevision) {
					setMuted((stored.muted ?? []).filter((entry) => entry.startsWith(mutePrefix)).map((entry) => entry.slice(mutePrefix.length)));
					setChannels(stored.feedChannels ?? {});
				}
				setNotes((current) => loaded.map((loadedItem) => {
					const seenAt = stored && loadedItem.channel ? stored.seen?.[loadedItem.channel] : loadedItem.seenAt;
					const item = loadedItem.channel && stored ? { ...loadedItem, seenAt, read: inboxRead(loadedItem.at, seenAt, loadedItem.state) } : loadedItem;
					const previous = current?.find((note) => note.key === item.key);
					if (!previous) return item;
					const keep = (field: "read" | "starred" | "archived") => {
						const fieldKey = `${item.key}:${field}`;
						return fieldsAtStart.has(fieldKey) || pendingFields.current.has(fieldKey) || revisions.current.get(fieldKey) !== versionsAtStart.get(fieldKey);
					};
					return {
						...item,
						state: previous.state ?? item.state,
						read: keep("read") ? previous.read : item.read,
						starred: keep("starred") ? previous.starred : item.starred,
						archived: keep("archived") ? previous.archived : item.archived,
					};
				}));
			})
			.catch((e) => { if (loadRevision.current === revision) setError(String(e)); });
	}, []);

	useEffect(() => {
		refresh();
	}, [refresh]);

	useEffect(() => {
		const retry = retryFocus.current;
		if (!retry || (!notes && !error)) return;
		const active = document.activeElement;
		if (!active || active === document.body || active === retry) {
			if (notes) feedSearch.current?.focus();
			else loadRetry.current?.focus();
		}
		retryFocus.current = undefined;
	}, [notes, error]);

	const moveFeed = async (name: string, channel?: string, inDialog = false) => {
		if (feedWrite.current) return;
		feedWrite.current = true;
		feedWriteRevision.current += 1;
		setSavingFeed(true);
		if (inDialog) setChannelError("");
		else setWriteError("");
		try {
			const response = await fetch("/gotham/api/users/me/prefs", { cache: "no-store" });
			if (!response.ok) throw new Error(`Could not load feed preferences (${response.status})`);
			const stored = (await response.json()) as { muted?: string[]; feedChannels?: Record<string, string> };
			setPreferenceError(false);
			setMuted((stored.muted ?? []).filter((entry) => entry.startsWith(mutePrefix)).map((entry) => entry.slice(mutePrefix.length)));
			const next = Object.fromEntries(Object.entries(stored.feedChannels ?? {}).filter(([f]) => f !== name));
			if (channel) next[name] = channel;
			await prefs.update({ feedChannels: next });
			setChannels(next);
			setChannelError("");
			setMoving(undefined);
			setChannelName("");
		} catch (error) {
			if (inDialog) setChannelError(String(error));
			else setWriteError(String(error));
		} finally {
			feedWrite.current = false;
			setSavingFeed(false);
		}
	};

	const toggleMute = async (name: string) => {
		if (feedWrite.current) return;
		feedWrite.current = true;
		feedWriteRevision.current += 1;
		setSavingFeed(true);
		setWriteError("");
		try {
			const response = await fetch("/gotham/api/users/me/prefs", { cache: "no-store" });
			if (!response.ok) throw new Error(`Could not load feed preferences (${response.status})`);
			const stored = (await response.json()) as { muted?: string[]; feedChannels?: Record<string, string> };
			setPreferenceError(false);
			setChannels(stored.feedChannels ?? {});
			const key = `${mutePrefix}${name}`;
			const existing = stored.muted ?? [];
			const next = muted.includes(name) ? existing.filter((entry) => entry !== key) : [...existing.filter((entry) => entry !== key), key];
			await prefs.update({ muted: next });
			setMuted(next.filter((entry) => entry.startsWith(mutePrefix)).map((entry) => entry.slice(mutePrefix.length)));
			if (next.includes(key)) {
				if (feed === name) setFeed(undefined);
				setSelected((selected) => notes?.some((note) => note.key === selected && note.feed === name) ? undefined : selected);
			}
			dispatchEvent(new CustomEvent("gotham:inbox"));
		} catch (error) {
			setWriteError(String(error));
		} finally {
			feedWrite.current = false;
			setSavingFeed(false);
		}
	};

	const patch = async (targets: Note[], change: Partial<Pick<Note, "read" | "starred" | "archived">>) => {
		const keys = targets.map((t) => t.key);
		setWriteError("");
		setNotes((list) => list?.map((n) => (keys.includes(n.key) ? { ...n, ...change } : n)));
		await Promise.all(targets.map((n) => {
			const fields = Object.keys(change) as (keyof typeof change)[];
			const versions = new Map(fields.map((field) => {
				const key = `${n.key}:${field}`;
				const version = (revisions.current.get(key) ?? 0) + 1;
				revisions.current.set(key, version);
				pendingFields.current.set(key, (pendingFields.current.get(key) ?? 0) + 1);
				return [field, version];
			}));
			const prior = pending.current.get(n.key) ?? Promise.resolve({ state: n.state, read: n.read, starred: n.starred, archived: n.archived });
			const next = prior.then(async (previous) => {
				const body = { key: n.key, read: previous.read, starred: previous.starred, archived: previous.archived, ...change, ...unreadCursor(change.read, n.seenAt) };
				try {
					const state = previous.state ? await saved.update("notifications", previous.state.id, body) : await saved.create("notifications", body);
					setNotes((list) => list?.map((item) => item.key === n.key ? { ...item, state } : item));
					dispatchEvent(new CustomEvent("gotham:inbox"));
					return { ...body, state };
				} catch (error) {
					const rollback = Object.fromEntries(fields.filter((field) => revisions.current.get(`${n.key}:${field}`) === versions.get(field)).map((field) => [field, previous[field]]));
					setNotes((list) => list?.map((item) => item.key === n.key ? { ...item, ...rollback } : item));
					setWriteError(String(error));
					return previous;
				}
			});
			pending.current.set(n.key, next);
			return next.finally(() => {
				for (const field of fields) {
					const key = `${n.key}:${field}`;
					const remaining = (pendingFields.current.get(key) ?? 1) - 1;
					if (remaining <= 0) pendingFields.current.delete(key);
					else pendingFields.current.set(key, remaining);
				}
				if (pending.current.get(n.key) === next) pending.current.delete(n.key);
			});
		}));
	};

	const select = (n: Note) => {
		setTip(undefined);
		setSelected(n.key);
		if (!n.read) patch([n], { read: true });
	};

	if (!notes)
		return error ? (
			<Callout role="alert" intent="danger" className="gx-pad" title="Inbox failed to load">
				<p>{error}</p>
				<Button ref={loadRetry} icon="refresh" text="Try again" onClick={(event) => { retryFocus.current = document.activeElement === event.currentTarget ? event.currentTarget : undefined; refresh(); }} />
			</Callout>
		) : (
			<output className="gx-ib-loading" aria-label="Loading messages">
				<Spinner size={24} />
			</output>
		);

	const current = views.find((v) => v.id === view) ?? views[0];
	const needle = query.trim().toLowerCase();
	const feedNeedle = feedQuery.trim().toLowerCase();
	const matching = notes
		.filter((n) => (feed ? !n.archived && n.feed === feed : current.test(n) && !muted.includes(n.feed)))
		.filter((n) => !needle || `${n.title} ${n.detail} ${n.from}`.toLowerCase().includes(needle));
	const shown = matching.filter((n) => !unreadOnly || !n.read || n.key === selected);
	const active = shown.find((n) => n.key === selected);
	const unread = (test: (n: Note) => boolean) => notes.filter((n) => !n.read && !muted.includes(n.feed) && test(n)).length;
	const feedsOf = (group: FeedGroup) => [...new Set(notes.filter((n) => inGroup(n, group) && !n.archived).map((n) => n.feed))].filter((f) => !feedNeedle || f.toLowerCase().includes(feedNeedle));
	const sections = grouped ? [...new Set(shown.map((n) => n.feed))].map((label) => ({ label, items: shown.filter((n) => n.feed === label) })) : [{ label: "", items: shown }];
	const displayed = sections.flatMap((section) => section.items);
	const title = feed ?? current.label;
	const unreadShown = shown.filter((n) => !n.read).length;
	const empty = (() => {
		if (needle && unreadOnly && matching.length) return { icon: "search" as IconName, title: "No unread matching messages", description: `No unread messages in ${title} match "${query.trim()}".` };
		if (needle) return { icon: "search" as IconName, title: "No matching messages", description: `Nothing in ${title} matches "${query.trim()}".` };
		if (unreadOnly) return { icon: "tick-circle" as IconName, title: "No unread messages", description: `Everything in ${title} has been read.` };
		if (!feed && view === "starred") return { icon: "star-empty" as IconName, title: "No starred messages", description: "Star a message to keep it here." };
		if (!feed && view === "archived") return { icon: "archive" as IconName, title: "No archived messages", description: "Messages you archive show up here." };
		return { icon: "inbox" as IconName, title: "No messages", description: "Notifications from chat, Workbench, shared artifacts and your subscriptions show up here." };
	})();

	const leavesList = (n: Note, archived = !n.archived) => feed ? archived : !current.test({ ...n, archived, read: true });
	const archive = (n: Note) => {
		if (leavesList(n)) {
			const at = displayed.findIndex((x) => x.key === n.key);
			const next = displayed[at + 1] ?? displayed[at - 1];
			setSelected((current) => current === n.key ? next?.key : current);
			if (n.key === selected && next && !next.read) patch([next], { read: true });
		}
		patch([n], archiveChange(n.archived));
	};
	archiveLatest.current = archive;

	const focusMessageRow = (key: string) => {
		const row = noteButtons.current.get(key);
		row?.focus({ preventScroll: true });
		row?.scrollIntoView({ block: "nearest", inline: "nearest" });
	};

	const archiveFromToolbar = (n: Note) => {
		const origin = document.activeElement instanceof HTMLElement && document.activeElement.closest(".gx-ib-detail-bar") ? document.activeElement : undefined;
		const at = displayed.findIndex((item) => item.key === n.key);
		const next = leavesList(n) ? displayed[at + 1] ?? displayed[at - 1] : undefined;
		if (origin && !leavesList(n)) {
			requestAnimationFrame(() => {
				if (!document.activeElement || document.activeElement === document.body || document.activeElement === origin) origin.focus();
			});
		}
		archive(n);
		if (origin && leavesList(n)) {
			requestAnimationFrame(() => {
				const focused = document.activeElement;
				if (focused && focused !== document.body && focused !== origin) return;
				if (next) focusMessageRow(next.key);
				else groupButton.current?.focus({ preventScroll: true });
			});
		}
	};

	const archiveMany = (targets: Note[]) => {
		setSelected((key) => targets.some((n) => n.key === key && leavesList(n, true)) ? undefined : key);
		return patch(targets, { archived: true, read: true });
	};

	const toggleStar = (n: Note) => {
		if (n.starred && !feed && view === "starred") setSelected((key) => key === n.key ? undefined : key);
		return patch([n], { starred: !n.starred });
	};

	const starFromToolbar = (n: Note, keyboard: boolean) => {
		if (keyboard && n.starred && !feed && view === "starred") groupButton.current?.focus();
		toggleStar(n);
	};

	const tipToken = (id: string) => (active ? `${view}:${feed ?? ""}:${active.key}:${active.archived ? "a" : "i"}:${id}` : undefined);
	const tipProps = (id: string) => {
		const token = tipToken(id);
		return {
			portalClassName: "gx-ib-tip",
			isOpen: Boolean(token && tip === token),
			onInteraction: (next: boolean, event?: React.SyntheticEvent<HTMLElement>) => {
				const native = event && ("nativeEvent" in event ? event.nativeEvent : event);
				if (!next && native instanceof KeyboardEvent && (native.isComposing || native.keyCode === 229)) return;
				setTip(next ? token : (current) => (current === token ? undefined : current));
			},
		};
	};
	const closeTip = (event: ReactKeyboardEvent) => {
		if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.key !== "Escape" || !tip) return;
		event.stopPropagation();
		setTip(undefined);
	};

	const deleted = (n: Note) => n.after === null && Boolean(n.object);
	const openNote = (n: Note) => {
		if (!deleted(n) && n.href) navigate(n.href);
	};

	keys.current = {
		move: (step) => {
			if (!displayed.length) return;
			const at = displayed.findIndex((n) => n.key === selected);
			const next = at < 0 ? displayed[step > 0 ? 0 : displayed.length - 1] : displayed[Math.min(Math.max(at + step, 0), displayed.length - 1)];
			if (next) {
				select(next);
				const origin = document.activeElement;
				if (origin?.closest(".gx-ib-open")) requestAnimationFrame(() => {
					if (document.activeElement === origin) focusMessageRow(next.key);
				});
			}
		},
		act: (key, target) => {
			const focusLater = (origin: Element | null, resolve: () => HTMLElement | null | undefined) => {
				if (!origin) return;
				requestAnimationFrame(() => {
					if (!document.activeElement || document.activeElement === document.body || document.activeElement === origin) resolve()?.focus({ preventScroll: true });
				});
			};
			if (key === "Escape") {
				const origin = document.activeElement;
				const currentNote = active;
				if (currentNote && (origin?.closest(".gx-ib-detail") || (unreadOnly && currentNote.read && noteButtons.current.get(currentNote.key)?.contains(origin)))) {
					focusLater(origin, () => (unreadOnly && currentNote.read ? groupButton.current : noteButtons.current.get(currentNote.key) ?? groupButton.current));
				}
				return setSelected(undefined);
			}
			if (key === "Enter" && target?.closest(".gx-ib-open")) {
				const focused = displayed.find((note) => noteButtons.current.get(note.key)?.contains(target));
				if (focused) return openNote(focused);
			}
			if (!active) return;
			if (key === "Enter") return openNote(active);
			if (key === "e") {
				const origin = document.activeElement;
				if (leavesList(active)) {
					const at = displayed.findIndex((item) => item.key === active.key);
					const next = displayed[at + 1] ?? displayed[at - 1];
					const following = next && next.key !== active.key ? next : undefined;
					if (noteButtons.current.get(active.key)?.contains(origin)) focusLater(origin, () => (following ? noteButtons.current.get(following.key) : groupButton.current));
					else if (origin?.closest(following ? ".gx-ib-watch" : ".gx-ib-detail")) focusLater(origin, () => (following ? noteButtons.current.get(following.key) : groupButton.current));
				}
				return archive(active);
			}
			if (key === "s") {
				const origin = document.activeElement;
				if (active.starred && !feed && view === "starred" && (noteButtons.current.get(active.key)?.contains(origin) || origin?.closest(".gx-ib-detail"))) {
					focusLater(origin, () => groupButton.current);
				}
				return toggleStar(active);
			}
			if (key === "u") return patch([active], { read: !active.read });
		},
	};

	const noteMenu = (n: Note) => {
		const unreadFeed = notes.filter((x) => x.feed === n.feed && !x.archived && !x.read);
		return (
			<Menu className="gx-ib-menu">
				{n.href && <MenuItem icon="share" text={deleted(n) ? "Object deleted" : `Open in ${n.app}`} disabled={deleted(n)} onClick={() => openNote(n)} />}
				{n.href && <MenuDivider />}
				<MenuItem icon={n.read ? "envelope" : "tick"} text={n.read ? "Mark as unread" : "Mark as read"} onClick={() => patch([n], { read: !n.read })} />
				<MenuItem icon={n.starred ? "star-empty" : "star"} text={n.starred ? "Unstar" : "Star"} onClick={(event) => {
					if (event.detail === 0 && n.starred && !feed && view === "starred") {
						if (noteMenuClosing.current === n.key) return;
						menuRemoval.current = { key: n.key, row: noteButtons.current.get(n.key), overlay: event.currentTarget.closest(".bp6-overlay"), run: () => toggleStar(n), focus: () => groupButton.current?.focus({ preventScroll: true }) };
					} else toggleStar(n);
				}} />
				<MenuItem icon={n.archived ? "unarchive" : "archive"} text={n.archived ? "Move to inbox" : "Archive"} onClick={(event) => {
					if (event.detail !== 0 || !leavesList(n)) return archive(n);
					if (noteMenuClosing.current === n.key) return;
					const at = displayed.findIndex((item) => item.key === n.key);
					const next = displayed[at + 1] ?? displayed[at - 1];
					menuRemoval.current = {
						key: n.key, row: noteButtons.current.get(n.key), overlay: event.currentTarget.closest(".bp6-overlay"),
						run: () => archiveLatest.current(n), focus: () => {
							if (next && noteButtons.current.has(next.key)) focusMessageRow(next.key);
							else groupButton.current?.focus({ preventScroll: true });
						},
					};
				}} />
				<MenuDivider />
				<MenuItem icon="filter" text={`Show only ${n.feed}`} onClick={() => { setFeed(n.feed); setSelected(undefined); }} />
				<MenuItem icon="tick" text={`Mark ${n.feed} as read`} disabled={unreadFeed.length === 0} onClick={() => patch(unreadFeed, { read: true })} />
			</Menu>
		);
	};

	const customChannels = [...new Set(notes.filter((n) => channels[n.feed] && !n.archived).map((n) => channels[n.feed]))].sort();
	const iconOf = (f: string) => notes.find((n) => n.feed === f)?.icon ?? "document";
	const sidebar = [
		...groups.map((g) => ({ id: g.alertType ?? g.category, label: g.label, feeds: feedsOf(g).filter((f) => !channels[f]), test: (x: Note) => inGroup(x, g) && !channels[x.feed] })),
		...customChannels.map((c) => ({ id: `channel:${c}`, label: c, icon: "folder-close" as IconName, feeds: [...new Set(notes.filter((n) => !n.archived && channels[n.feed] === c).map((n) => n.feed))].filter((f) => !feedNeedle || f.toLowerCase().includes(feedNeedle)), test: (x: Note) => channels[x.feed] === c })),
	];

	const feedMenu = (name: string) => {
		const feedNotes = notes.filter((x) => x.feed === name && !x.archived);
		const unreadFeed = feedNotes.filter((x) => !x.read);
		const readFeed = feedNotes.filter((x) => x.read);
		return (
			<Menu>
				{savingFeed && <MenuItem disabled icon="time" text="Saving feed settings..." />}
				<MenuItem icon={muted.includes(name) ? "notifications" : "notifications-snooze"} text={muted.includes(name) ? "Unmute feed" : "Mute feed"} disabled={savingFeed} onClick={() => toggleMute(name)} />
				<MenuItem icon="folder-shared" text="Move to channel" disabled={savingFeed} submenuProps={{ className: "gx-ib-channel-menu" }} popoverProps={{ canEscapeKeyClose: false, modifiers: { preventOverflow: { options: { altAxis: true, padding: 8 } } } }}>
					{customChannels.filter((c) => c !== channels[name]).map((c) => (
						<MenuItem key={c} icon="folder-close" text={c} onClick={() => moveFeed(name, c)} />
					))}
					{customChannels.some((c) => c !== channels[name]) && <MenuDivider />}
					<MenuItem icon="add" text="New channel..." onClick={() => { movingFeed.current = name; setChannelName(""); setChannelError(""); setMoving(name); }} />
				</MenuItem>
				{channels[name] && <MenuItem icon="remove" text="Remove from channel" disabled={savingFeed} onClick={() => moveFeed(name)} />}
				<MenuDivider />
				<MenuItem icon="tick" text="Mark feed as read" disabled={unreadFeed.length === 0} onClick={() => patch(unreadFeed, { read: true })} />
				<MenuItem icon="envelope" text="Mark feed as unread" disabled={readFeed.length === 0} onClick={() => patch(readFeed, { read: false })} />
				<MenuItem icon="archive" text="Archive feed" disabled={feedNotes.length === 0} onClick={() => archiveMany(feedNotes)} />
			</Menu>
		);
	};

	const item = (n: Note) => (
		<ContextMenu key={n.key} content={noteMenu(n)} onContextMenuCapture={(event) => {
			if (menuRemoval.current?.key !== n.key) return;
			event.preventDefault();
			event.stopPropagation();
		}} popoverProps={{ placement: "bottom-start", ...contextMenuLifecycle(() => noteButtons.current.get(n.key), () => { noteMenuClosing.current = n.key; }), onClosed: () => {
			if (noteMenuClosing.current === n.key) noteMenuClosing.current = undefined;
			const pending = menuRemoval.current;
			if (pending?.key !== n.key) return;
			menuRemoval.current = undefined;
			const focused = document.activeElement;
			const handoff = focused === document.body || focused === pending.row || Boolean(focused && pending.overlay?.contains(focused));
			pending.run();
			if (handoff) pending.focus();
		} }} className={`gx-ib-item${n.key === selected ? " gx-active" : ""}${n.read ? "" : " gx-ib-new"}`} tagName="li">
			<Button ref={(element) => {
				if (element) {
					noteButtons.current.set(n.key, element);
					return;
				}
				noteButtons.current.delete(n.key);
				queueMicrotask(() => {
					if (noteButtons.current.has(n.key) || menuRemoval.current?.key !== n.key) return;
					const pending = menuRemoval.current;
					menuRemoval.current = undefined;
					if (noteMenuClosing.current === n.key) noteMenuClosing.current = undefined;
					pending.run();
				});
			}} variant="minimal" className="gx-plain gx-ib-open" aria-current={n.key === selected ? "true" : undefined} onClick={() => select(n)} onDoubleClick={() => openNote(n)}>
				<span className={`gx-ib-dot${n.read ? "" : " gx-ib-unread"}`} />
				<span className="gx-ib-text">
					<span className="gx-ib-from">
						<span className="gx-ib-icon">
							<NoteIcon note={n} />
						</span>
						<span className="gx-ib-source-name" title={n.from}>{n.from}</span>
					</span>
					<span className="gx-ib-subject" title={n.title}>{n.title}</span>
					<span className="gx-ib-date">{day(n.at)}</span>
				</span>
				{n.starred && <Icon icon="star" size={12} className="gx-ib-star" />}
			</Button>
		</ContextMenu>
	);

	return (
		<div className="gx-ib">
			<aside className="gx-ib-side" aria-label="Inbox feeds">
				<div className="gx-ib-side-head">
					<InputGroup inputRef={feedSearch} small leftIcon="search" placeholder="Search for feeds..." aria-label="Search for feeds" value={feedQuery} onValueChange={setFeedQuery} className="gx-ib-feedsearch" />
					<Popover
						minimal
						placement="bottom-end"
						{...popoverLifecycle(settingsButton)}
						content={
							<Menu>
								<MenuItem icon={unreadOnly ? "eye-open" : "eye-off"} text={unreadOnly ? "Show read messages" : "Hide read messages"} onClick={() => setUnreadOnly(!unreadOnly)} />
								<MenuItem icon={more ? "minimize" : "maximize"} text={more ? "Hide starred and archived" : "Show starred and archived"} onClick={() => {
									if (more && (view === "starred" || view === "archived")) {
										setView("all");
										if (!feed) setSelected(undefined);
									}
									setMore(!more);
								}} />
							</Menu>
						}
					>
						<Button ref={settingsButton} variant="minimal" small icon="cog" aria-label="Inbox settings" />
					</Popover>
				</div>
				<div className="gx-ib-side-list">
					{views
						.filter((v) => more || (v.id !== "starred" && v.id !== "archived"))
						.map((v) => {
							const n = unread(v.test);
							return (
								<Button
									variant="minimal"
									key={v.id}
									className={`gx-plain gx-ib-view${v.id === "all" ? " gx-ib-top" : ""}${!feed && view === v.id ? " gx-active" : ""}`}
									aria-current={!feed && view === v.id ? "true" : undefined}
									onClick={() => {
										setView(v.id);
										setFeed(undefined);
										setSelected(undefined);
									}}
								>
									<span className="gx-ib-view-name">{v.label}</span>
									{n > 0 && v.id !== "all" && <span className="gx-ib-count">{n}</span>}
								</Button>
							);
						})}
					{sidebar.map((g) => {
						const open = !closed.includes(g.id);
						const list = g.feeds;
						const n = unread((x) => !x.archived && g.test(x));
						const channel = g.id.startsWith("channel:") ? g.id.slice("channel:".length) : undefined;
						return (
							<div key={g.id} className="gx-ib-group">
								<Button
									variant="minimal"
									className={`gx-plain gx-ib-group-head${dragOver === g.id ? " gx-active" : ""}`}
									aria-expanded={open}
									onClick={() => setClosed(open ? [...closed, g.id] : closed.filter((c) => c !== g.id))}
									onDragOver={(e) => {
										if (!dragging) return;
										e.preventDefault();
										setDragOver(g.id);
									}}
									onDragLeave={() => setDragOver((at) => (at === g.id ? undefined : at))}
									onDrop={(e) => {
										e.preventDefault();
										setDragOver(undefined);
										const name = e.dataTransfer.getData("text/plain") || dragging;
										if (name) moveFeed(name, channel);
									}}
								>
									<Icon icon={open ? "chevron-down" : "chevron-right"} size={12} />
									<span className="gx-ib-view-name" title={g.label}>{g.label}</span>
									{n > 0 && <span className="gx-ib-count">{n}</span>}
								</Button>
								{open &&
									list.map((f) => {
										const c = unread((x) => !x.archived && x.feed === f);
										return (
											<ContextMenu key={f} content={feedMenu(f)} popoverProps={{ placement: "bottom-start", ...contextMenuLifecycle(() => feedButtons.current.get(f)) }}>
												<Button
													variant="minimal"
													ref={(element) => { if (element) feedButtons.current.set(f, element); else feedButtons.current.delete(f); }}
													className={`gx-plain gx-ib-feed${feed === f ? " gx-active" : ""}`}
													aria-current={feed === f ? "true" : undefined}
													draggable
													onDragStart={(e) => {
														e.dataTransfer.effectAllowed = "move";
														e.dataTransfer.setData("text/plain", f);
														setDragging(f);
													}}
													onDragEnd={() => {
														setDragging(undefined);
														setDragOver(undefined);
													}}
													onClick={() => { setFeed(f); setSelected(undefined); }}
												>
													<Icon icon={muted.includes(f) ? "notifications-snooze" : iconOf(f)} size={14} />
													<span className="gx-ib-view-name" title={f}>{f}</span>
													{c > 0 && <span className="gx-ib-feed-count">{c}</span>}
												</Button>
											</ContextMenu>
										);
									})}
							</div>
						);
					})}
					{feedNeedle && sidebar.every((g) => g.feeds.length === 0) && <p className="gx-ib-feed-empty">No feeds match "{feedQuery.trim()}".</p>}
				</div>
			</aside>
			<Dialog className="gx-ib-channel-dialog" isOpen={moving !== undefined} canEscapeKeyClose={!savingFeed} canOutsideClickClose={!savingFeed} isCloseButtonShown={!savingFeed} onClose={() => { if (!feedWrite.current) { setChannelError(""); setMoving(undefined); } }} onOpening={(node) => { node.inert = false; if (node.parentElement) node.parentElement.inert = false; }} onClosing={(node) => { const overlay = node.parentElement ?? node; if (movingFeed.current && overlay.contains(document.activeElement)) feedButtons.current.get(movingFeed.current)?.focus(); node.inert = true; overlay.inert = true; }} onClosed={(node) => { const active = document.activeElement; if (movingFeed.current && (!active || active === document.body || node.contains(active))) feedButtons.current.get(movingFeed.current)?.focus(); movingFeed.current = undefined; }} shouldReturnFocusOnClose={false} title="New channel" style={{ width: 360 }}>
				<DialogBody>
					{channelError && <Callout role="alert" intent="danger" title="Could not save that change"><p>{channelError}</p></Callout>}
					<InputGroup autoFocus readOnly={savingFeed} aria-busy={savingFeed} placeholder="Channel name" aria-label="Channel name" maxLength={60} value={channelName} onValueChange={setChannelName} onKeyDown={(e) => { if (e.key === "Escape" && (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229)) { e.stopPropagation(); return; } if (e.key === "Enter" && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229 && channelName.trim() && moving) moveFeed(moving, channelName, true); }} />
				</DialogBody>
				<DialogFooter
					actions={
						<>
							<Button text="Cancel" disabled={savingFeed} onClick={() => { setChannelError(""); setMoving(undefined); }} />
							<Button intent="primary" text="Create" aria-label={savingFeed ? "Saving channel" : "Create"} aria-busy={savingFeed} aria-disabled={savingFeed || !channelName.trim()} className={savingFeed || !channelName.trim() ? "bp6-disabled" : undefined} icon={savingFeed ? <Spinner size={14} /> : undefined} onClick={() => { if (moving && channelName.trim()) moveFeed(moving, channelName, true); }} />
						</>
					}
				/>
			</Dialog>
			<section className="gx-ib-list" aria-label="Messages">
				<header className="gx-ib-list-head">
					<span title={title}>{title}</span>
					<Popover
						minimal
						placement="bottom-end"
						modifiers={{ preventOverflow: { options: { altAxis: true, padding: 4 } } }}
						{...popoverLifecycle(listActions)}
						content={
							<Menu onClickCapture={(event) => {
								if (!event.currentTarget.closest(".bp6-popover-exit")) return;
								event.preventDefault();
								event.stopPropagation();
							}}>
								<MenuItem icon="tick" text="Mark all as read" disabled={unreadShown === 0} onClick={() => patch(shown, { read: true })} />
								<MenuItem icon="envelope" text="Mark all as unread" disabled={shown.length === 0 || unreadShown === shown.length} onClick={() => patch(shown, { read: false })} />
								<MenuItem icon="archive" text="Archive all" disabled={!shown.some((n) => !n.archived)} onClick={() => archiveMany(shown.filter((n) => !n.archived))} />
								<MenuItem icon="refresh" text="Refresh" onClick={refresh} />
							</Menu>
						}
					>
						<Button ref={listActions} variant="minimal" small icon="more" aria-label="List actions" />
					</Popover>
				</header>
				<div className="gx-ib-toolbar">
					<Popover
						minimal
						placement="bottom-start"
						modifiers={{ preventOverflow: { options: { altAxis: true, padding: 4 } } }}
						{...popoverLifecycle(filtersButton)}
						content={
							<div className="gx-ib-filterbox">
								<InputGroup small autoFocus inputRef={filterInput} leftIcon="search" placeholder="Filter messages..." aria-label="Filter messages" value={query} onValueChange={(value) => {
									setQuery(value);
									setSelected((key) => {
										const note = notes.find((n) => n.key === key);
										return note && `${note.title} ${note.detail} ${note.from}`.toLowerCase().includes(value.trim().toLowerCase()) ? key : undefined;
									});
								}} />
								<Button small variant="minimal" icon={unreadOnly ? "tick" : "blank"} text="Unread only" aria-pressed={unreadOnly} onClick={() => setUnreadOnly(!unreadOnly)} />
								<Button small variant="minimal" icon="cross" text="Clear filters" disabled={!needle && !unreadOnly} onClick={() => { setQuery(""); setUnreadOnly(false); filterInput.current?.focus(); }} />
							</div>
						}
					>
						<Button ref={filtersButton} variant="minimal" small icon="filter" text={`Filters (${(needle ? 1 : 0) + (unreadOnly ? 1 : 0)})`} />
					</Popover>
					<Popover
						minimal
						placement="bottom-end"
						{...popoverLifecycle(groupButton)}
						content={
							<Menu>
								<MenuItem icon={grouped ? "blank" : "tick"} text="No groups" onClick={() => setGrouped(false)} />
								<MenuItem icon={grouped ? "tick" : "blank"} text="By feed" onClick={() => setGrouped(true)} />
							</Menu>
						}
					>
						<Button ref={groupButton} variant="minimal" small icon="list" text="Group by" />
					</Popover>
				</div>
				<div className="gx-ib-items">
					{error && (
						<Callout role="alert" intent="warning" className="gx-ib-stale" icon="warning-sign" title="Could not refresh messages">
							<p>{error}</p>
							<Button small icon="refresh" text="Try again" onClick={(event) => { if (document.activeElement === event.currentTarget) listActions.current?.focus(); refresh(); }} />
						</Callout>
					)}
					{preferenceError && (
						<Callout role="alert" intent="warning" className="gx-ib-stale" icon="warning-sign" title="Feed settings unavailable">
							<p>Muted feeds and channel assignments may be out of date.</p>
							<Button small icon="refresh" text="Try again" onClick={(event) => { if (document.activeElement === event.currentTarget) listActions.current?.focus(); refresh(); }} />
						</Callout>
					)}
					{writeError && (
						<Callout role="alert" intent="danger" className="gx-ib-stale" icon="error" title="Could not save that change">
							<p>{writeError}</p>
							<Button small icon="cross" text="Dismiss" onClick={(event) => { if (document.activeElement === event.currentTarget) listActions.current?.focus(); setWriteError(""); }} />
						</Callout>
					)}
					{shown.length === 0 && <NonIdealState icon={empty.icon} title={empty.title} description={empty.description} />}
					{sections.map((g) => (
						<ul key={g.label || "all"}>
							{g.label && <li className="gx-ib-section">{g.label}</li>}
							{g.items.map(item)}
						</ul>
					))}
				</div>
			</section>
			<section className="gx-ib-detail" aria-label="Selected message">
				{active ? (
					<>
						<header className="gx-ib-detail-bar">
							<Tooltip content={active.archived ? "Move to inbox (e)" : "Archive (e)"} placement="bottom" compact hoverOpenDelay={400} {...tipProps("archive")}>
								<Button variant="minimal" icon={active.archived ? "unarchive" : "archive"} aria-label={active.archived ? "Move to inbox" : "Archive"} onKeyDown={closeTip} onClick={() => archiveFromToolbar(active)} />
							</Tooltip>
							<Tooltip content={active.starred ? "Unstar (s)" : "Star (s)"} placement="bottom" compact hoverOpenDelay={400} {...tipProps("star")}>
								<Button variant="minimal" icon={active.starred ? "star" : "star-empty"} aria-label={active.starred ? "Unstar" : "Star"} onKeyDown={closeTip} onClick={(event) => starFromToolbar(active, event.detail === 0)} />
							</Tooltip>
							<Tooltip content={active.read ? "Mark as unread (u)" : "Already unread"} placement="bottom" compact hoverOpenDelay={400} {...tipProps("unread")}>
								<Button variant="minimal" icon="envelope" aria-label="Mark as unread" aria-disabled={!active.read} className={!active.read ? "bp6-disabled" : undefined} onKeyDown={closeTip} onClick={() => { if (active.read) patch([active], { read: false }); }} />
							</Tooltip>
							<span className="gx-ib-spacer" />
							{active.href && <Button intent="primary" icon="share" text={active.after === null && active.object ? "Object deleted" : `Open in ${active.app}`} title={active.after === null && active.object ? "Object deleted" : `Open in ${active.app}`} disabled={active.after === null && Boolean(active.object)} onClick={() => navigate(active.href)} />}
						</header>
						<div className="gx-ib-body">
							<div className="gx-ib-detail-title">
								<h2>{active.title}</h2>
								<time className="gx-ib-muted" dateTime={active.at} title={new Date(active.at).toLocaleString()}>{day(active.at)}</time>
							</div>
							<dl>
								<dt>From:</dt>
								<dd>
									<span className="gx-ib-icon">
										<NoteIcon note={active} />
									</span>
									<span>{active.from}</span>
								</dd>
								<dt>Feed:</dt>
								<dd>{active.feed}</dd>
								{active.markings?.length ? (
									<>
										<dt>Markings:</dt>
										<dd>{active.markings.join(", ")}</dd>
									</>
								) : null}
							</dl>
							{active.formatStyle === "MARKDOWN" ? (
								<div className="gx-ib-message"><RichText text={active.detail} mentions={[]} renderMention={() => null} /></div>
							) : active.formatStyle === "PREFORMATTED" ? (
								<pre className="gx-ib-message gx-ib-pre">{active.detail}</pre>
							) : (
								<div className="gx-ib-message">{active.detail}</div>
							)}
							{active.alertType === "geofence" && active.object && (active.transition === "enter" || active.transition === "exit") && (
								<table className="gx-ib-crossing">
									<caption>Items</caption>
									<thead><tr><th scope="col">Item</th><th scope="col">Event</th></tr></thead>
									<tbody><tr><td>{active.title}</td><td>{active.transition === "enter" ? "Entered" : "Exited"}</td></tr></tbody>
								</table>
							)}
							{active.alertType && active.object && <InboxWatch key={active.key} event={active} events={notes.filter((n) => n.category === "subscriptions")} />}
						</div>
					</>
				) : (
					<NonIdealState icon="envelope" title="No message selected" />
				)}
			</section>
		</div>
	);
};
