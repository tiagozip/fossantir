import { Button, ButtonGroup, ContextMenu, InputGroup, Menu, MenuDivider, MenuItem, Popover, RangeSlider, Tag, Tooltip } from "@blueprintjs/core";
import { type MouseEvent, type ReactNode, useEffect, useId, useMemo, useReducer, useRef, useState } from "react";
import { type Obj, type ObjectType, objectTypes, saved } from "./api";
import { formatValue, humanize, IconFor, navigate, usePeople } from "./ui";
import { type Board, type Card, seedBoard, stages } from "./workbench";

import { useMenuDismissal } from "./gaia-menu-dismissal";
import "./gaia-filter-states.css";
import { TrackActionMenu, TrackMenuButton } from "./gaia-track-menu";
import { TrackPanelFrame } from "./gaia-track-frame";
import { TrackFeedNotice, TrackPanelState, TrackPrefsNotice } from "./gaia-track-states";
import { TrackTaskDialog } from "./gaia-track-actions";
import type { Track } from "./gaia-tracks";

export type TrackRequest = { key: string; action: "task" | "add"; nonce: number };

type TracksPanelProps = { tracks: Track[]; followKey?: string; onFollow: (key?: string) => void; onCenter: (track: Track) => void; onSelect?: (track: Track) => void; selectedKey?: string; trailKeys?: string[]; onTrail?: (key: string) => void; onClose: () => void; onRetry: () => void; onLayers: () => void; loading: boolean; error?: string; request?: TrackRequest; onRequestDone?: () => void };

export const TracksPanel = ({ tracks, followKey, onFollow, onCenter, onSelect, selectedKey, trailKeys, onTrail, onClose, onRetry, onLayers, loading, error, request, onRequestDone }: TracksPanelProps) => {
	const [query, setQuery] = useState("");
	const searchRef = useRef<HTMLInputElement>(null);
	const [onlyMine, setOnlyMine] = useState(false);
	const [ids, setIds] = useState<string[]>();
	const [saving, setSaving] = useState(false);
	const lock = useRef(false);
	const [notice, setNotice] = useReducer((_previous: { text: string }, text: string) => ({ text }), { text: "" });
	useEffect(() => {
		if (!notice.text || notice.text.startsWith("Could not")) return;
		const timer = setTimeout(() => setNotice(""), 4000);
		return () => clearTimeout(timer);
	}, [notice]);
	const [task, setTask] = useState<Track>();
	const taskReturn = useRef<HTMLElement | null>(null);
	const menuButtons = useRef(new Map<string, HTMLButtonElement>());
	const contextReturn = useRef(false);
	const markContextClosing = (node: HTMLElement) => {
		const active = document.activeElement;
		contextReturn.current = !!active && node.contains(active);
	};
	const restoreContextFocus = (key: string, node: HTMLElement) => {
		if (!contextReturn.current) return;
		contextReturn.current = false;
		const active = document.activeElement;
		if (active && active !== document.body && active !== document.documentElement && active.isConnected && !node.contains(active)) return;
		(menuButtons.current.get(key) ?? searchRef.current)?.focus();
	};
	const saveButtons = useRef(new Map<string, HTMLButtonElement>());
	useEffect(() => {
		const reopen = (event: globalThis.MouseEvent) => {
			if (!(event.target instanceof Element) || !event.target.classList.contains("bp6-context-menu-backdrop")) return;
			const card = document.elementsFromPoint(event.clientX, event.clientY).find((element) => element.classList.contains("gx-track-context"));
			if (!card) return;
			event.preventDefault();
			const { clientX, clientY, screenX, screenY } = event;
			requestAnimationFrame(() => {
				if (!card.isConnected) return;
				card.dispatchEvent(new globalThis.MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX, clientY, screenX, screenY }));
			});
		};
		document.addEventListener("contextmenu", reopen, true);
		return () => document.removeEventListener("contextmenu", reopen, true);
	}, []);
	const [limit, setLimit] = useState(50);
	const nextTrack = useRef<HTMLButtonElement>(null);
	const selectedCard = useRef<HTMLElement>(null);
	const revealFrom = useRef(-1);
	useEffect(() => {
		if (revealFrom.current < 0 || limit <= revealFrom.current) return;
		nextTrack.current?.focus();
		revealFrom.current = -1;
	}, [limit]);
	const [prefsRetry, setPrefsRetry] = useState(0);
	const [prefsError, setPrefsError] = useState(false);
	const [prefsLoading, setPrefsLoading] = useState(true);
	const retryingFeed = useRef(false);
	useEffect(() => {
		if (!retryingFeed.current || loading) return;
		retryingFeed.current = false;
		if (error) return;
		requestAnimationFrame(() => { if (document.activeElement === document.body) searchRef.current?.focus(); });
	}, [loading, error]);
	const retryFeed = () => { retryingFeed.current = true; onRetry(); };
	const focusTrackSearch = () => searchRef.current?.focus();
	const restorePrefsFocus = useRef(false);
	useEffect(() => {
		let alive = true;
		setPrefsLoading(true);
		fetch("/gotham/api/users/me/prefs", { credentials: "same-origin", cache: prefsRetry ? "no-cache" : "default" }).then(async (r) => {
			if (!r.ok) throw new Error();
			const { trackIds } = await r.json();
			if (!alive) return;
			setIds(Array.isArray(trackIds) ? trackIds : []);
			setPrefsError(false);
			if (restorePrefsFocus.current) requestAnimationFrame(() => {
				restorePrefsFocus.current = false;
				if (document.activeElement === document.body) searchRef.current?.focus();
			});
		}).catch(() => { if (alive) { restorePrefsFocus.current = false; setPrefsError(true); } }).finally(() => alive && setPrefsLoading(false));
		return () => { alive = false; };
	}, [prefsRetry]);
	const toggle = async (key: string) => {
		if (!ids || lock.current) return;
		lock.current = true;
		setSaving(true);
		const member = !ids.includes(key);
		const active = document.activeElement;
		const restoreListFocus = !member && onlyMine && active instanceof HTMLElement && (!!active.closest(".gx-track-context") || active.getAttribute("role") === "menuitem");
		const restoreSaveFocus = active === saveButtons.current.get(key);
		let removedFromList = false;
		try {
			const response = await fetch("/gotham/api/users/me/prefs/track-membership", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ key, member }) });
			if (!response.ok) throw new Error();
			const { trackIds } = await response.json();
			const next = Array.isArray(trackIds) ? trackIds : ids;
			setIds(next);
			setNotice(member ? "Added to my objects." : "Removed from my objects.");
			removedFromList = restoreListFocus && !next.includes(key);
		} catch { setNotice("Could not save my objects. Try again."); }
		finally {
			lock.current = false;
			setSaving(false);
			if (removedFromList || restoreSaveFocus) requestAnimationFrame(() => requestAnimationFrame(() => {
				if (document.activeElement !== document.body) return;
				const target = removedFromList ? searchRef.current : saveButtons.current.get(key);
				if (target?.isConnected && !target.disabled) target.focus();
			}));
		}
	};
	useEffect(() => {
		if (!request || saving) return;
		const track = tracks.find((item) => item.key === request.key);
		if (!track) {
			if (!loading) onRequestDone?.();
			return;
		}
		if (request.action === "task") {
			taskReturn.current = null;
			setTask(track);
			onRequestDone?.();
			return;
		}
		if (!ids) {
			if (!prefsLoading) onRequestDone?.();
			return;
		}
		onRequestDone?.();
		if (ids.includes(track.key)) setNotice("Already in my objects.");
		else void toggle(track.key);
	}, [request, tracks, ids, saving, loading, prefsLoading]);
	const [clock, setClock] = useState(() => Date.now());
	const nextStale = tracks.reduce((soonest, track) => (!track.stale && track.staleAt !== undefined && track.staleAt > clock && track.staleAt < soonest ? track.staleAt : soonest), Number.POSITIVE_INFINITY);
	useEffect(() => {
		if (!Number.isFinite(nextStale)) return;
		const timer = setTimeout(() => setClock(Date.now()), Math.min(2 ** 31 - 1, Math.max(0, nextStale - Date.now()) + 50));
		return () => clearTimeout(timer);
	}, [nextStale]);
	const needle = query.trim().toLowerCase();
	const filtered = tracks.filter((track) => (!onlyMine || ids?.includes(track.key)) && `${track.name} ${track.type} ${track.source} ${track.id} ${track.properties.map((p) => `${p.label} ${p.value}`).join(" ")}`.toLowerCase().includes(needle));
	const selectedIndex = selectedKey ? filtered.findIndex((track) => track.key === selectedKey) : -1;
	const visibleSelectedKey = selectedIndex >= 0 && selectedIndex < limit ? selectedKey : undefined;
	useEffect(() => {
		if (selectedIndex >= limit) setLimit(Math.ceil((selectedIndex + 1) / 50) * 50);
	}, [selectedIndex, limit]);
	useEffect(() => {
		if (visibleSelectedKey) selectedCard.current?.scrollIntoView?.({ block: "nearest" });
	}, [visibleSelectedKey]);
	return <TrackPanelFrame title="Live tracks" count={!tracks.length && (loading || error) ? undefined : filtered.length} query={query} searchRef={searchRef} onQuery={(q) => { setQuery(q); setLimit(50); }} onClose={onClose}
		toolbar={<Button small variant="minimal" icon="bookmark" active={onlyMine} aria-pressed={onlyMine} aria-label="My objects" title="My objects" disabled={!ids} onClick={() => { setOnlyMine(!onlyMine); setLimit(50); }} />}
		footer={notice.text ? <output>{notice.text}</output> : undefined}>
		{prefsError && <TrackPrefsNotice loading={prefsLoading} onRetry={() => { restorePrefsFocus.current = true; setPrefsRetry((n) => n + 1); }} />}
		{tracks.length > 0 && <TrackFeedNotice error={error} loading={loading} onRetry={retryFeed} onLostRetryFocus={focusTrackSearch} />}
		{filtered.slice(0, limit).map((track, index) => {
			const following = followKey === track.key;
			const member = ids?.includes(track.key);
			const follow = () => onFollow(following ? undefined : track.key);
			const followText = following ? "Stop following" : "Follow on map";
			const saveText = member ? "Remove from my objects" : "Add to my objects";
			const trailShown = !!trailKeys?.includes(track.key);
			const trailText = trailShown ? "Hide trail" : "Show trail";
			const menu = <TrackActionMenu>{onSelect && <MenuItem icon="select" text="Show in Selection" onClick={() => onSelect(track)} />}<MenuItem icon="geolocation" text="Center on map" onClick={() => onCenter(track)} /><MenuItem icon="locate" text={followText} onClick={follow} /><MenuItem icon="bookmark" text={saveText} disabled={!ids || saving} onClick={() => void toggle(track.key)} />{onTrail && <MenuItem icon="route" active={trailShown} text={trailText} onClick={() => { onTrail(track.key); setNotice(trailShown ? `Trail hidden for ${track.name}.` : `Trail shown for ${track.name}.`); }} />}<MenuDivider /><MenuItem icon="clipboard" text="Assign task" onClick={() => { taskReturn.current = menuButtons.current.get(track.key) ?? searchRef.current; setTask(track); }} /></TrackActionMenu>;
			return <ContextMenu key={track.key} ref={selectedKey === track.key ? selectedCard : undefined} className="gx-track-context" data-following={following} data-selected={selectedKey === track.key} content={menu} popoverProps={{ onClosing: markContextClosing, onClosed: (node) => restoreContextFocus(track.key, node) }} onDoubleClick={(event: MouseEvent<HTMLElement>) => { if (event.target instanceof Element && !event.target.closest("button, a, input, [role=menu], .bp6-portal")) onCenter(track); }} onClick={onSelect ? (event: MouseEvent<HTMLElement>) => { if (event.target instanceof Element && !event.target.closest("button, a, input, [role=menu], .bp6-portal")) onSelect(track); } : undefined}><TrackCard selected={following || selectedKey === track.key} name={track.name} type={track.type} updatedAt={track.updatedAt} stale={track.stale || (track.staleAt !== undefined && clock >= track.staleAt)} properties={track.properties} actions={<ButtonGroup variant="minimal">
				<Button ref={index === revealFrom.current ? nextTrack : undefined} small icon="locate" active={following} aria-label={followText} title={followText} aria-pressed={following} onClick={follow} />
				<Button ref={(element) => { if (element) saveButtons.current.set(track.key, element); else saveButtons.current.delete(track.key); }} small icon="bookmark" active={member} disabled={!ids || saving} aria-label={saveText} title={saveText} aria-pressed={!!member} onClick={() => void toggle(track.key)} />
				<Button small icon="clipboard" aria-label="Assign task" title="Assign task" onClick={(event) => { taskReturn.current = event.currentTarget; setTask(track); }} />
				<TrackMenuButton name={track.name} menu={menu} buttonRef={(element) => { if (element) menuButtons.current.set(track.key, element); else menuButtons.current.delete(track.key); }} />
			</ButtonGroup>} /></ContextMenu>;
		})}
		{filtered.length > limit && <Button variant="minimal" text="Show more tracks" onClick={() => { revealFrom.current = limit; setLimit(limit + 50); }} />}
		{!filtered.length && <TrackPanelState error={tracks.length ? undefined : error} loading={tracks.length ? false : loading} filtered={!!needle || onlyMine} onRetry={retryFeed} onLostRetryFocus={focusTrackSearch} onAddLayer={onLayers} onClear={() => { setQuery(""); setOnlyMine(false); setLimit(50); searchRef.current?.focus(); }} />}
		{task && <TrackTaskDialog track={task} returnFocusTo={taskReturn.current} fallbackFocusTo={searchRef.current} onClose={() => setTask(undefined)} onAssigned={() => { setTask(undefined); setNotice(`Task assigned for ${task.name}.`); }} />}
	</TrackPanelFrame>;
};
import "./gaia-track-card.css";

type Item = { o: Obj; type: ObjectType };
export type Facets = Record<string, string[]>;

export const facetKey = (o: Obj, key: string, type?: ObjectType) => (key === "__type" ? (type?.displayName ?? o.__apiName) : formatValue(o[key]));

export const FilterPanel = ({ items, facets, onFacets, days, onDays, onClose, loading = false, unavailable = false }: { items: Item[]; facets: Facets; onFacets: (f: Facets) => void; days?: [string, string]; onDays: (d?: [string, string]) => void; onClose: () => void; loading?: boolean; unavailable?: boolean }) => {
	const [more, setMore] = useState<string[]>([]);
	const closeButton = useRef<HTMLButtonElement>(null);
	const [find, setFind] = useState<Record<string, string>>({});
	const searchButtons = useRef(new Map<string, HTMLButtonElement>());
	const closeSearch = (key: string) => {
		setFind((current) => {
			if (!Object.hasOwn(current, key)) return current;
			const next = { ...current };
			delete next[key];
			return next;
		});
	};
	const groups = useMemo(() => {
		const keys = new Map<string, string>([["__type", "Object type"]]);
		for (const { type } of items)
			for (const [k, def] of Object.entries(type.properties))
				if (["string", "boolean"].includes(def.dataType.type) && !keys.has(k)) keys.set(k, def.displayName ?? humanize(k));
		return [...keys.entries()]
			.map(([key, label]) => {
				const counts = new Map<string, number>();
				for (const { o, type } of items) {
					if (key !== "__type" && !(key in o)) continue;
					const v = facetKey(o, key, type);
					counts.set(v, (counts.get(v) ?? 0) + 1);
				}
				return { key, label, values: [...counts.entries()].sort((a, b) => b[1] - a[1]) };
			})
			.filter((g) => g.values.length > 1 && g.values.length <= 40)
			.slice(0, 6);
	}, [items]);
	const dates = useMemo(() => [...new Set(items.flatMap(({ o }) => (typeof o.date === "string" ? [o.date.slice(0, 10)] : [])))].sort(), [items]);
const last = dates.length - 1;
const at = (d?: string, fallback = 0) => (d ? Math.max(0, dates.findIndex((x) => x >= d)) : fallback);

	return (
		<aside className="gx-fp" aria-label="Filters">
			<header className="gx-fp-head">
				<IconFor name="filter" size={14} />
				<span>Filters</span>
				<span className="gx-toolbar-spacer" />
				<Button variant="minimal" className="gx-fp-icon" icon="filter-remove" aria-label="Clear facet filters" title="Clear facet filters" disabled={!Object.values(facets).some(values => values.length > 0)} onClick={(event) => {
					if (document.activeElement === event.currentTarget) closeButton.current?.focus();
					onFacets({});
				}} />
				<Button ref={closeButton} variant="minimal" className="gx-fp-icon" aria-label="Close filters" onClick={onClose}>
					<IconFor name="chevron-left" size={14} />
				</Button>
			</header>
			<div className={`gx-fp-total${!loading && unavailable ? " gx-fp-total-unavailable" : ""}`}>
				<IconFor name="layers" size={14} />
				{loading ? "Loading map layers" : unavailable ? items.length ? `${items.length.toLocaleString()} ${items.length === 1 ? "object" : "objects"} shown · Some layers are unavailable; shown data may be outdated` : "Map layers are unavailable" : `${items.length.toLocaleString()} total objects`}
			</div>
			<div className="gx-fp-scroll">
				{groups.map((g) => {
					const max = g.values[0]?.[1] ?? 1;
					const searchOpen = Object.hasOwn(find, g.key);
					const needle = searchOpen ? find[g.key].toLowerCase() : "";
					const values = g.values.filter(([v]) => !needle || v.toLowerCase().includes(needle));
					const shown = more.includes(g.key) ? values : values.slice(0, 5);
					const picked = facets[g.key] ?? [];
					return (
						<section key={g.key} className="gx-fp-group">
							<header className="gx-fp-group-head">
								<span>{g.label}</span>
								<Button
									variant="minimal"
									ref={(el) => {
										if (el) searchButtons.current.set(g.key, el);
										else searchButtons.current.delete(g.key);
									}}
									className="gx-fp-icon"
									aria-label={`Search ${g.label}`}
									aria-expanded={searchOpen}
									onClick={() => (searchOpen ? closeSearch(g.key) : setFind((current) => ({ ...current, [g.key]: "" })))}
								>
									<IconFor name="search" size={14} />
								</Button>
							</header>
							{searchOpen && (
								<InputGroup
									className="gx-fp-find"
									small
									autoFocus
									value={find[g.key] ?? ""}
									onValueChange={(v) => setFind((current) => ({ ...current, [g.key]: v }))}
									onKeyDown={(e) => {
										if (e.key !== "Escape" || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
										e.preventDefault();
										e.stopPropagation();
										closeSearch(g.key);
										searchButtons.current.get(g.key)?.focus();
									}}
									placeholder={`Find ${g.label.toLowerCase()}`}
									aria-label={`Find ${g.label}`}
								/>
							)}
							{searchOpen && needle && !values.length && <div className="gx-fp-empty" role="status">No matching values</div>}
							{shown.map(([value, count]) => (
								<Button variant="minimal"
									type="button"
									key={value}
									className={`gx-fp-row${picked.includes(value) ? " gx-on" : ""}${picked.length && !picked.includes(value) ? " gx-dim" : ""}`}
									aria-pressed={picked.includes(value)}
									title={`${value}: ${count.toLocaleString()}`}
									onClick={() => onFacets({ ...facets, [g.key]: picked.includes(value) ? picked.filter((p) => p !== value) : [...picked, value] })}
								>
									<span className="gx-fp-label">{value}</span>
									<span className="gx-fp-count">{count.toLocaleString()}</span>
									<span className="gx-fp-track">
										<span style={{ width: `${(count / max) * 100}%`, minWidth: 1 }} />
									</span>
								</Button>
							))}
							{values.length > 5 && (
								<Button variant="minimal" className="gx-fp-more" aria-expanded={more.includes(g.key)} onClick={() => setMore(more.includes(g.key) ? more.filter((m) => m !== g.key) : [...more, g.key])}>
									{more.includes(g.key) ? "Show less" : "Show more..."}
								</Button>
							)}
						</section>
					);
				})}
				{(last > 0 || days) && (
					<section className="gx-fp-group">
						<header className="gx-fp-group-head">
							<span>Date</span>
{days && <Button variant="minimal" size="small" className="gx-fp-reset" text="Reset" onClick={(event) => {
	const slider = event.currentTarget.closest("section")?.querySelector<HTMLElement>('[role="slider"]');
	if (document.activeElement === event.currentTarget) (slider ?? closeButton.current)?.focus();
	onDays(undefined);
}} />}
</header>
{last > 0 && <RangeSlider
className="gx-fp-range"
min={0}
max={last}
stepSize={1}
labelRenderer={false}
handleHtmlProps={{ start: { "aria-label": `Start date ${days?.[0] ?? dates[0]}` }, end: { "aria-label": `End date ${days?.[1] ?? dates[last]}` } }}
value={[at(days?.[0]), at(days?.[1], last)]}
onChange={([a, z]) => onDays(a === 0 && z === last ? undefined : [dates[a], dates[z]])}
/>}
<div className="gx-fp-range-labels">
<span>{days?.[0] ?? dates[0]}</span>
<span>{days?.[1] ?? dates[last]}</span>
</div>
					</section>
				)}
			</div>
			<Button variant="minimal" className="gx-fp-open" onClick={() => navigate("/workspace/objectExplorer")}>
				Open in Object Explorer
				<IconFor name="arrow-right" size={14} />
			</Button>
		</aside>
	);
};

export const BoardPanel = ({ onPick }: { onPick: (card: Card) => void }) => {
	const [types, setTypes] = useState<ObjectType[]>([]);
	const [board, setBoard] = useState<Board>();
	const [boardId, setBoardId] = useState<string>();
	const [boardError, setBoardError] = useState(false);
	const [boardLoading, setBoardLoading] = useState(true);
	const [typeError, setTypeError] = useState(false);
	const [typeLoading, setTypeLoading] = useState(false);
	const [boardRetry, setBoardRetry] = useState(0);
	const [typeRetry, setTypeRetry] = useState(0);
	const [query, setQuery] = useState("");
	const searchInput = useRef<HTMLInputElement>(null);
	const actionsDismissal = useMenuDismissal("gx-gaia-board-actions-portal");
	const sortDismissal = useMenuDismissal("gx-gaia-board-sort-portal");
	const [stage, setStage] = useState<string>();
	const [active, setActive] = useState<string>();
	const [openOnly, setOpenOnly] = useState(false);
	const person = usePeople((board?.cards ?? []).map((c) => c.assignee));
const [sort, setSort] = useState<"priority" | "title" | "stage" | "id">("priority");
	useEffect(() => {
		let cancelled = false;
		setTypeError(false);
		setTypeLoading(typeRetry > 0);
		objectTypes().then((items) => { if (!cancelled) setTypes(items); }).catch(() => { if (!cancelled) setTypeError(true); }).finally(() => { if (!cancelled) setTypeLoading(false); });
		return () => { cancelled = true; };
	}, [typeRetry]);
	useEffect(() => {
		let cancelled = false;
		setBoardError(false);
		setBoardLoading(true);
		saved
			.list("boards")
			.then(async (list) => list[0] ? { board: { name: String(list[0].name), cards: list[0].cards as Card[] }, id: list[0].id } : { board: await seedBoard(true), id: undefined })
			.then((loaded) => { if (!cancelled) { setBoard(loaded.board); setBoardId(loaded.id); } })
			.catch(() => { if (!cancelled) setBoardError(true); })
			.finally(() => { if (!cancelled) setBoardLoading(false); });
		return () => { cancelled = true; };
	}, [boardRetry]);
	const needle = query.trim().toLowerCase();
	const cards = (board?.cards ?? []).filter((c) => !c.archived && (!openOnly || c.checks.some((x) => !x)) && (!stage || c.stage === stage) && (!needle || `${c.id} ${c.title}`.toLowerCase().includes(needle))).sort((a, b) => (sort === "priority" ? a.priority - b.priority : sort === "stage" ? stages.findIndex((s) => s.id === a.stage) - stages.findIndex((s) => s.id === b.stage) : String(a[sort]).localeCompare(String(b[sort]), undefined, { numeric: true })));
	const workbenchPath = boardId ? `/workspace/targetWorkbench?board=${encodeURIComponent(boardId)}` : "/workspace/targetWorkbench";
	const stageInfo = stages.find((s) => s.id === stage);
	const filteredEmpty = !!(stage || needle || openOnly) && !!board?.cards.some((card) => !card.archived);

	return (
		<aside className="gx-bp" aria-label="Board" onKeyDownCapture={(event) => { actionsDismissal.handleKey(event); sortDismissal.handleKey(event); }}>
			<header className="gx-bp-top">
				<span className="gx-bp-kicker">Board</span>
				<span className="gx-toolbar-spacer" />
				<Tag round minimal className="gx-bp-pill">{board ? "1 board" : boardError ? "Unavailable" : "Loading"}</Tag>
				<Button variant="minimal" className="gx-bp-icon" aria-label="New board" onClick={() => navigate("/workspace/targetWorkbench")}>
					<IconFor name="plus" size={16} />
				</Button>
			</header>
			<div className="gx-bp-board">
				<span className="gx-bp-board-label">Board:</span>
				<span className="gx-bp-board-name">
					<IconFor name="column-layout" size={14} />
					<span className="gx-oe-ellipsis" title={board?.name}>{board?.name ?? (boardError ? "Unavailable" : "Loading")}</span>
				</span>
				<Popover
minimal
placement="bottom-end"
{...actionsDismissal.popover}
content={
<Menu {...actionsDismissal.menu}>
<MenuItem icon="column-layout" text="Open in Workbench" disabled={boardLoading || boardError} onClick={() => navigate(workbenchPath)} />
<MenuItem role="menuitemcheckbox" aria-checked={openOnly} icon={openOnly ? "tick" : "blank"} text="Only cards with open steps" onClick={() => setOpenOnly(!openOnly)} />
<MenuDivider />
<MenuItem icon="filter-remove" text="Clear filters" disabled={!stage && !query && !openOnly} onClick={() => {
setStage(undefined);
setQuery("");
setOpenOnly(false);
}} />
</Menu>
}
>
<Button variant="minimal" ref={actionsDismissal.trigger} className="gx-bp-icon" aria-label="Board actions">
<IconFor name="more" size={16} />
</Button>
</Popover>
			</div>
			<div className="gx-bp-searchrow">
				<InputGroup inputRef={searchInput} className="gx-bp-search" leftIcon="search" value={query} onValueChange={setQuery} placeholder="Search cards..." aria-label="Search cards" />
				<Button variant="minimal" className={`gx-bp-filter${openOnly ? " gx-on" : ""}`} aria-label="Only cards with open steps" title="Only cards with open steps" aria-pressed={openOnly} onClick={() => setOpenOnly(!openOnly)}>
					<IconFor name="filter-list" size={14} />
				</Button>
			</div>
			<div className="gx-bp-stages">
				<Button variant="minimal" className={`gx-bp-stage${!stage ? " gx-on" : ""}`} aria-pressed={!stage} onClick={() => setStage(undefined)}>
					<span className="gx-bp-diamond" style={{ background: stageInfo?.color ?? "#abb3bf" }} />
					{stageInfo?.name ?? "Stage"}
				</Button>
				<ButtonGroup className="gx-bp-chips">
{stages.map((s) => (
<Button variant="minimal" key={s.id} className={`gx-bp-chip${stage === s.id ? " gx-on" : ""}`} style={{ borderColor: s.color }} aria-label={s.name} title={s.name} aria-pressed={stage === s.id} onClick={() => setStage(stage === s.id ? undefined : s.id)}>
						<span className="gx-bp-diamond" style={{ background: s.color }} />
</Button>
))}
</ButtonGroup>
<span className="gx-toolbar-spacer" />
<Popover
minimal
placement="bottom-end"
{...sortDismissal.popover}
content={
<Menu {...sortDismissal.menu}>
{(
[
["priority", "Priority"],
["title", "Title"],
["stage", "Stage"],
["id", "Card number"],
] as const
).map(([id, label]) => (
<MenuItem key={id} role="menuitemradio" aria-checked={sort === id} text={label} icon={sort === id ? "tick" : "blank"} onClick={() => setSort(id)} />
))}
</Menu>
}
>
<Button variant="minimal" ref={sortDismissal.trigger} className="gx-bp-icon" aria-label="Sort cards">
<IconFor name="sort" size={14} />
</Button>
</Popover>
			</div>
			<Button variant="minimal" className="gx-bp-suggest" disabled={boardLoading || boardError} onClick={() => navigate(workbenchPath)}>
				<IconFor name="column-layout" size={16} />
				Open in Workbench
				<span className="gx-toolbar-spacer" />
				<IconFor name="arrow-right" size={16} />
			</Button>
			<div className="gx-bp-cards">
				{(boardError || typeError) && <div role="alert">{boardError ? "Could not load board." : "Could not load object types."} <Button variant="minimal" text="Retry" onClick={() => { if (boardError) setBoardRetry((value) => value + 1); if (typeError) setTypeRetry((value) => value + 1); searchInput.current?.focus(); }} /></div>}
				{boardLoading && <output className="gx-pad">{board ? "Refreshing board" : "Loading board"}</output>}
				{typeLoading && <output className="gx-pad">Loading object types</output>}
				{!boardLoading && !boardError && board && !cards.length && (
					<div className="gx-pad gx-faint">
						{filteredEmpty ? "No cards match the current filters." : "No cards in this board."}
						{filteredEmpty && <Button variant="minimal" text="Clear filters" onClick={() => { setStage(undefined); setQuery(""); setOpenOnly(false); searchInput.current?.focus(); }} />}
					</div>
				)}
				{cards.map((c) => {
					const type = types.find((t) => t.apiName === c.type);
					const s = stages.find((x) => x.id === c.stage);
					const assignee = person(c.assignee)?.displayName ?? c.assignee;
					const openSteps = c.checks.filter((x) => !x).length;
					const stepsLabel = `${openSteps} open ${openSteps === 1 ? "step" : "steps"}`;
					const subtitle = [type?.displayName, openSteps ? stepsLabel : undefined].filter(Boolean).join(" • ");
					return (
						<Button variant="minimal"
							type="button"
							key={c.id}
							className={`gx-bp-card${active === c.id ? " gx-on" : ""}`}
							aria-pressed={active === c.id}
							onClick={() => {
								setActive(c.id);
								onPick(c);
							}}
						>
							<span className="gx-bp-cardicon">
								<IconFor name="locate" size={14} />
							</span>
							<span className="gx-bp-card-body">
								<span className="gx-bp-card-heading">
									<span className="gx-bp-card-title" title={`#${c.id} / ${c.title}`}>
										<span className="gx-wb-id">#{c.id}</span> / <b>{c.title}</b>
									</span>
									<span className="gx-bp-p">P{c.priority}</span>
								</span>
								<span className="gx-bp-card-sub" title={subtitle}>
									{type?.displayName}
									{openSteps > 0 && (
										<>
											{type?.displayName && " • "}<IconFor name="warning-sign" size={12} /> {stepsLabel}
										</>
									)}
								</span>
								<span className="gx-bp-card-foot">
									<span className="gx-bp-assignee" title={assignee || undefined}>{assignee}</span>
									<span className="gx-bp-diamond" style={{ background: s?.color }} />
									<span>{s?.name}</span>
									<span className="gx-toolbar-spacer" />
									<span className="gx-bp-mark">{type?.apiName}</span>
								</span>
							</span>
						</Button>
					);
				})}
			</div>
		</aside>
	);
};

export type TrackCardProps = {
	name: string;
	type: string;
	properties: readonly { label: string; value: string }[];
	updatedAt?: string;
	stale?: boolean;
	selected?: boolean;
	actions?: ReactNode;
};

const trackTime = new Intl.DateTimeFormat("en-GB", {
	day: "numeric",
	month: "short",
	year: "numeric",
	hour: "2-digit",
	minute: "2-digit",
	second: "2-digit",
	timeZone: "UTC",
	timeZoneName: "short",
});

const ClippedText = ({ as, id, className, text }: { as: "h3" | "div"; id?: string; className: string; text: string }) => {
	const [element, setElement] = useState<HTMLElement | null>(null);
	const [clipped, setClipped] = useState(false);
	useEffect(() => {
		if (!element || !text) return;
		const measure = () => setClipped(element.scrollWidth > element.clientWidth + 1);
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(element);
		if (element.parentElement) observer.observe(element.parentElement);
		void document.fonts?.ready?.then(measure);
		return () => observer.disconnect();
	}, [element, text]);
	const [shown, setShown] = useState(false);
	const Tag = as;
	return <Tooltip content={text} placement="top" isOpen={clipped && shown} targetTagName="div" className="gx-track-card-clip">
		<Tag ref={setElement as never} id={id} className={className || undefined} title={clipped ? undefined : text} tabIndex={clipped ? 0 : -1} onFocus={() => setShown(true)} onBlur={() => setShown(false)} onMouseEnter={() => setShown(true)} onMouseLeave={(event) => setShown(event.currentTarget === document.activeElement)} onKeyDown={(event) => {
			if (event.key !== "Escape" || !shown || !clipped || event.nativeEvent.isComposing) return;
			event.preventDefault();
			event.stopPropagation();
			setShown(false);
		}}>{text}</Tag>
	</Tooltip>;
};

export const TrackCard = ({ name, type, properties, updatedAt, stale, selected, actions }: TrackCardProps) => {
	const id = useId();
	const date = updatedAt ? new Date(updatedAt) : undefined;
	const timestamp = date && Number.isFinite(date.getTime()) ? date : undefined;
	const isStale = stale || !timestamp;
	return (
		<article className={`gx-track-card${selected ? " gx-track-card-selected" : ""}`} aria-labelledby={id}>
			<header className="gx-track-card-heading">
				<span className="gx-track-card-icon" aria-hidden="true">
					<IconFor name="map-marker" size={16} />
				</span>
				<div className="gx-track-card-identity">
					<ClippedText as="h3" id={id} className="" text={name} />
					<ClippedText as="div" className="gx-track-card-type" text={type} />
				</div>
				<span className={`gx-track-card-status${isStale ? " gx-track-card-stale" : ""}`}>{isStale ? "Stale" : "Live"}</span>
			</header>
			{properties.length > 0 && (
				<dl className="gx-track-card-properties">
					{properties.map(({ label, value }) => (
						<div key={label}>
							<dt>{label}</dt>
							<dd>{value}</dd>
						</div>
					))}
				</dl>
			)}
			<div className="gx-track-card-updated">
				<IconFor name="time" size={12} />
				{timestamp ? (
					<span>
						Updated <time dateTime={timestamp.toISOString()}>{trackTime.format(timestamp)}</time>
					</span>
				) : (
					<span>No update time</span>
				)}
			</div>
			{actions != null && <footer className="gx-track-card-actions">{actions}</footer>}
		</article>
	);
};
