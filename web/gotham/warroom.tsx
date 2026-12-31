import { Alert, Button, type ButtonProps, Callout, ContextMenu, Dialog, DialogBody, DialogFooter, HTMLTable, InputGroup, Menu, MenuDivider, MenuItem, NonIdealState, Popover, Spinner, Tooltip } from "@blueprintjs/core";
import type { IconName } from "@blueprintjs/core";
import { type DragEvent, type KeyboardEvent as ReactKeyboardEvent, useEffect, useRef, useState } from "react";
import { fetchMe, getObject, type Obj, type ObjectType, objectTypes, type Saved, saved, titleOf } from "./api";
import type { Mention } from "./chat";
import { droppedObjectRefs } from "./gaia-workspace";
import { ObjectSearch } from "./object-search";
import { useArtifactFile } from "./files";
import { IconFor, navigate, PersonAvatar, sendTo, UserPicker, UsersInput, useArtifactTitle, useCommands, useMe, usePeople, visualOf } from "./ui";
import { readOnly } from "./public-mode";
import { badgeInk } from "./warroom-badge";
import "./warroom.css";

const directoryPopover: Parameters<typeof UserPicker>[0]["popoverProps"] = {
	popoverClassName: "gx-wr-directory-results",
	matchTargetWidth: false,
	modifiers: { flip: { options: { fallbackPlacements: ["top-start", "bottom-start"] } }, preventOverflow: { options: { altAxis: true, tether: false, padding: 4 } } },
};
import { useMenuExit } from "./menu-exit";

type Status = "active" | "monitoring" | "resolved";
type Task = { id: string; text: string; owner: string; done: boolean };
type Entry = { id: string; at: string; author: string; text: string };
type Room = Saved & { title: string; status: Status; objects: Mention[]; tasks: Task[]; log: Entry[]; members?: string[]; revision?: number };
type Change = (r: Room) => Room;
type View = "charts" | "table" | "log" | "objects";
type Slice = { label: string; value: number };

const Tip = ({ label, className, ...button }: ButtonProps & { label: string }) => (
	<Tooltip
		content={label}
		compact
		placement="top"
		hoverOpenDelay={400}
		openOnTargetFocus={false}
		portalClassName="gx-wr-tip"
		renderTarget={({ isOpen: _open, className: _target, ...target }) => <Button {...target} {...button} className={className} aria-label={label} />}
	/>
);

const statuses: { id: Status; label: string; color: string }[] = [
	{ id: "active", label: "Active", color: "#e76a6e" },
	{ id: "monitoring", label: "Monitoring", color: "#d1a744" },
	{ id: "resolved", label: "Resolved", color: "#5bb867" },
];

const views: { id: View; label: string; icon: IconName }[] = [
	{ id: "charts", label: "Charts", icon: "pie-chart" },
	{ id: "table", label: "Tasks", icon: "th" },
	{ id: "log", label: "Log", icon: "timeline-events" },
	{ id: "objects", label: "Objects", icon: "cube" },
];

const palette = ["#5bb867", "#e76a6e", "#d1a744", "#4899ce", "#31c4ba", "#d36192"];

const uid = () => Math.random().toString(36).slice(2, 10);

const objectLink = (m: Mention) => new URL(`/workspace/dossier?object=${m.type}/${encodeURIComponent(m.pk)}`, location.origin).href;

const readDroppedObject = (line: string, origin: string) => {
	try {
		const url = new URL(line, origin);
		const ref = url.searchParams.get("object");
		if (url.origin !== origin || url.pathname !== "/workspace/dossier" || !ref) return undefined;
		const slash = ref.indexOf("/");
		return slash > 0 && slash < ref.length - 1 ? { type: ref.slice(0, slash), pk: ref.slice(slash + 1) } : undefined;
	} catch {
		return undefined;
	}
};

const moved = <T,>(items: T[], from: number, to: number) => {
	if (from === to || from < 0 || to < 0 || to >= items.length) return items;
	const next = [...items];
	next.splice(to, 0, ...next.splice(from, 1));
	return next;
};

const day = (d: Date) => d.toISOString().slice(0, 10);

const listed = (names: string[]) => {
	if (names.length <= 2) return names.join(" and ");
	return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
};

const composing = (event: KeyboardEvent) => event.isComposing || event.keyCode === 229;

const repeatedTask = (r: { log: { at: string; text: string }[] }, title: string) => {
	const last = r.log.at(-1);
	return last?.text === `Added task ${title}` && Date.now() - new Date(last.at).getTime() < 1000;
};

const asMention = (o: Obj, types: ObjectType[]): Mention => ({ type: o.__apiName, pk: String(o.__primaryKey), title: titleOf(o, types.find((t) => t.apiName === o.__apiName)) });

const asObj = (m: Mention) => ({ __apiName: m.type, __primaryKey: m.pk, __title: m.title }) as Obj;

const countBy = <T,>(items: T[], key: (t: T) => string): Slice[] => {
	const counts = new Map<string, number>();
	for (const item of items) counts.set(key(item), (counts.get(key(item)) ?? 0) + 1);
	return [...counts].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
};

const Donut = ({ title, slices, onSlice }: { title: string; slices: Slice[]; onSlice?: (index: number) => void }) => {
	const total = slices.reduce((n, s) => n + s.value, 0);
	const shown = slices.slice(0, 5);
	const r = 52;
	const c = 2 * Math.PI * r;
	const arcs = shown.reduce<{ slice: Slice; color: string; start: number }[]>((acc, slice, i) => {
		const prev = acc[i - 1];
		acc.push({ slice, color: palette[i % palette.length], start: prev ? prev.start + prev.slice.value / total : 0 });
		return acc;
	}, []);
	return (
		<div className="gx-wr-donut">
			<div className="gx-wr-label">{title}</div>
			<div className="gx-wr-donut-body">
				<svg viewBox="0 0 140 140" width="128" height="128" role="img" aria-label={title}>
					<circle cx="70" cy="70" r={r} fill="none" stroke="var(--gx-bg-hover)" strokeWidth="20" />
					{total > 0 &&
						arcs.map(({ slice, color, start }) => (
							<circle
								key={slice.label}
								cx="70"
								cy="70"
								r={r}
								fill="none"
								stroke={color}
								strokeWidth="20"
								strokeDasharray={`${(slice.value / total) * c} ${c}`}
								strokeDashoffset={-start * c}
								transform="rotate(-90 70 70)"
							>
								<title>{`${slice.label}: ${slice.value}`}</title>
							</circle>
						))}
				</svg>
				<ul>
					{total === 0 && <li className="gx-wr-faint">No data</li>}
					{arcs.map(({ slice, color }, i) =>
						onSlice ? (
							<li key={slice.label}>
								<Button variant="minimal" size="small" className="gx-plain gx-wr-slice" onClick={() => onSlice(i)}>
									<span className="gx-wr-swatch" style={{ background: color }} />
									<span className="gx-wr-ellipsis" title={slice.label}>{slice.label}</span>
								</Button>
							</li>
						) : (
							<li key={slice.label}>
								<span className="gx-wr-swatch" style={{ background: color }} />
								<span className="gx-wr-ellipsis" title={slice.label}>{slice.label}</span>
							</li>
						),
					)}
				</ul>
			</div>
			{shown.length > 0 && <div className="gx-wr-chart-data"><table aria-label={`${title} data`}><thead><tr><th scope="col">Category</th><th scope="col">Count</th></tr></thead><tbody>{shown.map((slice) => <tr key={slice.label}><th scope="row">{slice.label}</th><td>{slice.value}</td></tr>)}</tbody></table></div>}
		</div>
	);
};

const Timeline = ({ log, nameOf }: { log: Entry[]; nameOf: (key: string) => string }) => {
	const plot = useRef<SVGSVGElement>(null);
	const [width, setWidth] = useState(1000);
	useEffect(() => {
		const element = plot.current;
		if (!element) return;
		const resize = () => setWidth(Math.max(1, element.getBoundingClientRect().width));
		resize();
		const observer = new ResizeObserver(resize);
		observer.observe(element);
		return () => observer.disconnect();
	}, []);
	const days = Array.from({ length: 7 }, (_, i) => {
		const d = new Date();
		d.setDate(d.getDate() - 6 + i);
		return d;
	});
	const authors = countBy(log, (l) => l.author)
		.slice(0, 3)
		.map((a) => a.label);
	const series = authors.map((a) => days.map((d) => log.filter((l) => l.author === a && new Date(l.at).toDateString() === d.toDateString()).length));
	const max = Math.max(4, ...series.flat());
	const w = width;
	const h = 240;
	const left = Math.min(40, w * 0.2);
	const right = w - Math.min(20, w * 0.1);
	const x = (i: number) => left + (i * (right - left)) / 6;
	const y = (v: number) => h - 24 - (v / max) * (h - 44);
	const ticks = [0, Math.round(max / 2), max];
	return (
		<div className="gx-wr-card gx-wr-chart">
			<div className="gx-wr-label">Timeline</div>
			<div className="gx-wr-chart-body">
				<svg ref={plot} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label="Updates per day">
					{ticks.map((t) => (
						<g key={t}>
							<line x1={left} x2={right} y1={y(t)} y2={y(t)} stroke="var(--gx-border-soft)" />
							<text x={left - Math.min(10, left / 4)} y={y(t) + 4} textAnchor="end">
								{t}
							</text>
						</g>
					))}
					{days.map((d, i) => (w >= 480 || i % (w >= 160 ? 3 : 6) === 0) && (
						<text key={day(d)} x={x(i)} y={h - 4} textAnchor={i === 0 && w < 160 ? "start" : i === 6 ? "end" : "middle"}>
							{d.toLocaleDateString([], { day: "numeric", month: "short" })}
						</text>
					))}
					{series.map((s, k) => {
						const line = s.map((v, i) => `${x(i)},${y(v)}`).join(" ");
						return (
							<g key={authors[k]}>
								<polygon points={`${x(0)},${y(0)} ${line} ${x(6)},${y(0)}`} fill={palette[(k + 2) % palette.length]} fillOpacity="0.28" />
								<polyline points={line} fill="none" stroke={palette[(k + 2) % palette.length]} strokeWidth="2" vectorEffect="non-scaling-stroke" />
							</g>
						);
					})}
				</svg>
				<ul>
					{authors.length === 0 && <li className="gx-wr-faint">No updates</li>}
					{authors.map((a, k) => (
						<li key={a}>
							<span className="gx-wr-dot" style={{ background: palette[(k + 2) % palette.length] }} />
							<span className="gx-wr-ellipsis" title={nameOf(a)}>{nameOf(a)}</span>
						</li>
					))}
				</ul>
			</div>
			{authors.length > 0 && <div className="gx-wr-chart-data"><table aria-label="Timeline data"><thead><tr><th scope="col">Author</th><th scope="col">Date</th><th scope="col">Updates</th></tr></thead><tbody>{authors.flatMap((author, k) => days.map((date, i) => <tr key={`${author}:${day(date)}`}><th scope="row">{nameOf(author)}</th><td>{date.toLocaleDateString([], { day: "numeric", month: "short" })}</td><td>{series[k][i]}</td></tr>))}</tbody></table></div>}
		</div>
	);
};

export const WarRoom = () => {
	const [rooms, setRooms] = useState<Room[]>();
	const [listFailed, setListFailed] = useState(false);
	const [refreshing, setRefreshing] = useState(false);
	const retryLoad = useRef<() => void>(() => undefined);
	const initialRetry = useRef<HTMLButtonElement>(null);
	const focusInitialRetry = useRef(false);
	const refreshRetry = useRef<HTMLButtonElement>(null);
	const focusRefreshRetry = useRef(false);
	const openRetry = useRef<HTMLButtonElement>(null);
	const focusOpenRetry = useRef(false);
	const saveRetries = useRef(new Map<string, HTMLButtonElement>());
	const focusSaveRetry = useRef("");
	const [active, setActive] = useState(() => new URLSearchParams(location.search).get("room") ?? "");
	const [types, setTypes] = useState<ObjectType[]>([]);
	const me = useMe()?.id ?? "";
	const [view, setView] = useState<View>("charts");
	const [collapsed, setCollapsed] = useState(() => matchMedia("(max-width: 640px)").matches);
	const [statusFilter, setStatusFilter] = useState<Status | "">("");
	const [owner, setOwner] = useState<string>();
	const selectedStatus = useRef<HTMLButtonElement>(null);
	const ownerFilter = useRef<HTMLButtonElement>(null);
	const [creating, setCreating] = useState(false);
	const [creatingRoom, setCreatingRoom] = useState(false);
	const [createFailed, setCreateFailed] = useState(false);
	const createPending = useRef(false);
	const createButton = useRef<HTMLButtonElement>(null);
	const focusCreate = useRef(false);
	const [title, setTitle] = useState("");
	const [linked, setLinked] = useState<Mention[]>([]);
	const [task, setTask] = useState("");
	const [entry, setEntry] = useState("");
	const [picked, setPicked] = useState("");
	const scrollPick = useRef(false);
	const [dropping, setDropping] = useState(false);
	const [editing, setEditing] = useState("");
	const [draft, setDraft] = useState("");
	const [dragTask, setDragTask] = useState("");
	const [overTask, setOverTask] = useState("");
	const [ownerOpen, setOwnerOpen] = useState("");
	const [membersOpen, setMembersOpen] = useState(false);
	const [renaming, setRenaming] = useState<Room>();
	const [roomName, setRoomName] = useState("");
	const [confirming, setConfirming] = useState<Room>();
	const [deleting, setDeleting] = useState(false);
	const deletePending = useRef(false);
	const renamePending = useRef(false);
	const taskDraft = useRef("");
	const entryDraft = useRef("");
	const [deleteError, setDeleteError] = useState("");
	const skipBlur = useRef(false);
	const addInput = useRef<HTMLInputElement>(null);
	const keys = useRef<(event: KeyboardEvent) => void>(() => undefined);
	const pending = useRef(new Map<string, { next: Room; changes: Change[]; timer?: ReturnType<typeof setTimeout>; saving: boolean }>());
	const deletedRooms = useRef(new Set<string>());
	const [failedRooms, setFailedRooms] = useState<string[]>([]);
	const [retryingRooms, setRetryingRooms] = useState<string[]>([]);
	const [missingRoom, setMissingRoom] = useState("");
	const [openingRoom, setOpeningRoom] = useState(false);
	const [copyNotice, setCopyNotice] = useState("");
	const copyVersion = useRef(0);
	const [undone, setUndone] = useState<{ roomId: string; message: string; removed: { task: Task; index: number }[] } | undefined>();
	const undoTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const noticeReturn = useRef<HTMLElement | null>(null);
	const menuExit = useMenuExit();
	const lastOutside = useRef<HTMLElement | null>(null);
	const editVersion = useRef(0);
	const roomsRef = useRef(rooms);
	roomsRef.current = rooms;
	const room = rooms?.find((r) => r.id === active);
	useArtifactTitle(room?.title ?? "War Room");
	const members = room?.members ?? [String(room?.owner ?? room?.createdBy ?? "")].filter(Boolean);
	const find = usePeople([...(room?.tasks ?? []).map((t) => t.owner), ...(room?.log ?? []).map((l) => l.author), ...members]);
	const nameOf = (key: string) => (key ? (find(key)?.displayName ?? key) : "Unassigned");
	const named = (slices: Slice[]) => slices.map((s) => ({ ...s, label: nameOf(s.label) }));

	useEffect(() => {
		objectTypes().then(setTypes).catch(() => undefined);
	}, []);

	useEffect(() => {
		let live = true;
		let loading = false;
		let loaded = false;
		const load = async () => {
			if (loading || pending.current.size) return;
			loading = true;
			if (loaded) setRefreshing(true);
			const version = editVersion.current;
			try {
				const list = (await saved.list("rooms")) as Room[];
				if (!live || version !== editVersion.current) return;
				loaded = true;
				focusRefreshRetry.current = false;
				setListFailed(false);
				setRooms(list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
			} catch {
				if (live && version === editVersion.current) setListFailed(true);
			} finally {
				loading = false;
				if (live) setRefreshing(false);
			}
		};
		retryLoad.current = () => {
			if (!loaded) {
				focusInitialRetry.current = document.activeElement === initialRetry.current;
				setListFailed(false);
			} else {
				focusRefreshRetry.current = document.activeElement === refreshRetry.current;
			}
			load();
		};
		load();
		const poll = setInterval(() => loaded && pending.current.size === 0 && load(), 8000);
		return () => {
			live = false;
			clearInterval(poll);
		};
	}, []);

	useEffect(() => {
		if (!listFailed || rooms || !focusInitialRetry.current) return;
		focusInitialRetry.current = false;
		if (document.activeElement === document.body) initialRetry.current?.focus();
	}, [listFailed, rooms]);

	useEffect(() => {
		if (refreshing || !listFailed || !focusRefreshRetry.current) return;
		focusRefreshRetry.current = false;
		if (document.activeElement === document.body) refreshRetry.current?.focus();
	}, [refreshing, listFailed]);

	useEffect(() => {
		if (openingRoom || !missingRoom || missingRoom !== active || !focusOpenRetry.current) return;
		focusOpenRetry.current = false;
		if (document.activeElement === document.body) openRetry.current?.focus();
	}, [openingRoom, missingRoom, active]);

	useEffect(() => {
		const id = focusSaveRetry.current;
		if (!id || retryingRooms.includes(id)) return;
		focusSaveRetry.current = "";
		if (failedRooms.includes(id) && document.activeElement === document.body) saveRetries.current.get(id)?.focus();
	}, [retryingRooms, failedRooms]);

	useEffect(() => {
		const track = (event: FocusEvent) => {
			const target = event.target;
			if (target instanceof HTMLElement && !target.closest(".bp6-portal") && target !== document.body) lastOutside.current = target;
		};
		document.addEventListener("focusin", track, true);
		return () => document.removeEventListener("focusin", track, true);
	}, []);

	const openRowMenu = (event: ReactKeyboardEvent<HTMLElement>) => {
		if (event.key !== "ContextMenu" && !(event.key === "F10" && event.shiftKey)) return;
		if (event.target !== event.currentTarget) return;
		event.preventDefault();
		const box = event.currentTarget.getBoundingClientRect();
		event.currentTarget.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: box.left + 24, clientY: box.bottom }));
	};

	const returnDialogFocus = () => {
		const target = lastOutside.current;
		const active = document.activeElement;
		if (!target?.isConnected) return;
		if (!active || active === document.body || active.closest(".bp6-portal")) target.focus();
	};

	useEffect(() => {
		if (!ownerOpen && !membersOpen) return;
		const close = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			if (composing(event)) {
				if (event.target instanceof HTMLElement && event.target.closest(".gx-wr-members")) event.stopImmediatePropagation();
				return;
			}
			if (document.querySelector(".bp6-overlay-open .gx-wr-directory-results")) return;
			setOwnerOpen("");
			setMembersOpen(false);
		};
		document.addEventListener("keydown", close, true);
		return () => document.removeEventListener("keydown", close, true);
	}, [ownerOpen, membersOpen]);

	useEffect(() => {
		if (!creating && !renaming) return;
		const preserveComposition = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || !composing(event)) return;
			if (!(event.target instanceof HTMLElement) || !event.target.closest(".gx-wr-dialog")) return;
			event.stopImmediatePropagation();
		};
		document.addEventListener("keydown", preserveComposition, true);
		return () => document.removeEventListener("keydown", preserveComposition, true);
	}, [creating, renaming]);

	useEffect(() => {
		const onKey = (event: KeyboardEvent) => keys.current(event);
		addEventListener("keydown", onKey);
		return () => removeEventListener("keydown", onKey);
	}, []);

	useEffect(() => {
		const sync = () => {
			if (!createPending.current) {
				setCreating(false);
				setCreateFailed(false);
				setTitle("");
				setLinked([]);
			}
			setRenaming(undefined);
			if (!deletePending.current) {
				setDeleteError("");
				setConfirming(undefined);
			}
			setOwnerOpen("");
			setMembersOpen(false);
			setEditing("");
			const next = new URLSearchParams(location.search).get("room") ?? "";
			setMissingRoom("");
			setActive(next);
		};
		addEventListener("popstate", sync);
		return () => removeEventListener("popstate", sync);
	}, []);

	useEffect(() => {
		if (!active && rooms?.length) setActive(rooms[0].id);
	}, [rooms, active]);

	useEffect(() => {
		if (!scrollPick.current) return;
		scrollPick.current = false;
		if (picked) document.querySelector(".gx-wr-table tr.gx-wr-picked")?.scrollIntoView({ block: "nearest" });
	}, [picked]);

	useEffect(() => {
		setOwner(undefined);
		taskDraft.current = "";
		setTask("");
		entryDraft.current = "";
		setEntry("");
		setPicked("");
		setEditing("");
		setDragTask("");
		setOverTask("");
		copyVersion.current++;
		setCopyNotice("");
		clearTimeout(undoTimer.current);
		setUndone(undefined);
		if (active) history.replaceState(null, "", `/workspace/operation?room=${active}`);
	}, [active]);

	const patchRoom = (id: string, change: (r: Room) => Room) => {
		const current = pending.current.get(id)?.next ?? roomsRef.current?.find((item) => item.id === id);
		if (readOnly || !current || deletedRooms.current.has(id)) return;
		const next = change(current);
		if (next === current) return;
		editVersion.current++;
		setRooms((list) => list?.map((r) => (r.id === next.id ? next : r)));
		const entry = pending.current.get(next.id) ?? { next, changes: [], saving: false };
		entry.next = next;
		entry.changes.push(change);
		clearTimeout(entry.timer);
		pending.current.set(next.id, entry);
		entry.timer = setTimeout(() => {
			entry.timer = undefined;
			save(next.id);
		}, 300);
	};

	const patch = (change: (r: Room) => Room) => {
		if (room) patchRoom(room.id, change);
	};

	const save = async (id: string, replayed = false) => {
		const entry = pending.current.get(id);
		if (!entry || entry.saving) return;
		entry.saving = true;
		const next = entry.next;
		const sent = entry.changes.length;
		const { id: _id, createdAt: _createdAt, updatedAt: _updatedAt, ...body } = next;
		try {
			const stored = (await saved.update("rooms", id, body)) as Room;
			if (pending.current.get(id) !== entry) return;
			setFailedRooms((ids) => ids.filter((value) => value !== id));
			entry.changes = entry.changes.slice(sent);
			if (entry.next === next) {
				pending.current.delete(id);
				setRooms((list) => list?.map((r) => (r.id === id ? { ...next, revision: stored.revision, updatedAt: stored.updatedAt } : r)));
			} else {
				entry.next = { ...entry.next, revision: stored.revision };
				setRooms((list) => list?.map((r) => (r.id === id ? entry.next : r)));
				entry.saving = false;
				clearTimeout(entry.timer);
				entry.timer = undefined;
				save(id);
			}
		} catch (failure) {
			if (pending.current.get(id) !== entry) return;
			entry.saving = false;
			if (!replayed && failure instanceof Error && failure.message.startsWith("409 ")) {
				const fresh = (await saved.get("rooms", id).catch(() => undefined)) as Room | undefined;
				if (pending.current.get(id) !== entry || entry.saving) return;
				if (fresh && !deletedRooms.current.has(id)) {
					const merged = entry.changes.reduce((room, change) => change(room), fresh);
					entry.next = merged;
					setRooms((list) => list?.map((r) => (r.id === id ? merged : r)));
					setRetryingRooms((ids) => ids.filter((value) => value !== id));
					return save(id, true);
				}
			}
			setFailedRooms((ids) => (ids.includes(id) ? ids : [...ids, id]));
		} finally {
			setRetryingRooms((ids) => ids.filter((value) => value !== id));
		}
	};

	const retrySave = (id: string) => {
		if (!pending.current.has(id) || pending.current.get(id)?.saving) return;
		focusSaveRetry.current = document.activeElement === saveRetries.current.get(id) ? id : "";
		setRetryingRooms((ids) => (ids.includes(id) ? ids : [...ids, id]));
		save(id);
	};

	const copyText = async (text: string, copied: string, failed: string) => {
		const version = ++copyVersion.current;
		noticeReturn.current = lastOutside.current;
		try {
			if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
			await navigator.clipboard.writeText(text);
			if (copyVersion.current === version) setCopyNotice(copied);
		} catch {
			if (copyVersion.current === version) setCopyNotice(failed);
		}
	};

	const copyRoomLink = (target?: Room) => {
		const targetId = target?.id ?? active;
		const label = target && targetId !== active ? `"${target.title}"` : "Room";
		copyText(`${location.origin}/workspace/operation?room=${targetId}`, `${label} link copied.`, `Could not copy ${label === "Room" ? "room" : label} link.`);
	};

	const log = (r: Room, text: string): Room => ({ ...r, log: [...r.log, { id: uid(), at: new Date().toISOString(), author: me, text }] });

	const create = async () => {
		const name = title.trim();
		if (!name || createPending.current) return;
		focusCreate.current = document.activeElement === createButton.current;
		createPending.current = true;
		setCreatingRoom(true);
		setCreateFailed(false);
		const body = { title: name, status: "active", objects: linked, tasks: [], members: [me], log: [{ id: uid(), at: new Date().toISOString(), author: me, text: "Room opened" }] };
		try {
			const created = (await saved.create("rooms", body)) as Room;
			editVersion.current++;
			setRooms((list) => [created, ...(list ?? [])]);
			setActive(created.id);
			setCreating(false);
			setTitle("");
			setLinked([]);
		} catch {
			setCreateFailed(true);
		} finally {
			createPending.current = false;
			setCreatingRoom(false);
		}
	};
	useEffect(() => {
		if (creatingRoom || !createFailed || !focusCreate.current) return;
		focusCreate.current = false;
		const focused = document.activeElement;
		if (focused === document.body || focused?.classList.contains("bp6-dialog")) createButton.current?.focus();
	}, [creatingRoom, createFailed]);

	const closeCreate = () => {
		if (createPending.current) return;
		setCreating(false);
		setCreateFailed(false);
		setTitle("");
		setLinked([]);
	};
	useCommands({ new: () => setCreating(true) });
	const { reload: reloadRoom } = useArtifactFile(
		"rooms",
		room?.id,
		(item) => {
			focusOpenRetry.current = false;
			setOpeningRoom(false);
			setMissingRoom("");
			setRooms((list) => (list?.some((r) => r.id === item.id) ? list : [item as Room, ...(list ?? [])]));
			setActive(item.id);
		},
		(name) => patch((r) => ({ ...r, title: name })),
		() => {
			setOpeningRoom(false);
			setMissingRoom(new URLSearchParams(location.search).get("room") ?? "");
		},
	);

	const removeRoom = async (r: Room) => {
		if (deletePending.current) return;
		deletePending.current = true;
		setDeleting(true);
		setDeleteError("");
		try {
			await saved.remove("rooms", r.id);
		} catch {
			setDeleteError("Could not delete the room. Try again.");
			return;
		} finally {
			deletePending.current = false;
			setDeleting(false);
		}
		editVersion.current++;
		deletedRooms.current.add(r.id);
		clearTimeout(pending.current.get(r.id)?.timer);
		pending.current.delete(r.id);
		setFailedRooms((ids) => ids.filter((id) => id !== r.id));
		setRetryingRooms((ids) => ids.filter((id) => id !== r.id));
		setConfirming(undefined);
		setRooms((list) => list?.filter((x) => x.id !== r.id));
		setActive((id) => (id === r.id ? "" : id));
	};

	const askDelete = (r: Room) => {
		setDeleteError("");
		setConfirming(r);
	};

	const startRename = (r: Room) => {
		renamePending.current = false;
		setRoomName(r.title);
		setRenaming(r);
	};

	const submitRename = () => {
		const name = roomName.trim();
		if (!name || !renaming || renamePending.current) return;
		renamePending.current = true;
		if (name !== renaming.title) patchRoom(renaming.id, (r) => log({ ...r, title: name }, `Renamed room to ${name}`));
		setRenaming(undefined);
	};

	if (!rooms && listFailed)
		return (
			<Callout intent="danger" role="alert" className="gx-pad gx-wr-load-error" title="War Room failed to load">
				<p>Could not load rooms.</p>
				<Button ref={initialRetry} icon="refresh" text="Retry" onClick={() => retryLoad.current()} />
			</Callout>
		);
	if (!rooms)
		return (
			<output className="gx-pad" aria-label="Loading rooms">
				<Spinner size={24} />
			</output>
		);

	const statusOf = (s: Status) => statuses.find((x) => x.id === s) ?? statuses[0];
	const shownRooms = rooms.filter((r) => !statusFilter || r.status === statusFilter);
	const maxTasks = Math.max(1, ...rooms.map((r) => r.tasks.length));
	const roomsByStatus = statuses.map((s) => ({ ...s, value: rooms.filter((r) => r.status === s.id).length }));
	const owners = room ? countBy(room.tasks, (t) => t.owner) : [];
	const tasks = room?.tasks.filter((t) => owner === undefined || t.owner === owner) ?? [];

	const roomMenu = (r: Room) => (
		<Menu className="gx-wr-action-menu">
			<MenuItem icon="share" text="Open" disabled={r.id === active} onClick={() => setActive(r.id)} />
			<MenuItem icon="edit" text="Rename room" onClick={() => startRename(r)} />
			<MenuItem icon="link" text="Copy link" onClick={() => copyRoomLink(r)} />
			<MenuDivider />
			<MenuItem icon="trash" intent="danger" text="Delete room" onClick={() => askDelete(r)} />
		</Menu>
	);

	const saveTasks = (next: Task[], text: string) => patch((r) => log({ ...r, tasks: next }, text));

	const toggleTask = (t: Task) => {
		const wanted = !t.done;
		patch((r) => {
			const now = r.tasks.find((x) => x.id === t.id);
			if (!now || now.done === wanted) return r;
			return log({ ...r, tasks: r.tasks.map((x) => (x.id === t.id ? { ...x, done: wanted } : x)) }, `${wanted ? "Completed" : "Reopened"} ${t.text}`);
		});
	};

	const offerUndo = (roomId: string, message: string, removed: { task: Task; index: number }[]) => {
		if (!removed.length) return;
		clearTimeout(undoTimer.current);
		setUndone({ roomId, message, removed });
		undoTimer.current = setTimeout(() => setUndone(undefined), 8000);
	};

	const restoreTasks = () => {
		if (!undone) return;
		clearTimeout(undoTimer.current);
		setUndone(undefined);
		patchRoom(undone.roomId, (r) => {
			const back = undone.removed.filter(({ task }) => !r.tasks.some((x) => x.id === task.id));
			if (!back.length) return r;
			const next = [...r.tasks];
			for (const { task, index } of [...back].sort((a, b) => a.index - b.index)) next.splice(Math.min(index, next.length), 0, task);
			return log({ ...r, tasks: next }, back.length === 1 ? `Restored task ${back[0].task.text}` : `Restored ${back.length} tasks`);
		});
	};

	const deleteTask = (t: Task) => {
		const index = tasks.findIndex((x) => x.id === t.id);
		const roomId = room?.id;
		let removed: { task: Task; index: number }[] = [];
		patch((r) => {
			const at = r.tasks.findIndex((x) => x.id === t.id);
			if (at < 0) return r;
			removed = [{ task: r.tasks[at], index: at }];
			return log({ ...r, tasks: r.tasks.filter((x) => x.id !== t.id) }, `Deleted task ${t.text}`);
		});
		if (roomId) offerUndo(roomId, `Deleted ${t.text}.`, removed);
		setPicked(tasks[index + 1]?.id ?? tasks[index - 1]?.id ?? "");
	};

	const clearDone = () => {
		const roomId = room?.id;
		let removed: { task: Task; index: number }[] = [];
		patch((r) => {
			const done = r.tasks.flatMap((task, index) => (task.done ? [{ task, index }] : []));
			if (!done.length) return r;
			removed = done;
			return log({ ...r, tasks: r.tasks.filter((x) => !x.done) }, `Cleared ${done.length} completed ${done.length === 1 ? "task" : "tasks"}`);
		});
		if (roomId) offerUndo(roomId, `Cleared ${removed.length} completed ${removed.length === 1 ? "task" : "tasks"}.`, removed);
	};

	const startEdit = (t: Task) => {
		if (readOnly) return;
		skipBlur.current = false;
		setPicked(t.id);
		setDraft(t.text);
		setEditing(t.id);
	};

	const commitEdit = (t: Task) => {
		if (skipBlur.current) {
			skipBlur.current = false;
			return;
		}
		const text = draft.trim();
		setEditing("");
		if (!text || text === t.text) return;
		patch((r) => {
			const current = r.tasks.find((task) => task.id === t.id);
			if (!current || current.text === text) return r;
			return log({ ...r, tasks: r.tasks.map((task) => (task.id === t.id ? { ...task, text } : task)) }, `Renamed task ${current.text} to ${text}`);
		});
	};

	const shiftTask = (t: Task, step: number) => {
		const all = room?.tasks ?? [];
		const adjacent = tasks[tasks.findIndex((x) => x.id === t.id) + step];
		if (!adjacent) return;
		const from = all.findIndex((x) => x.id === t.id);
		const to = all.findIndex((x) => x.id === adjacent.id);
		const next = moved(all, from, to);
		if (next !== all) saveTasks(next, `Moved task ${t.text}`);
	};

	const dropTask = (target: Task) => {
		const all = room?.tasks ?? [];
		const from = all.findIndex((x) => x.id === dragTask);
		const to = all.findIndex((x) => x.id === target.id);
		setDragTask("");
		const next = moved(all, from, to);
		const t = all[from];
		if (t && next !== all) saveTasks(next, `Moved task ${t.text}`);
	};

	const taskMenu = (t: Task) => (
		<Menu className="gx-wr-action-menu">
			<MenuItem icon={t.done ? "circle" : "tick-circle"} text={t.done ? "Reopen" : "Complete"} onClick={() => toggleTask(t)} />
			<MenuItem icon="edit" text="Rename" onClick={() => startEdit(t)} />
			<MenuItem icon="person" text="Assign to me" disabled={!!me && t.owner === me} onClick={async () => {
				const roomId = room?.id;
				if (!roomId) return;
				noticeReturn.current = lastOutside.current;
				const version = copyVersion.current;
				try {
					const person = await fetchMe();
					patchRoom(roomId, (r) => {
						const task = r.tasks.find((x) => x.id === t.id);
						if (!task || task.owner === person.id) return r;
						return log({ ...r, tasks: r.tasks.map((x) => (x.id === t.id ? { ...x, owner: person.id } : x)) }, `${task.text} assigned to ${person.displayName}`);
					});
				} catch {
					if (copyVersion.current === version) setCopyNotice("Could not assign the task. Try again.");
				}
			}} />
			<MenuItem icon="cross" text="Unassign" disabled={!t.owner} onClick={() => patch((r) => {
				const task = r.tasks.find((x) => x.id === t.id);
				if (!task || !task.owner) return r;
				return log({ ...r, tasks: r.tasks.map((x) => (x.id === t.id ? { ...x, owner: "" } : x)) }, `${task.text} unassigned`);
			})} />
			<MenuItem icon="filter" text="Show only this owner" onClick={() => setOwner(t.owner)} />
			<MenuDivider />
			<MenuItem icon="arrow-up" text="Move up" disabled={tasks[0]?.id === t.id} onClick={() => shiftTask(t, -1)} />
			<MenuItem icon="arrow-down" text="Move down" disabled={tasks[tasks.length - 1]?.id === t.id} onClick={() => shiftTask(t, 1)} />
			<MenuDivider />
			<MenuItem icon="trash" intent="danger" text="Delete task" onClick={() => deleteTask(t)} />
		</Menu>
	);

	keys.current = (event) => {
		const target = event.target as HTMLElement | null;
		if (!room || editing || event.defaultPrevented || event.metaKey || event.ctrlKey) return;
		if (document.querySelector(".bp6-overlay-open")) return;
		if (target?.closest("input, textarea, select, button, a, [role='button'], [contenteditable='true'], .bp6-overlay")) return;
		const tab = views[Number(event.key) - 1];
		if (tab && !event.altKey) {
			event.preventDefault();
			return setView(tab.id);
		}
		if (view !== "table") return;
		const index = tasks.findIndex((t) => t.id === picked);
		const current = tasks[index];
		const key = event.key;
		if (readOnly && (key === "x" || key === " " || key === "Delete" || key === "Backspace" || key === "F2" || key === "Enter" || (event.altKey && (key === "ArrowUp" || key === "ArrowDown")))) return;
		if (event.altKey && (key === "ArrowUp" || key === "ArrowDown") && current) {
			event.preventDefault();
			return shiftTask(current, key === "ArrowUp" ? -1 : 1);
		}
		if (event.altKey) return;
		if (key === "ArrowDown" || key === "j" || key === "ArrowUp" || key === "k") {
			event.preventDefault();
			const step = key === "ArrowDown" || key === "j" ? 1 : -1;
			const next = tasks[index < 0 ? (step > 0 ? 0 : tasks.length - 1) : Math.min(tasks.length - 1, Math.max(0, index + step))];
			if (next) {
				scrollPick.current = true;
				setPicked(next.id);
			}
			return;
		}
		if (key === "Home" || key === "End") {
			const edge = tasks[key === "Home" ? 0 : tasks.length - 1];
			if (!edge) return;
			event.preventDefault();
			scrollPick.current = true;
			return setPicked(edge.id);
		}
		if (key === "n") {
			if (readOnly) return;
			event.preventDefault();
			return addInput.current?.focus();
		}
		if (key === "Escape") return setPicked("");
		if (!current) return;
		if (key === "ContextMenu" || (key === "F10" && event.shiftKey)) {
			if (readOnly) return;
			const row = document.querySelector(".gx-wr-table tr.gx-wr-picked");
			if (!row) return;
			event.preventDefault();
			const box = row.getBoundingClientRect();
			return row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: box.left + 24, clientY: box.bottom }));
		}
		const onControl = Boolean(target?.closest("button, a"));
		if (key === "x" || (key === " " && !onControl)) {
			event.preventDefault();
			return toggleTask(current);
		}
		if (key === "Delete" || key === "Backspace") {
			event.preventDefault();
			return deleteTask(current);
		}
		if (key === "F2" || (key === "Enter" && !onControl)) {
			event.preventDefault();
			startEdit(current);
		}
	};

	const dropObject = async (event: DragEvent<HTMLElement>) => {
		if (readOnly) return;
		event.preventDefault();
		const dropped = droppedObjectRefs(event.dataTransfer.getData("text/uri-list"), location.origin, readDroppedObject);
		if (!dropped.length || !room) return;
		const target = room.id;
		const version = ++copyVersion.current;
		const found = await Promise.all(dropped.map((ref) => getObject(ref.type, ref.pk).catch(() => undefined)));
		if (deletedRooms.current.has(target)) return;
		const objects = found.filter((object): object is Obj => !!object);
		if (!objects.length) {
			if (copyVersion.current === version) setCopyNotice(dropped.length === 1 ? "Could not link the dropped object. It may have been deleted or you may not have access." : "Could not link the dropped objects. They may have been deleted or you may not have access.");
			return;
		}
		if (objects.length < dropped.length && copyVersion.current === version) setCopyNotice(`Could not link ${dropped.length - objects.length} of ${dropped.length} dropped objects.`);
		const mentions = objects.map((object) => asMention(object, types));
		patchRoom(target, (r) => {
			const fresh = mentions.filter((m) => !r.objects.some((x) => x.type === m.type && x.pk === m.pk));
			if (!fresh.length) return r;
			const text = fresh.length === 1 ? `Linked ${fresh[0].title}` : `Linked ${listed(fresh.map((m) => m.title))}`;
			return log({ ...r, objects: [...r.objects, ...fresh] }, text);
		});
	};

	const unlink = (m: Mention) => patch((r) => (r.objects.some((x) => x.type === m.type && x.pk === m.pk) ? log({ ...r, objects: r.objects.filter((x) => x.type !== m.type || x.pk !== m.pk) }, `Unlinked ${m.title}`) : r));

	const objectMenu = (m: Mention) => (
		<Menu className="gx-wr-action-menu">
			<MenuItem icon="globe-network" text="Open in Gaia" onClick={() => sendTo("gaia", [asObj(m)])} />
			<MenuItem icon="graph" text="Open in Graph" onClick={() => sendTo("graph", [asObj(m)])} />
			<MenuItem icon="document" text="Open in Dossier" onClick={() => navigate(objectLink(m))} />
			<MenuDivider />
			<MenuItem icon="link" text="Copy link" onClick={() => copyText(objectLink(m), "Object link copied.", "Could not copy the object link.")} />
			<MenuItem icon="add-to-artifact" text="Add as a task" onClick={() => patch((r) => (repeatedTask(r, m.title) ? r : log({ ...r, tasks: [...r.tasks, { id: uid(), text: m.title, owner: owner ?? me, done: false }] }, `Added task ${m.title}`)))} />
			<MenuDivider />
			<MenuItem icon="cross" text="Unlink" onClick={() => unlink(m)} />
		</Menu>
	);

	const objectRow = (m: Mention, remove?: () => void) => {
		const t = types.find((x) => x.apiName === m.type);
		const v = visualOf(t?.apiName, t);
		const body = (
			<>
				<span className="gx-wr-square" style={{ background: v.color, color: badgeInk(v.color) }}>
					<IconFor name={v.icon} size={14} />
				</span>
				<span className="gx-wr-object-text">
					<span className="gx-wr-ellipsis" title={m.title}>{m.title}</span>
					<span className="gx-wr-faint" title={t?.displayName ?? m.type}>{t?.displayName ?? m.type}</span>
				</span>
				{readOnly ? null : remove ? (
					<Tip variant="minimal" size="small" icon="cross" label={`Remove ${m.title}`} onClick={remove} />
				) : (
					<Popover minimal {...menuExit(`object:${m.type}:${m.pk}`)} placement="bottom-end" modifiers={{ flip: { options: { fallbackPlacements: ["top-end", "bottom-end"] } }, preventOverflow: { options: { altAxis: true, tether: false, padding: 4 } } }} content={objectMenu(m)}>
						<Tip variant="minimal" size="small" icon="share" label={`Open ${m.title}`} />
					</Popover>
				)}
			</>
		);
		const key = `${m.type}:${m.pk}`;
		if (remove) return (
			<li key={key} className="gx-wr-object">
				{body}
			</li>
		);
		return (
			<ContextMenu
				key={key}
				popoverProps={{ ...menuExit(`objectRow:${key}`), modifiers: { preventOverflow: { options: { altAxis: true, padding: 4 } } } }}
				content={objectMenu(m)}
				disabled={readOnly}
				tagName="li"
				tabIndex={readOnly ? -1 : 0}
				onKeyDown={openRowMenu}
				onContextMenu={(e) => e.currentTarget.focus()}
				className="gx-wr-object"
				draggable={!readOnly}
				onDragStart={(e) => {
					e.dataTransfer.effectAllowed = "copy";
					e.dataTransfer.setData("text/uri-list", objectLink(m));
					e.dataTransfer.setData("text/plain", m.title);
				}}
				onDoubleClick={() => !readOnly && navigate(objectLink(m))}
			>
				{body}
			</ContextMenu>
		);
	};

	const facet = (label: string, value: number, max: number, selected: boolean, onClick: () => void, key = label, ref?: typeof selectedStatus) => (
		<Button ref={ref} variant="minimal" key={key} className={`gx-plain gx-wr-facet${selected ? " gx-active" : ""}`} aria-pressed={selected} onClick={onClick}>
			<span className="gx-wr-ellipsis" title={label}>{label}</span>
			<span className="gx-wr-facet-n">{value}</span>
			<span className="gx-wr-bar">
				<span style={{ width: `${(value / Math.max(max, 1)) * 100}%` }} />
			</span>
		</Button>
	);

	const addTask = (
		<form
			className="gx-wr-add"
			onSubmit={(e) => {
				e.preventDefault();
				const text = taskDraft.current.trim();
				if (!text) return;
				taskDraft.current = "";
				setTask("");
				patch((r) => log({ ...r, tasks: [...r.tasks, { id: uid(), text, owner: owner ?? me, done: false }] }, `Added task ${text}`));
			}}
		>
			<InputGroup size="small" fill inputRef={addInput} placeholder={owner === undefined ? "Add a task" : owner ? `Add a task for ${nameOf(owner)}` : "Add an unassigned task"} aria-label="Add a task" value={task} onValueChange={(value) => { taskDraft.current = value; setTask(value); }} />
			<Button size="small" type="submit" icon="plus" text="Add" disabled={!task.trim()} />
		</form>
	);

	const today = room ? room.log.filter((l) => new Date(l.at).toDateString() === new Date().toDateString()).length : 0;
	const yesterday = room
		? room.log.filter((l) => {
				const d = new Date();
				d.setDate(d.getDate() - 1);
				return new Date(l.at).toDateString() === d.toDateString();
			}).length
		: 0;
	const kpis = room
		? [
				{ label: "Tasks", value: room.tasks.length },
				{ label: "Open", value: room.tasks.filter((t) => !t.done).length },
				{ label: "Done", value: room.tasks.filter((t) => t.done).length },
				{ label: "Linked objects", value: room.objects.length },
				{ label: "Updates", value: room.log.length },
				{ label: "Updates today", value: today, delta: today - yesterday },
				{ label: "Contributors", value: new Set(room.log.map((l) => l.author)).size },
				{ label: "Owners", value: owners.length },
			]
		: [];

	const refreshButton = <Button ref={refreshRetry} size="small" text="Retry" aria-label="Retry" loading={refreshing} disabled={refreshing || pending.current.size > 0} onClick={() => retryLoad.current()} />;
	const refreshError = (listFailed && (room ? (
		<Callout compact intent="warning" role="alert" className="gx-wr-notice">
			<span>Could not refresh rooms.</span>
			{refreshButton}
		</Callout>
	) : (
		<div role="alert" className="gx-wr-head-notice">
			<span>Could not refresh rooms. </span>
			{refreshButton}
		</div>
	)));

	return (
		<div className={`gx-wr${collapsed ? " gx-wr-collapsed" : ""}`}>
			<header className="gx-wr-head" onFocusCapture={(event) => event.target.scrollIntoView({ block: "nearest", inline: "nearest" })}>
				{readOnly ? <span className="gx-plain gx-wr-title" title={room?.title}>{room?.title ?? "War Room"}</span> : <Popover
					minimal
					{...menuExit("rooms")}
					placement="bottom-start"
					content={
						<Menu className="gx-wr-room-menu">
							{rooms.map((r) => (
								<MenuItem key={r.id} text={r.title} active={r.id === active} role="menuitemradio" aria-checked={r.id === active} labelElement={<span className="gx-wr-dot" style={{ background: statusOf(r.status).color }} />} onClick={() => setActive(r.id)} />
							))}
							<MenuDivider />
							<MenuItem icon="plus" text="New room" onClick={() => setCreating(true)} />
						</Menu>
					}
				>
					<Button variant="minimal" className="gx-plain gx-wr-title" title={room?.title}>
						{room?.title ?? "War Room"}
					</Button>
				</Popover>}
				{room && (
					<nav className="gx-wr-tabs">
						{views.map((v) => (
							<Button key={v.id} variant="minimal" size="small" icon={v.icon} text={v.label} active={view === v.id} aria-pressed={view === v.id} onClick={(event) => {
								setView(v.id);
								if (event.detail > 0) event.currentTarget.blur();
							}} />
						))}
					</nav>
				)}
				<span className="gx-wr-spacer" />
				{!room && refreshError}
				{room && (
					<>
						{readOnly ? <span className="gx-wr-filter"><span className="gx-wr-faint gx-wr-key">Status:</span>{statusOf(room.status).label}</span> : <Popover
							minimal
							{...menuExit("status")}
							placement="bottom-end"
							modifiers={{ flip: { options: { fallbackPlacements: ["top-end", "bottom-end"] } }, preventOverflow: { options: { altAxis: true, tether: false, padding: 4 } } }}
							content={
								<Menu className="gx-wr-action-menu">
									{statuses.map((s) => (
										<MenuItem
											key={s.id}
											text={s.label}
											active={room.status === s.id}
											role="menuitemradio"
											aria-checked={room.status === s.id}
											labelElement={<span className="gx-wr-dot" style={{ background: s.color }} />}
											onClick={() => patch((r) => (r.status === s.id ? r : log({ ...r, status: s.id }, `Status set to ${s.label}`)))}
										/>
									))}
								</Menu>
							}
						>
							<Button variant="minimal" size="small" endIcon="caret-down" className="gx-wr-filter">
								<span className="gx-wr-faint gx-wr-key">Status:</span>{statusOf(room.status).label}
							</Button>
						</Popover>}
						<Popover
							minimal
							{...menuExit("owner")}
							placement="bottom-end"
							content={
								<Menu className="gx-wr-owner-menu">
									<MenuItem text="All" active={owner === undefined} role="menuitemradio" aria-checked={owner === undefined} onClick={() => setOwner(undefined)} />
									{owners.map((o) => (
										<MenuItem key={o.label} text={nameOf(o.label)} label={String(o.value)} active={owner === o.label} role="menuitemradio" aria-checked={owner === o.label} onClick={() => setOwner(o.label)} />
									))}
								</Menu>
							}
						>
							<Button ref={ownerFilter} variant="minimal" size="small" endIcon="caret-down" className="gx-wr-filter">
								<span className="gx-wr-faint gx-wr-key">Owner:</span><span className="gx-wr-owner-label" title={owner !== undefined ? nameOf(owner) : "All"}>{owner !== undefined ? nameOf(owner) : "All"}</span>
							</Button>
						</Popover>
						<Popover
							{...menuExit("members")}
							isOpen={membersOpen}
							onInteraction={setMembersOpen}
							placement="bottom-end"
							disabled={readOnly}
							content={
								<div className="gx-wr-members">
									<div className="gx-wr-label">Room members</div>
									<UsersInput value={members.map((m) => find(m)?.id ?? m)} popoverProps={directoryPopover} onChange={(next) => patch((r) => {
										const was = r.members ?? [String(r.owner ?? r.createdBy ?? "")].filter(Boolean);
										const added = next.filter((id) => !was.includes(id));
										const removed = was.filter((id) => !next.includes(id));
										const text = added.length ? `Added ${listed(added.map(nameOf))} to the room` : removed.length ? `Removed ${listed(removed.map(nameOf))} from the room` : "";
										return text ? log({ ...r, members: next }, text) : { ...r, members: next };
									})} />
								</div>
							}
						>
							<Button variant="minimal" size="small" className="gx-wr-filter" aria-label="Room members" disabled={readOnly}>
								<span className="gx-wr-avatars">
									{members.slice(0, 4).map((m) => (
										<PersonAvatar key={m} person={find(m)} fallback={m} size={18} />
									))}
								</span>
								{members.length} member{members.length === 1 ? "" : "s"}
							</Button>
						</Popover>
						<span className="gx-wr-date">
							<IconFor name="time" size={14} />
							<span className="gx-wr-chip">{room.createdAt.slice(0, 10)}</span>
						</span>
					</>
				)}
				{!readOnly && <Popover
					minimal
					{...menuExit("actions")}
					placement="bottom-end"
					modifiers={{ flip: { options: { fallbackPlacements: ["top-end", "bottom-end"] } }, preventOverflow: { options: { altAxis: true, tether: false, padding: 4 } } }}
					content={
						<Menu className="gx-wr-action-menu">
							<MenuItem icon="link" text="Copy link" disabled={!room} onClick={() => copyRoomLink()} />
							{room && <MenuItem icon="edit" text="Rename room" onClick={() => startRename(room)} />}
							{room && <MenuItem icon="clean" text="Clear completed tasks" disabled={!room.tasks.some((x) => x.done)} onClick={clearDone} />}
							{room && <MenuItem icon="trash" intent="danger" text="Delete room" disabled={deleting} onClick={() => askDelete(room)} />}
						</Menu>
					}
				>
					<Tip variant="minimal" size="small" icon="more" label="Room actions" />
				</Popover>}
			</header>
			<aside className="gx-wr-side" aria-label="Facets">
				<Tip className="gx-wr-collapse" variant="minimal" size="small" icon={collapsed ? "double-chevron-right" : "double-chevron-left"} label={collapsed ? "Expand facets" : "Collapse facets"} onClick={() => setCollapsed(!collapsed)} />
				{!collapsed && (
					<div className="gx-wr-facets">
						<div className="gx-wr-group">Rooms</div>
						{shownRooms.map((r) => (
							<ContextMenu key={r.id} content={roomMenu(r)} disabled={readOnly} popoverProps={{ ...menuExit(`facet:${r.id}`), modifiers: { preventOverflow: { options: { altAxis: true, padding: 4 } } } }} className="gx-wr-facet-menu">
								{facet(r.title, r.tasks.length, maxTasks, r.id === active, () => setActive(r.id), r.id)}
							</ContextMenu>
						))}
						{shownRooms.length === 0 && (
							<div className="gx-wr-faint gx-wr-none">
								No rooms{statusFilter ? ` with status ${statusOf(statusFilter).label}` : ""}
								{statusFilter && <Button variant="minimal" size="small" icon="filter-remove" text="Clear filter" onClick={() => { selectedStatus.current?.focus(); setStatusFilter(""); }} />}
							</div>
						)}
						<div className="gx-wr-group">Status</div>
						{roomsByStatus.map((s) => facet(s.label, s.value, rooms.length, statusFilter === s.id, () => setStatusFilter(statusFilter === s.id ? "" : s.id), s.id, statusFilter === s.id ? selectedStatus : undefined))}
						{owners.length > 0 && <div className="gx-wr-group">Task owner</div>}
						{owners.map((o) => facet(nameOf(o.label), o.value, owners[0].value, owner === o.label, () => setOwner(owner === o.label ? undefined : o.label), o.label))}
					</div>
				)}
			</aside>
			{room ? (
				<main className="gx-wr-main">
					{refreshError}
					{deleteError && !confirming && <Callout intent="danger" compact role="alert" className="gx-wr-notice">{deleteError}</Callout>}
					{copyNotice && (
						<Callout compact intent={copyNotice.startsWith("Could not") ? "warning" : "success"} className="gx-wr-notice">
							<output>{copyNotice}</output>
							<Tip variant="minimal" size="small" icon="cross" label="Dismiss notice" onClick={(event) => {
								if (event.detail === 0 && noticeReturn.current?.isConnected) noticeReturn.current.focus();
								setCopyNotice("");
							}} />
						</Callout>
					)}
					{undone && undone.roomId === room.id && (
						<Callout compact className="gx-wr-notice gx-wr-undo">
							<output>{undone.message}</output>
							<Button size="small" icon="undo" text="Undo" onClick={restoreTasks} />
						</Callout>
					)}
					{failedRooms.map((id) => (
						<Callout key={id} compact intent="danger" role="alert" className="gx-wr-notice">
							<span>Could not save changes to {rooms.find((r) => r.id === id)?.title ?? "this room"}.</span>
							<Button
								ref={(element) => {
									if (element) saveRetries.current.set(id, element);
									else saveRetries.current.delete(id);
								}}
								size="small"
								text="Retry"
								loading={retryingRooms.includes(id)}
								disabled={retryingRooms.includes(id)}
								onClick={() => retrySave(id)}
							/>
						</Callout>
					))}
					{view === "charts" && (
						<>
							<div className="gx-wr-section-head">
								<h2>Room summary</h2>
								<span className="gx-wr-faint">Opened {new Date(room.createdAt).toLocaleString()}</span>
							</div>
							<div className="gx-wr-card gx-wr-kpis">
								{kpis.map((k) => (
									<div key={k.label} className="gx-wr-kpi">
										<span className="gx-wr-kpi-label" title={k.label}>{k.label}</span>
										<span className="gx-wr-kpi-value">
											{k.value}
											{k.delta !== undefined && k.delta !== 0 && (
												<span className={k.delta > 0 ? "gx-wr-up" : "gx-wr-down"}>
													{k.delta > 0 ? "↑" : "↓"}
													{Math.abs(k.delta)}
												</span>
											)}
										</span>
									</div>
								))}
							</div>
							<div className="gx-wr-card gx-wr-donuts">
								<Donut
									title="Tasks by status"
									slices={[
										{ label: "Done", value: room.tasks.filter((t) => t.done).length },
										{ label: "Open", value: room.tasks.filter((t) => !t.done).length },
									].filter((s) => s.value)}
								/>
								<Donut title="Tasks by owner" slices={named(owners)} onSlice={(i) => { setOwner(owners[i].label); setView("table"); }} />
								<Donut title="Objects by type" slices={countBy(room.objects, (m) => types.find((t) => t.apiName === m.type)?.displayName ?? m.type)} />
								<Donut title="Updates by author" slices={named(countBy(room.log, (l) => l.author))} />
							</div>
							<Timeline log={room.log} nameOf={nameOf} />
						</>
					)}
					{view === "table" && (
						<div className="gx-wr-card gx-wr-pane">
							{owner !== undefined && (
								<div className="gx-wr-filter-chip">
									<span className="gx-wr-faint">Owner</span>
									<span className="gx-wr-ellipsis" title={nameOf(owner)}>{nameOf(owner)}</span>
									<Tip variant="minimal" size="small" icon="cross" label="Clear owner filter" onClick={(event) => { if (event.detail === 0) ownerFilter.current?.focus(); setOwner(undefined); }} />
								</div>
							)}
							<HTMLTable compact interactive className="gx-wr-table">
								<thead>
									<tr>
										<th aria-label="Done" style={{ width: "min(36px, 20%)" }} />
										<th>Task</th>
										<th>Owner</th>
										<th aria-label="Actions" style={{ width: "min(36px, 20%)" }} />
									</tr>
								</thead>
								<tbody>
									{tasks.map((t) => (
										<ContextMenu
											key={t.id}
											popoverProps={{ ...menuExit(`taskRow:${t.id}`), modifiers: { preventOverflow: { options: { altAxis: true, padding: 4 } } } }}
											content={taskMenu(t)}
											disabled={readOnly}
											tagName="tr"
											tabIndex={-1}
											onContextMenu={(e) => e.currentTarget.focus()}
											className={`${t.done ? "gx-wr-done" : ""}${t.id === picked ? " gx-wr-picked" : ""}${t.id === dragTask ? " gx-wr-dragging" : ""}${t.id === overTask && t.id !== dragTask ? " gx-wr-over" : ""}`}
											onClick={() => setPicked(t.id)}
											draggable={!readOnly && editing !== t.id}
											onDragStart={(e) => {
												setDragTask(t.id);
												e.dataTransfer.effectAllowed = "move";
												e.dataTransfer.setData("text/plain", t.id);
											}}
											onDragOver={(e) => {
												if (!dragTask || dragTask === t.id) return;
												e.preventDefault();
												setOverTask(t.id);
											}}
											onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOverTask((id) => (id === t.id ? "" : id))}
											onDrop={(e) => {
												e.preventDefault();
												setOverTask("");
												dropTask(t);
											}}
											onDragEnd={() => {
												setDragTask("");
												setOverTask("");
											}}
										>
											<td>
												<Tip
													variant="minimal"
													size="small"
													disabled={readOnly}
													icon={t.done ? "tick-circle" : "circle"}
													intent={t.done ? "success" : "none"}
													label={t.done ? `Reopen ${t.text}` : `Complete ${t.text}`}
													onClick={() => toggleTask(t)}
												/>
											</td>
											<td className="gx-wr-task-text" onDoubleClick={() => !readOnly && editing !== t.id && startEdit(t)}>
												{editing === t.id ? (
													<InputGroup
														autoFocus
														size="small"
														fill
														aria-label={`Rename ${t.text}`}
														value={draft}
														onValueChange={setDraft}
														onBlur={() => commitEdit(t)}
														onKeyDown={(e) => {
															if (composing(e.nativeEvent)) return;
															if (e.key === "Enter") return commitEdit(t);
															if (e.key !== "Escape") return;
															skipBlur.current = true;
															setEditing("");
														}}
													/>
												) : (
													t.text
												)}
											</td>
											<td>
												<Popover
													{...menuExit(`owner:${t.id}`)}
													isOpen={ownerOpen === t.id}
													onInteraction={(open) => setOwnerOpen(open ? t.id : "")}
													placement="bottom-start"
													disabled={readOnly}
													content={
														<div className="gx-wr-members">
															<UserPicker
																value={t.owner}
																popoverProps={directoryPopover}
																placeholder="Assign to"
																onChange={(id, person) => patch((r) => {
																	const task = r.tasks.find((item) => item.id === t.id);
																	const nextOwner = id ?? "";
																	if (!task || task.owner === nextOwner) return r;
																	return log({ ...r, tasks: r.tasks.map((item) => item === task ? { ...item, owner: nextOwner } : item) }, `${task.text} ${person ? `assigned to ${person.displayName}` : "unassigned"}`);
																})}
															/>
														</div>
													}
												>
													<Button variant="minimal" size="small" endIcon="caret-down" icon={t.owner ? <PersonAvatar person={find(t.owner)} fallback={t.owner} size={16} /> : undefined} text={nameOf(t.owner)} title={nameOf(t.owner)} aria-label={`Owner ${nameOf(t.owner)}`} disabled={readOnly} />
												</Popover>
											</td>
											<td>
												{!readOnly && <Tip variant="minimal" size="small" icon="trash" label={`Delete ${t.text}`} onClick={(e) => {
													e.stopPropagation();
													deleteTask(t);
												}} />}
											</td>
										</ContextMenu>
									))}
								</tbody>
							</HTMLTable>
							{tasks.length === 0 && (
								<div className="gx-wr-faint gx-wr-none">
									No tasks{owner !== undefined ? ` for ${nameOf(owner)}` : ""}
									{owner !== undefined && <Button variant="minimal" size="small" icon="filter-remove" text="Clear filter" onClick={() => { (ownerFilter.current ?? addInput.current)?.focus(); setOwner(undefined); }} />}
								</div>
							)}
							{!readOnly && addTask}
						</div>
					)}
					{view === "log" && (
						<div className="gx-wr-card gx-wr-pane">
							{!readOnly && <form
								className="gx-wr-add"
								onSubmit={(e) => {
									e.preventDefault();
									const text = entryDraft.current.trim();
									if (!text) return;
									entryDraft.current = "";
									setEntry("");
									patch((r) => log(r, text));
								}}
							>
								<InputGroup size="small" fill placeholder="Log an update" aria-label="Log an update" value={entry} onValueChange={(value) => { entryDraft.current = value; setEntry(value); }} />
								<Button size="small" type="submit" intent="primary" text="Log" disabled={!entry.trim()} />
							</form>}
							<ol className="gx-wr-log">
								{[...room.log].reverse().map((l) => (
									<ContextMenu
										key={l.id}
										popoverProps={{ ...menuExit(`logRow:${l.id}`), popoverClassName: "gx-wr-action-popover", modifiers: { preventOverflow: { options: { altAxis: true, padding: 4 } } } }}
										tagName="li"
										disabled={readOnly}
										tabIndex={readOnly ? -1 : 0}
										onKeyDown={openRowMenu}
										onContextMenu={(e) => e.currentTarget.focus()}
										content={
											<Menu>
												<MenuItem icon="duplicate" text="Copy text" onClick={() => copyText(l.text, "Update text copied.", "Could not copy the update text.")} />
												<MenuItem icon="filter" text="Show tasks owned by this author" onClick={() => { setOwner(l.author); setView("table"); }} />
												<MenuDivider />
												<MenuItem icon="trash" intent="danger" text="Delete entry" disabled={l.author !== me} onClick={() => patch((r) => ({ ...r, log: r.log.filter((x) => x.id !== l.id) }))} />
											</Menu>
										}
									>
										<span className="gx-wr-log-time">{new Date(l.at).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
										<b>{nameOf(l.author)}</b>
										<span>{l.text}</span>
									</ContextMenu>
								))}
							</ol>
							{room.log.length === 0 && <div className="gx-wr-faint gx-wr-none">No updates</div>}
						</div>
					)}
					{view === "objects" && (
						<section className={`gx-wr-card gx-wr-pane${dropping ? " gx-wr-drop" : ""}`} aria-label="Linked objects" onDragOver={(e) => {
							if (readOnly || !e.dataTransfer.types.includes("text/uri-list")) return;
							e.preventDefault();
							setDropping(true);
						}} onDragLeave={(e) => {
							if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
							setDropping(false);
						}} onDrop={(e) => {
							setDropping(false);
							dropObject(e);
						}}>
							{!readOnly && <div className="gx-wr-add">
								<ObjectSearch
									placeholder="Link an object"
									onPick={(o) => {
										const m = asMention(o, types);
										if (room.objects.some((x) => x.type === m.type && x.pk === m.pk)) return;
										patch((r) => log({ ...r, objects: [...r.objects, m] }, `Linked ${m.title}`));
									}}
								/>
								<Button size="small" icon="globe-network" text="All in Gaia" disabled={!room.objects.length} onClick={() => sendTo("gaia", room.objects.map(asObj))} />
								<Button size="small" icon="graph" text="All in Graph" disabled={!room.objects.length} onClick={() => sendTo("graph", room.objects.map(asObj))} />
							</div>}
							<ul className="gx-wr-objects">{room.objects.map((m) => objectRow(m))}</ul>
							{room.objects.length === 0 && <div className="gx-wr-faint gx-wr-none">No linked objects</div>}
						</section>
					)}
				</main>
			) : missingRoom && missingRoom === active ? (
				<NonIdealState
					icon="warning-sign"
					title="Could not open room"
					description="The room is unavailable or you do not have permission to open it."
					action={
						<Button
							ref={openRetry}
							text="Retry"
							loading={openingRoom}
							onClick={() => {
								focusOpenRetry.current = document.activeElement === openRetry.current;
								setOpeningRoom(true);
								reloadRoom();
							}}
						/>
					}
				/>
			) : active ? (
				<output className="gx-pad" aria-label="Loading room">
					<Spinner size={24} />
				</output>
			) : (
				<NonIdealState icon="people" title="No room open" description="Open a room to coordinate tasks and updates on an incident." action={<Button intent="primary" icon="plus" text="New room" onClick={() => setCreating(true)} />} />
			)}
			<Dialog isOpen={creating} onClose={closeCreate} onClosed={returnDialogFocus} canEscapeKeyClose={!creatingRoom} canOutsideClickClose={!creatingRoom} isCloseButtonShown={!creatingRoom} title="New room" icon="people" className="bp6-dark gx-wr-dialog">
				<DialogBody>
					{createFailed && <Callout intent="danger" compact role="alert" className="gx-wr-dialog-error">Could not create room. Try again.</Callout>}
					<InputGroup autoFocus disabled={creatingRoom} placeholder="Room title" aria-label="Room title" value={title} onValueChange={setTitle} onKeyDown={(e) => e.key === "Enter" && !composing(e.nativeEvent) && create()} />
					<div inert={creatingRoom}>
						<div className="gx-wr-dialog-label">Linked objects</div>
						<ObjectSearch placeholder="Search objects to link" onPick={(o) => !createPending.current && setLinked((l) => (l.some((x) => x.pk === String(o.__primaryKey) && x.type === o.__apiName) ? l : [...l, asMention(o, types)]))} />
						<ul className="gx-wr-objects">{linked.map((m) => objectRow(m, () => setLinked((l) => l.filter((x) => x !== m))))}</ul>
					</div>
				</DialogBody>
				<DialogFooter
					actions={
						<>
							<Button text="Cancel" disabled={creatingRoom} onClick={closeCreate} />
							<Button ref={createButton} intent="primary" text="Create room" loading={creatingRoom} disabled={!title.trim() || creatingRoom} onClick={create} />
						</>
					}
				/>
			</Dialog>
			<Dialog isOpen={Boolean(renaming)} onClose={() => setRenaming(undefined)} onClosed={returnDialogFocus} title="Rename room" icon="edit" className="bp6-dark gx-wr-dialog">
				<DialogBody>
					<InputGroup autoFocus aria-label="Room title" value={roomName} onValueChange={setRoomName} onKeyDown={(e) => e.key === "Enter" && !composing(e.nativeEvent) && submitRename()} />
				</DialogBody>
				<DialogFooter
					actions={
						<>
							<Button text="Cancel" onClick={() => setRenaming(undefined)} />
							<Button intent="primary" text="Rename" disabled={!roomName.trim()} onClick={submitRename} />
						</>
					}
				/>
			</Dialog>
			<Alert
				className="bp6-dark gx-wr-alert"
				isOpen={Boolean(confirming)}
				loading={deleting}
				canEscapeKeyCancel={!deleting}
				canOutsideClickCancel={!deleting}
				intent="danger"
				icon="trash"
				confirmButtonText="Delete room"
				cancelButtonText="Cancel"
				onOpening={(node) => node.querySelector<HTMLButtonElement>(".bp6-alert-footer button:last-child")?.focus()}
				onCancel={() => {
					if (deletePending.current) return;
					setDeleteError("");
					setConfirming(undefined);
				}}
				onClosed={returnDialogFocus}
				onConfirm={() => confirming && removeRoom(confirming)}
			>
				<p>Delete {confirming ? `"${confirming.title}"` : "this room"} with its {confirming?.tasks.length ?? 0} tasks and {confirming?.log.length ?? 0} log entries? This can't be undone.</p>
				{deleteError && <Callout intent="danger" compact role="alert">{deleteError}</Callout>}
			</Alert>
		</div>
	);
};
