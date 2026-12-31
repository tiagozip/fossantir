import { Button, ButtonGroup, Card as BpCard, ContextMenuPopover, InputGroup, Menu, MenuItem, NonIdealState, OverlayToaster, Popover, PortalProvider, Spinner, Tab, Tabs, Tag } from "@blueprintjs/core";
import type { IconName } from "@blueprintjs/icons";
import "./workbench-reorder.css";
import "./workbench-portal.css";
import { type DragEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent, type ReactElement, useLayoutEffect, useEffect, useMemo, useRef, useState } from "react";
import { getObject, linkTypes, listObjects, type Obj, type ObjectType, objectTypes, type Saved, saved, titleOf } from "./api";
import { allLinkedObjects } from "./graph-linked-pages";
import { ObjectSearch } from "./object-search";
import { PropertyList } from "./property-list";
import { focusTitle, useArtifactFile } from "./files";
import { moveBoardFocus } from "./board-keys";
import { focusFirstItem, useMenuExit, useMenuKeys } from "./menu-exit";
import { popoverModifiers } from "./workbench-popover";
import { useWorkbenchSave } from "./workbench-save";
import { defaultProfile, readBoardProfile, remapChecks, stepLabels, type BoardProfile, type PropertySelection } from "./workbench-profile";
import { WorkbenchProfileEditor } from "./workbench-profile-editor";
import { type ActivityChange, type ActivityEvent, recordActivity } from "./workbench-activity";
import { ActivityLog } from "./workbench-activity-log";
import { legibleGlyphColor } from "./workbench-ink";
import { WorkbenchTooltip } from "./workbench-tooltip";
import { useSlideTriggerKeys } from "./slides-trigger-keys";
import { formatValue, humanize, IconFor, navigate, sendTo, UserPicker, useArtifactTitle, useCommands, usePeople, visualOf } from "./ui";
import { readOnly } from "./public-mode";
import { useGothamSettings } from "./settings";

export const stages = [
	{ id: "intake", name: "Intake", color: "#BDADFF" },
	{ id: "triage", name: "Triage", color: "#FBB360" },
	{ id: "progress", name: "In progress", color: "#D1F26D" },
	{ id: "review", name: "Review", color: "#E76A6E" },
	{ id: "done", name: "Done", color: "#72CA9B" },
];

export const steps = stepLabels;

export type Card = { archived?: boolean; starred?: boolean; id: string; type: string; pk: string; title: string; stage: string; priority: number; checks: boolean[]; assignee: string; created: string; log: { at: string; text: string; by?: string; event?: string }[]; events?: ActivityEvent[] };
export type Board = { name: string; cards: Card[]; cardOrder?: string[]; profile?: unknown };

let workbenchToaster: ReturnType<typeof OverlayToaster.createAsync> | undefined;
const showToast = async (props: Parameters<Awaited<ReturnType<typeof OverlayToaster.createAsync>>["show"]>[0], key?: string) => {
	workbenchToaster ??= OverlayToaster.createAsync({ position: "top" });
	(await workbenchToaster).show(props, key);
};
const copyText = async (text: string, current: () => boolean) => {
	try {
		if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
		await navigator.clipboard.writeText(text);
	} catch {
		if (!current()) return;
		workbenchToaster ??= OverlayToaster.createAsync({ position: "top" });
		const toaster = await workbenchToaster;
		if (current()) toaster.show({ message: "Could not copy to the clipboard", intent: "danger", timeout: 3500 });
	}
};

const placeholderAssignees = new Set(["GR", "AV", "MK", "TS"]);
const seedTypes = ["inv_people", "inv_organizations", "inv_events"];

export const seedBoard = async (strict = false): Promise<Board> => {
	const availableTypes = strict ? await objectTypes() : undefined;
	const sources = availableTypes ? seedTypes.filter((name) => availableTypes.some((type) => type.apiName === name)) : seedTypes;
	const lists = await Promise.all(sources.map(async (type) => {
		const data = listObjects(type, 100).then((response) => response.data);
		return strict ? data : data.catch(() => [] as Obj[]);
	}));
	const types = availableTypes ?? await objectTypes();
	const objs = lists.flat();
	const now = Date.now();
	const cards = objs.map((o, i) => {
		const stage = stages[i % 4].id;
		const done = stage === "intake" ? 0 : stage === "triage" ? 1 : stage === "progress" ? 2 : 3;
		return {
			id: (0x4321 + i * 7).toString(16),
			type: o.__apiName,
			pk: String(o.__primaryKey),
			title: titleOf(o, types.find((t) => t.apiName === o.__apiName)),
			stage,
			priority: (i % 3) + 1,
			checks: steps.map((_, s) => s < done),
			assignee: "",
			created: new Date(now - i * 3_600_000).toISOString(),
			log: [{ at: new Date(now - i * 3_600_000).toISOString(), text: "Created" }],
		};
	});
	return { name: "Investigations collection", cards };
};

const Tip = ({ label, disabled, children }: { label: string; disabled?: boolean; children: (props: Record<string, unknown>) => ReactElement }) => (
	<WorkbenchTooltip content={label} compact placement="bottom" hoverOpenDelay={400} openOnTargetFocus={false} disabled={disabled} renderTarget={({ isOpen: _open, ...props }) => children(props)} />
);

const Diamond = ({ color, size = 10 }: { color: string; size?: number }) => <span className="gx-wb-diamond" style={{ background: color, width: size, height: size }} />;

const pipKeys = ["first", "second", "third"];
const Pips = ({ checks }: { checks: boolean[] }) => (
	<span className="gx-wb-pips" role="img" aria-label={`${checks.filter(Boolean).length} of ${checks.length} steps done`}>
		{checks.slice(0, 3).map((c, i) => (
			<span key={pipKeys[i]} className={c ? "gx-on" : ""} />
		))}
	</span>
);

const CardIcon = ({ type, size = 30 }: { type?: ObjectType; size?: number }) => {
	const v = visualOf(type?.apiName, type);
	return (
		<span className="gx-wb-cardicon" style={{ width: size, height: size, color: legibleGlyphColor(v.color) }}>
			<IconFor name={v.icon as IconName} size={14} />
		</span>
	);
};

export const BoardCard = ({ card, type, active, dragging, onDragStart, onDragEnd, onClick, onContextMenu, insertion }: { card: Card; type?: ObjectType; active: boolean; dragging?: boolean; onDragStart?: () => void; onDragEnd?: () => void; onClick: () => void; onContextMenu?: (event: MouseEvent) => void; insertion?: "before" | "after" }) => (
	<Button
		variant="minimal"
		className={`gx-wb-card${active ? " gx-on" : ""}${dragging ? " gx-dragging" : ""}${insertion ? ` gx-insert-${insertion}` : ""}`}
		data-card-id={card.id}
		aria-pressed={active}
		draggable={!!onDragStart}
		onDragStart={(e) => {
			e.dataTransfer.effectAllowed = "move";
			e.dataTransfer.setData("text/plain", card.id);
			onDragStart?.();
		}}
		onDragEnd={onDragEnd}
		onClick={onClick}
		onContextMenu={onContextMenu}
	>
		<CardIcon type={type} />
		<span className="gx-wb-card-body">
			<span className="gx-wb-card-title">
				<span className="gx-wb-id">#{card.id}</span>
				<span className="gx-wb-slash">/</span>
				<span className="gx-wb-name" title={card.title}>{card.title}</span>
			</span>
			<Pips checks={card.checks} />
		</span>
		<span className="gx-wb-mark" title={type?.displayName ?? card.type}>{type?.displayName ?? card.type}</span>
	</Button>
);

const WorkbenchBoard = () => {
	const stageNames = useGothamSettings()?.defaults.workbenchStages;
	const shownStages = stages.map((s, i) => ({ ...s, name: stageNames?.[i] ?? s.name }));
	const [types, setTypes] = useState<ObjectType[]>([]);
	const [doc, setDoc] = useState<Saved>();
	const [board, setBoard] = useState<Board>();
	const boardRef = useRef(board);
	boardRef.current = board;
	const [loadFailed, setLoadFailed] = useState(false);
	const [pendingBoard, setPendingBoard] = useState<string>();
	const [boardAttempt, setBoardAttempt] = useState(0);
	const [selected, setSelected] = useState<string>();
	const [query, setQuery] = useState("");
	const searchInput = useRef<HTMLInputElement>(null);
	const boardSave = useWorkbenchSave(doc?.id, () => searchInput.current?.focus());
	const [sort, setSort] = useState<"manual" | "created" | "title">("manual");
	const [collapsedStages, setCollapsedStages] = useState<string[]>([]);
	const stageToFocus = useRef<string>();
	const toggleStage = (id: string) => {
		stageToFocus.current = id;
		setCollapsedStages((stages) => (stages.includes(id) ? stages.filter((stage) => stage !== id) : [...stages, id]));
	};
	useLayoutEffect(() => {
		const id = stageToFocus.current;
		if (!id) return;
		stageToFocus.current = undefined;
		document.querySelector<HTMLElement>(`[data-stage-toggle="${id}"]`)?.focus();
	});
	const [collapsedGroups, setCollapsedGroups] = useState<string[]>([]);
	const requirementKeys = useSlideTriggerKeys<HTMLOListElement>(true);
	const [tab, setTab] = useState<string>();
	const [editingProfile, setEditingProfile] = useState(false);
	const configuredProfile = useMemo(() => readBoardProfile(board?.profile), [board?.profile]);
	const unsupportedProfile = board?.profile !== undefined && !configuredProfile;
	const profile = configuredProfile ?? defaultProfile;
	const selectedTab = profile.tabs.find((panel) => panel.id === tab) ?? profile.tabs[0];
	const activityTab = profile.tabs.find((panel) => panel.kind === "activity");
	const [view, setView] = useState<"board" | "list">("board");
	const [reverse, setReverse] = useState(false);
	const [groupBy, setGroupBy] = useState<"priority" | "assignee" | "type">("priority");
	const [priorities, setPriorities] = useState<number[]>([]);
	const [adding, setAdding] = useState(false);
	const addedCardToFocus = useRef<string>();
	const focusAddedCard = () => {
		const id = addedCardToFocus.current;
		if (!id) return;
		const active = document.activeElement;
		if (active instanceof HTMLElement && active !== document.body && !active.closest(".bp6-portal") && active.getAttribute("aria-label") !== "Add card") {
			addedCardToFocus.current = undefined;
			return;
		}
		const target = [...document.querySelectorAll<HTMLElement>("[data-card-id]")].find((node) => node.dataset.cardId === id);
		(target ?? searchInput.current)?.focus();
		addedCardToFocus.current = undefined;
	};

	const [moveMenuCard, setMoveMenuCard] = useState<string>();
	const [dragging, setDragging] = useState<string>();
	const [dropTarget, setDropTarget] = useState<string>();
	const [insertion, setInsertion] = useState<{ id: string; after: boolean }>();
	const insertionAt = (event: DragEvent<HTMLElement>) => {
		const targets = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-card-id]")].filter((node) => node.dataset.cardId !== dragging);
		const target = targets.find((node) => event.clientY < node.getBoundingClientRect().bottom) ?? targets.at(-1);
		const id = target?.dataset.cardId;
		if (!target || !id) return;
		const { top, height } = target.getBoundingClientRect();
		return { id, after: event.clientY >= top + height / 2 };
	};
	const menuOrigin = useRef<HTMLElement>(undefined);
	const [menu, setMenu] = useState<{ left: number; top: number; card: Card }>();
	const openMenu = (event: MouseEvent, card: Card) => {
		event.preventDefault();
		setSelected(card.id);
		if (readOnly) return;
		menuOrigin.current = event.currentTarget as HTMLElement;
		setMenu({ left: event.clientX, top: event.clientY, card });
	};
	useMenuKeys(!!menu, () => document.querySelector<HTMLElement>(".gx-wb-cardmenu"));
	const closeMenu = () => {
		setMenu(undefined);
		const origin = menuOrigin.current;
		if (origin?.isConnected) origin.focus();
	};
	const [linkFilter, setLinkFilter] = useState<{ card: Card; status: "loading" | "error" | "ready"; keys: string[]; retried?: boolean }>();
	const filterToLinked = (source: Card, retried = false, keyboard = false) => {
		const request = { card: source, status: "loading" as const, keys: [], retried: retried || keyboard };
		setLinkFilter(request);
		loadLinks(source.type, source.pk).then(
			(links) => setLinkFilter((current) => (current === request ? { ...current, status: "ready", keys: links.flatMap((l) => l.objs.map((o) => `${o.__apiName}/${o.__primaryKey}`)) } : current)),
			() => setLinkFilter((current) => (current === request ? { ...current, status: "error" } : current)),
		);
	};
	const copyGeneration = useRef(0);
	const copyTitle = (source: Card) => {
		const generation = ++copyGeneration.current;
		void copyText(source.title, () => generation === copyGeneration.current);
	};
	const copyProperties = async (source: Card) => {
		const generation = ++copyGeneration.current;
		const obj = await getObject(source.type, source.pk).catch(() => undefined);
		if (generation !== copyGeneration.current) return;
		if (!obj) {
			await showToast({ message: "Could not load properties to copy", intent: "danger", timeout: 3500 });
			return;
		}
		const type = types.find((t) => t.apiName === source.type);
		const lines = Object.entries(obj)
			.filter(([key]) => !key.startsWith("__"))
			.map(([key, value]) => `${type?.properties[key]?.displayName ?? humanize(key)}: ${formatValue(value)}`);
		await copyText([source.title, ...lines].join("\n"), () => generation === copyGeneration.current);
	};
	useLayoutEffect(() => {
		if (!linkFilter?.retried || linkFilter.status !== "ready") return;
		const active = document.activeElement;
		if (active && active !== document.body && !active.closest(".gx-wb-cardmenu")) return;
		document.querySelector<HTMLElement>('[aria-label="Clear linked filter"]')?.focus();
	}, [linkFilter]);
	const menuExit = useMenuExit();
	const sortMenuExit = menuExit("sort");
	const addMenuExit = menuExit("add");
	const saveTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
	useArtifactTitle(board?.name ?? "Workbench");

	const openBoard = (item: Saved) => {
		copyGeneration.current++;
		setSelected(undefined);
		setTab(undefined);
		setEditingProfile(false);
		setLinkFilter(undefined);
		setAdding(false);
		setMenu(undefined);
		setMoveMenuCard(undefined);
		setDragging(undefined);
		setDropTarget(undefined);
		setInsertion(undefined);
		setPendingBoard(undefined);
		setLoadFailed(false);
		setDoc(item);
		const source = boardSave.source(item);
		const cards = ((source.cards as Partial<Card>[]) ?? []).map((raw) => {
			const c: Card = { type: "", pk: "", title: "", stage: "", priority: 2, assignee: "", created: "", ...raw, id: String(raw.id), checks: Array.isArray(raw.checks) ? raw.checks : [], log: Array.isArray(raw.log) ? raw.log : [] };
			return placeholderAssignees.has(c.assignee) ? { ...c, assignee: "" } : c;
		});
		const params = new URLSearchParams(location.search);
		const requestedCard = params.get("board") === item.id ? params.get("card") : null;
		if (requestedCard && cards.some((c) => c.id === requestedCard && !c.archived)) setSelected(requestedCard);
		setBoard({ name: String(source.name), cardOrder: source.cardOrder as string[] | undefined, profile: source.profile, cards });
	};

	useEffect(() => {
		objectTypes().then(setTypes, () => undefined);
	}, []);

	useEffect(() => {
		if (new URLSearchParams(location.search).get("board")) return;
		let current = true;
		const cancel = () => { if (new URLSearchParams(location.search).get("board")) current = false; };
		addEventListener("popstate", cancel);
		saved
			.list("boards")
			.then(async (list) => {
				if (!current) return;
				const first = list[0];
				if (first) {
					openBoard(first);
					return;
				}
				const fresh = document.body.dataset.demo === "1" ? await seedBoard(true) : { name: "Investigations collection", cards: [] };
				if (!current) return;
				const created = await saved.create("boards", fresh);
				if (current) openBoard(created);
			})
			.catch(() => { if (current) setLoadFailed(true); });
		return () => {
			current = false;
			removeEventListener("popstate", cancel);
		};
	}, [boardAttempt]);

	const currentDocId = useRef(doc?.id);
	currentDocId.current = doc?.id;
	const editGeneration = useRef(0);
	const update = (fn: (b: Board) => Board) => {
		if (!readOnly) editGeneration.current++;
		setBoard((b) => {
			if (!b || readOnly) return b;
			const next = fn(b);
			if (!doc) return next;
			boardSave.remember(doc.id, next);
			clearTimeout(saveTimers.current.get(doc.id));
			saveTimers.current.set(doc.id, setTimeout(() => {
				saveTimers.current.delete(doc.id);
				void boardSave.persist(doc.id, next);
			}, 400));
			return next;
		});
	};

	const saveBoard = (id: string, data: Board) => {
		clearTimeout(saveTimers.current.get(id));
		saveTimers.current.delete(id);
		boardSave.remember(id, data);
		return boardSave.persist(id, data);
	};

	const creatingBoard = useRef(false);
	const navigationGeneration = useRef(0);
	useEffect(() => {
		const changed = () => { navigationGeneration.current++; };
		addEventListener("popstate", changed);
		return () => removeEventListener("popstate", changed);
	}, []);
	const newBoard = async () => {
		if (readOnly || creatingBoard.current) return;
		creatingBoard.current = true;
		const originBoard = new URLSearchParams(location.search).get("board");
		const originGeneration = navigationGeneration.current;
		const originEditGeneration = editGeneration.current;
		try {
			if (doc && board && !(await saveBoard(doc.id, board))) return;
			if (navigationGeneration.current !== originGeneration || editGeneration.current !== originEditGeneration || new URLSearchParams(location.search).get("board") !== originBoard) return;
			const created = await saved.create("boards", { name: "Untitled board", cards: [] });
			if (navigationGeneration.current !== originGeneration || editGeneration.current !== originEditGeneration || new URLSearchParams(location.search).get("board") !== originBoard) return;
			if (workbenchToaster) (await workbenchToaster).dismiss("create-board-error");
			if (navigationGeneration.current !== originGeneration || editGeneration.current !== originEditGeneration || new URLSearchParams(location.search).get("board") !== originBoard) return;
			setQuery("");
			setPriorities([]);
			openBoard(created);
			focusTitle();
		} catch {
			if (navigationGeneration.current === originGeneration && new URLSearchParams(location.search).get("board") === originBoard) void showToast({ message: "Could not create board", intent: "danger", timeout: 3500 }, "create-board-error");
		} finally {
			creatingBoard.current = false;
		}
	};
	const addCard = (obj: Obj) => {
		const existing = board?.cards.find((c) => !c.archived && c.type === obj.__apiName && String(c.pk) === String(obj.__primaryKey));
		if (existing) {
			addedCardToFocus.current = existing.id;
			if (!adding) requestAnimationFrame(focusAddedCard);
			setSelected(existing.id);
			setAdding(false);
			return;
		}
		const at = new Date().toISOString();
		const id = crypto.randomUUID().slice(0, 6);
		const fresh: Card = { id, type: obj.__apiName, pk: String(obj.__primaryKey), title: titleOf(obj, types.find((t) => t.apiName === obj.__apiName)), stage: shownStages[0].id, priority: 2, checks: profile.checklist.map(() => false), assignee: "", created: at, log: [{ at, text: "Created" }] };
		update((b) => ({ ...b, cards: [...b.cards, fresh] }));
		addedCardToFocus.current = id;
		if (!adding) requestAnimationFrame(focusAddedCard);
		setSelected(id);
		setAdding(false);
	};
	const applyProfile = (value: BoardProfile) => {
		update((b) => {
			const previous = readBoardProfile(b.profile);
			if (b.profile !== undefined && !previous) return b;
			return { ...b, profile: value, cards: b.cards.map((c) => ({ ...c, checks: remapChecks(c.checks, (previous ?? defaultProfile).checklist, value.checklist) })) };
		});
		if (!value.tabs.some((panel) => panel.id === selectedTab.id)) setTab(value.tabs[0].id);
		setEditingProfile(false);
	};
	useCommands({ new: () => void newBoard(), save: () => !readOnly && doc && board && void saveBoard(doc.id, board), "configure-board-profile": () => { if (!readOnly && board && doc && !pendingBoard && !loadFailed) setEditingProfile(true); } });

	const { reload } = useArtifactFile("boards", doc?.id, openBoard, (name) => update((b) => ({ ...b, name })), () => {
		setSelected(undefined);
		setLoadFailed(true);
	});

	const historySelection = useRef({ board: new URLSearchParams(location.search).get("board"), card: new URLSearchParams(location.search).get("card") });
	useEffect(() => {
		const params = new URLSearchParams(location.search);
		if (doc?.id && params.get("board") === doc.id) historySelection.current = { board: doc.id, card: params.get("card") };
	}, [doc?.id]);
	useEffect(() => {
		const showRequestedBoardLoading = () => {
			const params = new URLSearchParams(location.search);
			const requested = params.get("board");
			const requestedCard = params.get("card");
			const previous = historySelection.current;
			historySelection.current = { board: requested, card: requestedCard };
			if (!requested) {
				if (doc?.id || !previous.board) return;
				setPendingBoard(undefined);
				setLoadFailed(false);
				setBoardAttempt((attempt) => attempt + 1);
				return;
			}
			setPendingBoard(requested === doc?.id ? undefined : requested);
			if (requested !== doc?.id) { copyGeneration.current++; setSelected(undefined); setEditingProfile(false); setAdding(false); setMenu(undefined); setMoveMenuCard(undefined); setDragging(undefined); setDropTarget(undefined); setInsertion(undefined); setLinkFilter(undefined); }
			else if (previous.board !== requested || previous.card !== requestedCard) {
				setMenu(undefined);
				setMoveMenuCard(undefined);
				setSelected(requestedCard && boardRef.current?.cards.some((c) => c.id === requestedCard && !c.archived) ? requestedCard : undefined);
			}
			setLoadFailed(false);
		};
		addEventListener("popstate", showRequestedBoardLoading);
		return () => removeEventListener("popstate", showRequestedBoardLoading);
	}, [doc?.id]);

	const closeDetails = (id: string) => {
		const target = [...document.querySelectorAll<HTMLElement>(view === "board" ? ".gx-wb-card[data-card-id]" : ".gx-wb-list tbody tr[data-card-id]")].find((node) => node.dataset.cardId === id);
		(target ?? searchInput.current)?.focus();
		setSelected(undefined);
	};

	useEffect(() => {
		if (!selected) return;
		const close = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
			const target = event.target as HTMLElement | null;
			if (target?.closest("input, textarea, select, [contenteditable=true]")) return;
			if (document.querySelector(".bp6-overlay-open, .bp6-popover")) return;
			closeDetails(selected);
		};
		addEventListener("keydown", close);
		return () => removeEventListener("keydown", close);
	}, [selected, view]);

	useEffect(() => {
		const find = (event: KeyboardEvent) => {
			if (event.isComposing || event.keyCode === 229 || event.key.toLowerCase() !== "f" || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.defaultPrevented) return;
			const input = searchInput.current;
			if (!input) return;
			if (document.querySelector(".bp6-overlay-open:not(:has(.bp6-tooltip)), .bp6-popover:not(.bp6-tooltip), [role=dialog]")) return;
			event.preventDefault();
			input.focus();
			input.select();
		};
		addEventListener("keydown", find);
		return () => removeEventListener("keydown", find);
	}, []);

	const card = board?.cards.find((c) => c.id === selected);
	const find = usePeople([...(board?.cards ?? []).map((c) => c.assignee), ...(card?.log ?? []).map((e) => e.by), ...(card?.events ?? []).flatMap((e) => [e.by, ...e.changes.flatMap((change) => (change.field === "assignee" ? [change.from, change.to] : [])).filter((v): v is string => typeof v === "string" && !!v)])]);
	const nameOf = (key?: string) => (key ? (find(key)?.displayName ?? key) : "");
	const typeOf = (name: string) => types.find((t) => t.apiName === name);

	const objectKey = card && JSON.stringify([card.type, card.pk]);

	const needle = query.trim().toLowerCase();
	const visible = useMemo(() => {
		const ranks = new Map([...new Set([...(board?.cardOrder ?? []), ...(board?.cards ?? []).map((c) => c.id)])].map((id, index) => [id, index]));
		return (board?.cards ?? [])
				.filter((c) => !c.archived && (!linkFilter || (c.id !== linkFilter.card.id && linkFilter.keys.includes(`${c.type}/${c.pk}`))) && (!priorities.length || priorities.includes(c.priority)) && (!needle || `${c.id} ${c.title}`.toLowerCase().includes(needle)))
				.sort((a, b) => {
					if (sort === "manual" && board?.cardOrder?.length) return (reverse ? -1 : 1) * ((ranks.get(a.id) ?? ranks.size) - (ranks.get(b.id) ?? ranks.size));
					return (reverse ? -1 : 1) * (sort === "title" ? a.title.localeCompare(b.title) : b.created.localeCompare(a.created));
				});
	}, [board, needle, sort, reverse, priorities, linkFilter]);

	const patch = (id: string, fn: (c: Card) => Card) => update((b) => ({ ...b, cards: b.cards.map((c) => (c.id === id ? fn(c) : c)) }));
	const stageChange = (from: string, to: string, automatic = false): ActivityChange => ({ field: "stage", from, to, fromLabel: shownStages.find((s) => s.id === from)?.name ?? from, toLabel: shownStages.find((s) => s.id === to)?.name ?? to, ...(automatic ? { automatic } : {}) });
	const assigneeChange = (from: string, to: string, label?: string): ActivityChange => ({ field: "assignee", from: from || null, to: to || null, ...(from ? { fromLabel: nameOf(from) } : {}), ...(to ? { toLabel: label ?? nameOf(to) } : {}) });
	const moveTo = (id: string, stage: string) => {
		if (board?.cards.find((c) => c.id === id)?.stage === stage) return;
		patch(id, (c) => ({ ...recordActivity(c, "move", [stageChange(c.stage, stage)]), stage }));
	};
	const moveMany = (ids: string[], stage: string) => {
		const at = new Date().toISOString();
		update((b) => ({ ...b, cards: b.cards.map((c) => (ids.includes(c.id) && c.stage !== stage ? { ...recordActivity(c, "move", [stageChange(c.stage, stage)], at), stage } : c)) }));
	};
	const dropOnGroup = (source: Card, stage: string, peer: Card) => {
		const priority = groupBy === "priority" && source.priority !== peer.priority;
		const assignee = !priority && groupBy === "assignee" && source.assignee !== peer.assignee;
		if (source.stage === stage && !priority && !assignee) return;
		patch(source.id, (c) => {
			const changes: ActivityChange[] = [];
			if (c.stage !== stage) changes.push(stageChange(c.stage, stage));
			if (priority) changes.push({ field: "priority", from: c.priority, to: peer.priority });
			if (assignee) changes.push(assigneeChange(c.assignee, peer.assignee));
			const action = c.stage !== stage ? "move" : priority ? "priority" : "assignment";
			return { ...recordActivity(c, action, changes), stage, ...(priority ? { priority: peer.priority } : {}), ...(assignee ? { assignee: peer.assignee } : {}) };
		});
	};
	const toggleCheck = (id: string, i: number) =>
		patch(id, (c) => {
			const requirement = profile.checklist[i];
			if (unsupportedProfile || !requirement) return c;
			const checks = profile.checklist.map((_, j) => j === i ? !c.checks[j] : c.checks[j] === true);
			const defaultIndex = defaultProfile.checklist.findIndex((step) => step.id === requirement.id);
			const changes: ActivityChange[] = [{ field: "requirement", key: defaultIndex < 0 ? requirement.id : String(defaultIndex), label: requirement.label, from: !!c.checks[i], to: checks[i] }];
			const at = shownStages.findIndex((s) => s.id === c.stage);
			const advance = checks.every(Boolean) && at < shownStages.length - 1;
			if (advance) changes.push(stageChange(c.stage, shownStages[at + 1].id, true));
			return { ...recordActivity(c, "requirement", changes), checks, ...(advance ? { stage: shownStages[at + 1].id } : {}) };
		});

	const restoreCards = (ids: string[]) => {
		const current = boardRef.current?.cards ?? [];
		const active = new Set(current.filter((c) => !c.archived).map((c) => JSON.stringify([c.type, c.pk])));
		let restoring = 0;
		let skipped = 0;
		for (const c of current) {
			if (!ids.includes(c.id) || !c.archived) continue;
			const key = JSON.stringify([c.type, c.pk]);
			if (active.has(key)) { skipped++; continue; }
			active.add(key);
			restoring++;
		}
		if (skipped) void showToast({ message: ids.length === 1 ? "Card not restored: this object already has an active card" : `${restoring} ${restoring === 1 ? "card" : "cards"} restored, ${skipped} not restored because they already have active cards`, intent: "warning", timeout: 5000 });
		if (!restoring) return;
		const at = new Date().toISOString();
		update((b) => {
			const active = new Set(b.cards.filter((c) => !c.archived).map((c) => JSON.stringify([c.type, c.pk])));
			return { ...b, cards: b.cards.map((c) => {
				if (!ids.includes(c.id) || !c.archived) return c;
				const key = JSON.stringify([c.type, c.pk]);
				if (active.has(key)) return c;
				active.add(key);
				return { ...c, archived: false, log: [...c.log, { at, text: "Restored" }] };
			}) };
		});
	};
	const archiveMany = (ids: string[]) => {
		const at = new Date().toISOString();
		const docId = doc?.id;
		const archived = (board?.cards ?? []).filter((c) => ids.includes(c.id) && !c.archived).map((c) => c.id);
		update((b) => ({ ...b, cards: b.cards.map((c) => (ids.includes(c.id) && !c.archived ? { ...c, archived: true, log: [...c.log, { at, text: "Archived" }] } : c)) }));
		if (selected && ids.includes(selected)) setSelected(undefined);
		if (!archived.length) return;
		showToast({
			message: archived.length === 1 ? "Card archived" : `${archived.length} cards archived`,
			timeout: 8000,
			action: { text: "Undo", onClick: () => { if (currentDocId.current === docId) restoreCards(archived); } },
		});
	};
	const keepStageFocus = (stageId: string) => {
		const restore = () => {
			const active = document.activeElement;
			if (active && active !== document.body && !active.closest(".bp6-portal")) return;
			(document.querySelector<HTMLElement>(`[data-stage-options="${stageId}"]`) ?? searchInput.current)?.focus();
		};
		requestAnimationFrame(restore);
		setTimeout(restore, 400);
	};
	const archive = (id: string) => {
		const cards = [...document.querySelectorAll<HTMLElement>(view === "board" ? ".gx-wb-card[data-card-id]" : ".gx-wb-list tbody tr[data-card-id]")];
		const index = cards.findIndex((node) => node.dataset.cardId === id);
		const nextFocus = cards[index + 1] ?? cards[index - 1] ?? searchInput.current;
		archiveMany([id]);
		requestAnimationFrame(() => { if (!document.activeElement || document.activeElement === document.body) nextFocus?.focus(); });
	};
	const archiveFocused = (event: ReactKeyboardEvent<HTMLElement>) => {
		if (readOnly || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.defaultPrevented || (event.key !== "Delete" && event.key !== "Backspace") || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
		const target = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>("[data-card-id]") : null;
		if (!target || target !== event.target || !target.dataset.cardId) return false;
		event.preventDefault();
		if (!event.repeat) archive(target.dataset.cardId);
		return true;
	};
	const groupOf = (c: Card) => (groupBy === "priority" ? `Priority ${c.priority}` : groupBy === "assignee" ? (c.assignee ? `Assigned to ${nameOf(c.assignee)}` : "Unassigned") : (typeOf(c.type)?.pluralDisplayName ?? c.type));
	const asObjs = (cards: Card[]) => cards.map((c) => ({ __apiName: c.type, __primaryKey: c.pk }) as Obj);
	const groupLabels = { priority: "Priority", assignee: "Assignee", type: "Object type" };
	const reorder = (sourceId: string, targetId: string, after: boolean) => {
		const source = board?.cards.find((c) => c.id === sourceId);
		const target = board?.cards.find((c) => c.id === targetId);
		if (!source || !target || sourceId === targetId || source.stage !== target.stage || groupOf(source) !== groupOf(target)) return;
		const cards = board?.cards ?? [];
		const ranks = new Map([...new Set([...(board?.cardOrder ?? []), ...cards.map((c) => c.id)])].map((id, index) => [id, index]));
		const cardOrder = cards.filter((c) => c.id !== sourceId).sort((a, b) => {
			if (sort === "manual" && board?.cardOrder?.length) return (reverse ? -1 : 1) * ((ranks.get(a.id) ?? ranks.size) - (ranks.get(b.id) ?? ranks.size));
			return (reverse ? -1 : 1) * (sort === "title" ? a.title.localeCompare(b.title) : b.created.localeCompare(a.created));
		}).map((c) => c.id);
		cardOrder.splice(cardOrder.indexOf(targetId) + (after ? 1 : 0), 0, sourceId);
		setSort("manual");
		setReverse(false);
		update((b) => ({ ...b, cardOrder }));
	};

	if (!board || pendingBoard || loadFailed) {
		const retryBoard = () => {
			setLoadFailed(false);
			if (new URLSearchParams(location.search).has("board")) return reload();
			setBoardAttempt((attempt) => attempt + 1);
		};
		return (
			<div className="gx-wb">
				{loadFailed ? <DetailError title="Could not load board" retry={retryBoard} focusAction /> : <DetailLoading label="Loading board" />}
			</div>
		);
	}

	const linkBusy = linkFilter?.status === "loading" || linkFilter?.status === "error";
	const stageOf = card ? shownStages.find((s) => s.id === card.stage) : undefined;
	const nextStage = card ? shownStages[shownStages.findIndex((s) => s.id === card.stage) + 1] : undefined;

	return (
		<div className="gx-wb">
			{editingProfile && !readOnly && <WorkbenchProfileEditor profile={board.profile} types={types} onClose={() => setEditingProfile(false)} onApply={applyProfile} />}
			<div className="gx-wb-toolbar">
				{!readOnly && <Popover
					minimal
					placement="bottom-start"
					isOpen={adding}
					modifiers={popoverModifiers}
					{...addMenuExit}
					shouldReturnFocusOnClose={!addedCardToFocus.current}
					onClosed={() => { addMenuExit.onClosed(); focusAddedCard(); }}
					onInteraction={(open) => setAdding(open)}
					content={
						<div className="gx-wb-add">
							<ObjectSearch placeholder="Search objects to add" onPick={addCard} menuClassName="gx-wb-add-results" showFeedback />
							<Button variant="minimal" size="small" className="gx-wb-add-link" text="Browse in Object Explorer" onClick={() => navigate("/workspace/objectExplorer")} />
						</div>
					}
				>
					<Tip label="Add card">{(tip) => <Button {...tip} variant="minimal" className="gx-wb-tool" aria-label="Add card">
						<IconFor name="add" size={16} />
					</Button>}</Tip>
				</Popover>}
				{!readOnly && <Tip label="Archive selected card" disabled={!card}>{(tip) => <Button {...tip} variant="minimal" className="gx-wb-tool" aria-label="Archive selected card" disabled={!card} onClick={() => card && archive(card.id)}>
					<IconFor name="archive" size={16} />
				</Button>}</Tip>}
				{!readOnly && <InputGroup className="gx-wb-search" inputRef={searchInput} leftIcon="search" value={query} onValueChange={setQuery} placeholder="Search cards..." aria-label="Search cards" onKeyDown={(event) => { if (event.key !== "Escape" || !query || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return; event.preventDefault(); event.stopPropagation(); setQuery(""); }} />}
				<span className="gx-wb-label">Sort by</span>
				<Popover minimal modifiers={popoverModifiers} placement="bottom-start" {...sortMenuExit} content={<Menu>{board?.cardOrder?.length ? <MenuItem text="Custom order" onClick={() => setSort("manual")} /> : null}<MenuItem text="Time created" onClick={() => setSort("created")} /><MenuItem text="Title" onClick={() => setSort("title")} /></Menu>}>
					<Button variant="minimal" className="gx-wb-drop">
						{sort === "title" ? "Title" : sort === "manual" && board.cardOrder?.length ? "Custom order" : "Time created"}
						<IconFor name="caret-down" size={16} />
					</Button>
				</Popover>
				<Tip label="Reverse sort">{(tip) => <Button {...tip} variant="minimal" className={`gx-wb-tool${reverse ? " gx-on" : ""}`} aria-label="Reverse sort" aria-pressed={reverse} onClick={() => setReverse(!reverse)}>
						<IconFor name="sort" size={16} />
					</Button>}</Tip>
				<span className="gx-wb-sep" />
				<span className="gx-wb-label">Group by</span>
				<Popover
					minimal
					modifiers={popoverModifiers}
					placement="bottom-start"
					{...menuExit("group")}
					content={
						<Menu>
							{(["priority", "assignee", "type"] as const).map((g) => (
								<MenuItem key={g} text={groupLabels[g]} active={groupBy === g} onClick={() => setGroupBy(g)} />
							))}
						</Menu>
					}
				>
					<Button variant="minimal" className="gx-wb-drop">
						{groupLabels[groupBy]}
						<IconFor name="caret-down" size={16} />
					</Button>
				</Popover>
				<span className="gx-toolbar-spacer" />
				<span className="gx-wb-label">View</span>
				<ButtonGroup className="gx-wb-view">
					<Tip label="Board view">{(tip) => <Button {...tip} icon="column-layout" intent={view === "board" ? "primary" : "none"} aria-label="Board view" aria-pressed={view === "board"} onClick={() => setView("board")} />}</Tip>
					<Tip label="List view">{(tip) => <Button {...tip} icon="list" intent={view === "list" ? "primary" : "none"} aria-label="List view" aria-pressed={view === "list"} onClick={() => setView("list")} />}</Tip>
				</ButtonGroup>
				<span className="gx-wb-sep" />
				{linkFilter && (
					<Tag large round minimal className="gx-wb-linkchip" rightIcon={<Tip label="Clear linked filter">{(tip) => <Button {...tip} variant="minimal" size="small" icon="cross" aria-label="Clear linked filter" onClick={() => { setLinkFilter(undefined); searchInput.current?.focus(); }} />}</Tip>}>
						Linked to {linkFilter.card.title}
					</Tag>
				)}
				<Button variant="minimal" className="gx-wb-btn" onClick={() => sendTo("graph", asObjs(visible))}>
					Links
				</Button>
				<Popover
					minimal
					modifiers={popoverModifiers}
					placement="bottom-end"
					{...menuExit("priorityFilter")}
					content={
						<Menu>
							{[1, 2, 3, 4].map((p) => (
								<MenuItem key={p} text={`Priority ${p}`} icon={priorities.includes(p) ? "tick" : "blank"} shouldDismissPopover={false} onClick={() => setPriorities(priorities.includes(p) ? priorities.filter((x) => x !== p) : [...priorities, p])} />
							))}
							<MenuItem text="Show all" icon="blank" onClick={() => setPriorities([])} />
						</Menu>
					}
				>
					<Button variant="minimal" className={`gx-wb-btn gx-bordered${priorities.length ? " gx-on" : ""}`}>
						<IconFor name="properties" size={16} />
						{priorities.length ? `Priority ${priorities.join(", ")}` : "Priority"}
					</Button>
				</Popover>
				<Button variant="minimal" className="gx-wb-btn gx-bordered gx-wb-map" onClick={() => sendTo("gaia", asObjs(visible))}>
					<IconFor name="globe" size={16} />
					Map
				</Button>
			</div>
			{menu && (
				<ContextMenuPopover
					isOpen
					isDarkTheme
					targetOffset={menu}
					popoverClassName="gx-wb-cardmenu"
					onOpening={focusFirstItem}
					onClose={closeMenu}
					content={
						<Menu onKeyDownCapture={(event) => {
							if (event.key === "Escape" && (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) event.stopPropagation();
						}} onKeyDown={(event) => {
							if (event.key !== "Tab" || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
							event.preventDefault();
							closeMenu();
						}}>
							<MenuItem icon="clipboard" text="Copy title" onClick={() => copyTitle(menu.card)} />
							<MenuItem icon="properties" text="Copy properties" onClick={() => copyProperties(menu.card)} />
							<MenuItem icon="filter" text="Filter to linked objects" onClick={(event) => filterToLinked(menu.card, false, event.detail === 0)} />
							<MenuItem icon="column-layout" text="Move to" popoverProps={{ modifiers: popoverModifiers }}>
								{shownStages.map((stage) => <MenuItem key={stage.id} text={stage.name} textClassName="gx-wb-stage-menu-label" disabled={stage.id === menu.card.stage} onClick={() => moveTo(menu.card.id, stage.id)} />)}
							</MenuItem>
							<MenuItem icon="document" text="Open dossier" onClick={() => navigate(`/workspace/dossier?object=${menu.card.type}/${encodeURIComponent(menu.card.pk)}`)} />
							<MenuItem icon="graph" text="Add to graph" onClick={() => sendTo("graph", asObjs([menu.card]))} />
							<MenuItem icon="globe-network" text="Add to map" onClick={() => sendTo("gaia", asObjs([menu.card]))} />
							<MenuItem icon="archive" text="Archive card" onClick={() => archive(menu.card.id)} />
						</Menu>
					}
				/>
			)}
			{boardSave.failed && <div role="alert" className="gx-wb-save-error">Could not save board. Changes remain in this board. <Button size="small" text="Retry saving board" onClick={boardSave.retry} /></div>}
			<div className="gx-wb-body">
				{linkFilter?.status === "loading" && <DetailLoading label="Loading linked objects" />}
				{linkFilter?.status === "error" && <DetailError title="Could not load linked objects" retry={() => filterToLinked(linkFilter.card, true)} focusAction={linkFilter.retried} />}
				{!linkBusy && visible.length === 0 && (
					<NonIdealState
						icon={needle || priorities.length || linkFilter ? "search" : "column-layout"}
						title={linkFilter && !needle && !priorities.length ? "No linked cards" : needle || priorities.length ? "No matching cards" : "No cards"}
						description={needle || priorities.length || linkFilter ? undefined : "Cards track objects through intake, triage and review."}
						action={needle || priorities.length || linkFilter ? <Button text="Clear filters" onClick={() => { setQuery(""); setPriorities([]); setLinkFilter(undefined); searchInput.current?.focus(); }} /> : readOnly ? undefined : <Button icon="add" text="Add card" onClick={() => setAdding(true)} />}
					/>
				)}
				{!linkBusy && visible.length > 0 && view === "list" && (
					<div className="gx-wb-list">
						<table className="gx-wb-table">
							<thead>
								<tr>
									<th>Card</th>
									<th>Stage</th>
									<th>{groupLabels[groupBy]}</th>
									<th>Steps</th>
									<th>Created</th>
								</tr>
							</thead>
							<tbody>
								{visible.map((c) => {
									const st = shownStages.find((x) => x.id === c.stage);
									return (
										<tr
											key={c.id}
											tabIndex={0}
											data-card-id={c.id}
											className={c.id === selected ? "gx-on" : ""}
											onClick={() => setSelected(c.id)}
											onContextMenu={(event) => openMenu(event, c)}
											onKeyDown={(event) => {
												if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.defaultPrevented) return;
												if (archiveFocused(event)) return;
												if (event.key === "Enter" || event.key === " ") {
													event.preventDefault();
													setSelected(c.id);
													return;
												}
												if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
												event.preventDefault();
												const index = visible.findIndex((v) => v.id === c.id);
												const next = visible[index + (event.key === "ArrowDown" ? 1 : -1)];
												if (!next) return;
												(event.currentTarget.parentElement?.children[index + (event.key === "ArrowDown" ? 1 : -1)] as HTMLElement | undefined)?.focus();
											}}
										>
											<td>
												<span className="gx-wb-id">#{c.id}</span> / <b>{c.title}</b>
											</td>
											<td>
												<Diamond color={st?.color ?? "#fff"} size={8} /> {st?.name}
											</td>
											<td>{groupOf(c)}</td>
											<td>
												<Pips checks={c.checks} />
											</td>
											<td>{c.created.slice(0, 10)}</td>
										</tr>
									);
								})}
							</tbody>
						</table>
					</div>
				)}
				{!linkBusy && visible.length > 0 && view === "board" && <div className="gx-wb-columns" role="presentation" onKeyDown={(event) => { if (moveBoardFocus(event)) return; archiveFocused(event); }}>
					{shownStages.map((stage) => {
						const cards = visible.filter((c) => c.stage === stage.id);
						const folded = collapsedStages.includes(stage.id);
						return (
							<fieldset
								key={stage.id}
								aria-label={stage.name}
								className={`gx-wb-col${folded ? " gx-folded" : ""}${dropTarget === stage.id ? " gx-drop" : ""}`}
								onDragOver={(e) => {
									if (!dragging) return;
									e.preventDefault();
									setInsertion(undefined);
									setDropTarget(stage.id);
								}}
								onDragLeave={(e) => {
									if (e.currentTarget.contains(e.relatedTarget as Node)) return;
									setDropTarget(undefined);
									setInsertion(undefined);
								}}
								onDrop={(e) => {
									e.preventDefault();
									if (dragging && board.cards.find((c) => c.id === dragging)?.stage !== stage.id) moveTo(dragging, stage.id);
									setDragging(undefined);
									setDropTarget(undefined);
								}}
							>
								{folded ? (
									<Button variant="minimal" className="gx-wb-folded-strip" data-stage-toggle={stage.id} aria-label={`Expand ${stage.name}`} aria-expanded={false} onClick={() => toggleStage(stage.id)}>
										<IconFor name="expand-all" size={16} />
										<Diamond color={stage.color} />
										<span className="gx-wb-folded-title">{stage.name}</span>
										<Tag round minimal className="gx-wb-tag">{cards.length}</Tag>
									</Button>
								) : <header className="gx-wb-col-head">
									<Diamond color={stage.color} />
									<span className="gx-wb-col-title">{stage.name}</span>
									<Tip label={folded ? "Expand stage" : "Collapse stage"}>{(tip) => <Button {...tip} variant="minimal" className="gx-wb-icon" data-stage-toggle={stage.id} aria-label={folded ? `Expand ${stage.name}` : `Collapse ${stage.name}`} aria-expanded={!folded} onClick={() => toggleStage(stage.id)}>
										<span className="gx-wb-rot">
											<IconFor name={folded ? "expand-all" : "collapse-all"} size={16} />
										</span>
									</Button>}</Tip>
									<Tag round minimal className="gx-wb-tag">{cards.length}</Tag>
									{!readOnly && <Popover
										minimal
										placement="bottom-end"
										modifiers={popoverModifiers}
										{...menuExit(`stage:${stage.id}`)}
										content={
											<Menu>
												<MenuItem icon="column-layout" text={`Move all ${cards.length} cards to`} disabled={!cards.length} popoverProps={{ modifiers: popoverModifiers }}>
													{shownStages.map((target) => <MenuItem key={target.id} text={target.name} textClassName="gx-wb-stage-menu-label" disabled={target.id === stage.id} onClick={() => { moveMany(cards.map((c) => c.id), target.id); keepStageFocus(stage.id); }} />)}
												</MenuItem>
												<MenuItem icon="archive" text={`Archive all ${cards.length} cards`} disabled={!cards.length} onClick={() => { const ids = cards.map((c) => c.id); setTimeout(() => { archiveMany(ids); keepStageFocus(stage.id); }, 0); }} />
											</Menu>
										}
									>
										<Button variant="minimal" className="gx-wb-icon" data-stage-options={stage.id} aria-label={`${stage.name} options`} icon="more" />
									</Popover>}
								</header>}
								{!folded && (
									<div className="gx-wb-col-scroll">
										{[...new Set(cards.map(groupOf))].sort().map((p) => {
											const group = cards.filter((c) => groupOf(c) === p);
											const key = `${stage.id}:${p}`;
											const shut = collapsedGroups.includes(key);
											return (
												<div key={p} className="gx-wb-group">
													<Button variant="minimal" className="gx-wb-group-head" aria-expanded={!shut} onClick={() => setCollapsedGroups(shut ? collapsedGroups.filter((g) => g !== key) : [...collapsedGroups, key])}
														onDragOver={(event) => {
															const source = board.cards.find((c) => c.id === dragging);
															if (!source || groupBy === "type" || groupOf(source) === p) return;
															event.preventDefault();
															event.stopPropagation();
															setInsertion(undefined);
															setDropTarget(stage.id);
														}}
														onDrop={(event) => {
															const source = board.cards.find((c) => c.id === dragging);
															if (!source || groupBy === "type" || groupOf(source) === p) return;
															event.preventDefault();
															event.stopPropagation();
															dropOnGroup(source, stage.id, group[0]);
															setInsertion(undefined);
															setDragging(undefined);
															setDropTarget(undefined);
														}}
													>
														<IconFor name={shut ? "chevron-right" : "chevron-down"} size={16} />
														<span className="gx-wb-group-label">{p}</span>
														<Tag round minimal className="gx-wb-tag">{group.length}</Tag>
													</Button>
													{!shut && (
														<fieldset className="gx-wb-cards gx-wb-reorder-group" aria-label={`${stage.name}: ${p}`}
															onDragOver={(event) => {
																const source = board.cards.find((c) => c.id === dragging);
																if (source && groupBy !== "type" && groupOf(source) !== p) {
																	event.preventDefault();
																	event.stopPropagation();
																	setInsertion(undefined);
																	setDropTarget(stage.id);
																	return;
																}
																if (!source || source.stage !== stage.id || groupOf(source) !== p) return;
																const target = insertionAt(event);
																if (!target) return;
																event.preventDefault();
																event.stopPropagation();
																setInsertion(target);
																setDropTarget(undefined);
															}}
															onDrop={(event) => {
																const source = board.cards.find((c) => c.id === dragging);
																if (source && groupBy !== "type" && groupOf(source) !== p) {
																	event.preventDefault();
																	event.stopPropagation();
																	dropOnGroup(source, stage.id, group[0]);
																	setInsertion(undefined);
																	setDragging(undefined);
																	setDropTarget(undefined);
																	return;
																}
																if (!source || source.stage !== stage.id || groupOf(source) !== p) return;
																const target = insertionAt(event);
																if (!target) return;
																event.preventDefault();
																event.stopPropagation();
																reorder(source.id, target.id, target.after);
																setInsertion(undefined);
																setDragging(undefined);
																setDropTarget(undefined);
															}}
															>
															{group.map((c) => (
																<BoardCard
																	key={c.id}
																	card={c}
																	type={typeOf(c.type)}
																	active={c.id === selected}
																	dragging={dragging === c.id}
																	insertion={insertion?.id === c.id ? (insertion.after ? "after" : "before") : undefined}
																	onDragStart={readOnly ? undefined : () => setDragging(c.id)}
																	onDragEnd={() => {
																		setInsertion(undefined);
																		setDragging(undefined);
																		setDropTarget(undefined);
																	}}
																	onClick={() => setSelected(c.id)}
																	onContextMenu={(event) => openMenu(event, c)}
																/>
															))}
														</fieldset>
													)}
												</div>
											);
										})}
									</div>
								)}
							</fieldset>
						);
					})}
				</div>}
				{card && (
					<aside className="gx-wb-panel" aria-label="Card details">
						<header className="gx-wb-panel-bar">
							<span className="gx-oe-ellipsis">{card.title}</span>
							{!readOnly && <Tip label={card.starred ? "Unstar card" : "Star card"}>{(tip) => <Button {...tip} variant="minimal" className="gx-wb-icon" icon={card.starred ? "star" : "star-empty"} aria-label={card.starred ? "Unstar card" : "Star card"} aria-pressed={!!card.starred} onClick={() => patch(card.id, (c) => ({ ...c, starred: !c.starred }))} />}</Tip>}
							{!readOnly && <Popover
								minimal
								modifiers={popoverModifiers}
								placement="bottom-start"
								isOpen={moveMenuCard === card.id}
								onInteraction={(open) => setMoveMenuCard(open ? card.id : undefined)}
								{...menuExit("moveCard")}
								content={
									<Menu>
										{shownStages.map((s) => (
											<MenuItem key={s.id} icon={<Diamond color={s.color} />} text={`Move to ${s.name}`} textClassName="gx-wb-stage-menu-label" active={s.id === card.stage} onClick={() => moveTo(card.id, s.id)} />
										))}
									</Menu>
								}
							>
								<Button variant="minimal" className="gx-wb-icon" icon="caret-down" aria-label="Move card" onKeyDown={(event) => {
									if (event.key !== "Escape" || moveMenuCard !== card.id) return;
									event.preventDefault();
									setMoveMenuCard(undefined);
								}} />
							</Popover>}
							<span className="gx-toolbar-spacer" />
							<Tip label="Open dossier">{(tip) => <Button {...tip} variant="minimal" className="gx-wb-icon" aria-label="Open dossier" onClick={() => navigate(`/workspace/dossier?object=${card.type}/${encodeURIComponent(card.pk)}`)}>
								<IconFor name="double-chevron-left" size={16} />
							</Button>}</Tip>
							<span className="gx-wb-mark">{typeOf(card.type)?.displayName}</span>
							<Tip label="Close details">{(tip) => <Button {...tip} variant="minimal" className="gx-wb-icon" aria-label="Close details" onClick={() => closeDetails(card.id)}>
								<IconFor name="cross" size={16} />
							</Button>}</Tip>
						</header>
						<div className="gx-wb-entity">
							<CardIcon type={typeOf(card.type)} size={36} />
							<span className="gx-wb-entity-text">
								<span>
									<span className="gx-wb-id">#{card.id}</span> / <b>{card.title}</b>
								</span>
								<span className="gx-wb-sub">{typeOf(card.type)?.displayName}</span>
							</span>
							{!readOnly && <Popover
								minimal
								modifiers={popoverModifiers}
								placement="bottom-end"
								{...menuExit("more")}
								content={
									<Menu>
										<MenuItem icon="document" text="Open dossier" onClick={() => navigate(`/workspace/dossier?object=${card.type}/${encodeURIComponent(card.pk)}`)} />
										<MenuItem icon="graph" text="Add to graph" onClick={() => sendTo("graph", asObjs([card]))} />
										<MenuItem icon="globe-network" text="Add to map" onClick={() => sendTo("gaia", asObjs([card]))} />
										<MenuItem icon="archive" text="Archive card" onClick={() => archive(card.id)} />
									</Menu>
								}
							>
								<Button variant="minimal" className="gx-wb-icon" aria-label="More actions">
									<IconFor name="more" size={16} />
								</Button>
							</Popover>}
						</div>
						<div className={configuredProfile ? "gx-wb-tabs gx-wb-configured-tabs" : "gx-wb-tabs"}>
							<Tabs id="gx-wb-tabs" selectedTabId={selectedTab.id} onChange={(t) => setTab(String(t))} size="large">
								{profile.tabs.map((panel) => <Tab key={panel.id} id={panel.id} title={panel.label} />)}
							</Tabs>
							<span className="gx-toolbar-spacer" />
							{activityTab && <><span className="gx-wb-tabs-sep" /><Tip label="Show activity">{(tip) => <Button {...tip} variant="minimal" icon="pulse" aria-label="Show activity" onClick={() => setTab(activityTab.id)} />}</Tip></>}
						</div>
						<div className="gx-wb-panel-scroll" role="tabpanel" id={`bp6-tab-panel_gx-wb-tabs_${selectedTab.id}`} aria-labelledby={`bp6-tab-title_gx-wb-tabs_${selectedTab.id}`}>
							<div className="gx-wb-tiles-wrap">
							<BpCard compact className="gx-wb-tiles">
								<div className="gx-wb-tile">
									<IconFor name="link" size={20} />
									<span className="gx-wb-entity-text">
										<b>{card.title}</b>
										<span className="gx-wb-sub">Linked object</span>
									</span>
								</div>
								<div className="gx-wb-tile">
									<IconFor name="calendar" size={20} />
									<span className="gx-wb-entity-text">
										<b>{card.created.slice(0, 10)}</b>
										<span className="gx-wb-sub">Created</span>
									</span>
								</div>
								<div className="gx-wb-tile-row">
									<Popover
										minimal
										modifiers={popoverModifiers}
										placement="bottom-start"
										disabled={readOnly}
										{...menuExit("cardPriority")}
										content={
											<Menu>
												{[1, 2, 3, 4].map((p) => (
													<MenuItem key={p} text={`Priority ${p}`} active={p === card.priority} onClick={() => patch(card.id, (c) => (c.priority === p ? c : { ...recordActivity(c, "priority", [{ field: "priority", from: c.priority, to: p }]), priority: p }))} />
												))}
											</Menu>
										}
									>
										<Button variant="minimal" className="gx-wb-pick">
											<span className="gx-wb-sub">Priority:</span> <b>Priority {card.priority}</b>
										</Button>
									</Popover>
									<span className="gx-toolbar-spacer" />
									<span className="gx-wb-sub">Assigned to</span>
									{readOnly ? <b>{card.assignee ? nameOf(card.assignee) : "Unassigned"}</b> : <UserPicker
										small
										className="gx-wb-assignee"
										popoverProps={{ popoverClassName: "gx-wb-assignee-results", matchTargetWidth: false, modifiers: popoverModifiers }}
										value={card.assignee || undefined}
										placeholder="Unassigned"
										ariaLabel="Assigned to"
										onChange={(id, p) => patch(card.id, (c) => ((id ?? "") === c.assignee ? c : { ...recordActivity(c, "assignment", [assigneeChange(c.assignee, id ?? "", p?.displayName)]), assignee: id ?? "" }))}
									/>}
								</div>
							</BpCard>
							</div>
							{selectedTab.kind === "checklist" && unsupportedProfile && <NonIdealState className="gx-wb-pad" icon="warning-sign" title="Unsupported checklist configuration" />}
							{selectedTab.kind === "checklist" && !unsupportedProfile && (
								<>
									<div className="gx-wb-section">
										<IconFor name="flows" size={16} />
										<span>{selectedTab.label}</span>
									</div>
									{!readOnly && <div className="gx-wb-moveto">
										<span className="gx-wb-moveto-label">Move to</span>
										<Popover
											minimal
											modifiers={popoverModifiers}
											placement="bottom-start"
											fill
											{...menuExit("moveTo")}
											content={
												<Menu>
													{shownStages.map((s) => (
														<MenuItem key={s.id} icon={<Diamond color={s.color} />} text={s.name} textClassName="gx-wb-stage-menu-label" active={s.id === card.stage} onClick={() => moveTo(card.id, s.id)} />
													))}
												</Menu>
											}
										>
											<Button variant="minimal" className="gx-wb-moveto-btn">
												<IconFor name="column-layout" size={14} />
												<span className="gx-wb-moveto-board">{board.name}</span>
												<IconFor name="chevron-right" size={14} />
												<Diamond color={(nextStage ?? stageOf)?.color ?? "#fff"} size={8} />
												<span className="gx-wb-moveto-stage">{(nextStage ?? stageOf)?.name}</span>
												<span className="gx-toolbar-spacer" />
												<IconFor name="caret-down" size={16} />
											</Button>
										</Popover>
									</div>}
									<div className="gx-wb-req-head">
										<span>Requirements</span>
										<Tag round minimal className="gx-wb-tag">
											{profile.checklist.filter((_, i) => card.checks[i]).length}/{profile.checklist.length} complete
										</Tag>
									</div>
									<ol className="gx-wb-reqs" {...requirementKeys}>
										{profile.checklist.map((s, i) => (
											<li key={s.id}>
												<Button variant="minimal" className={`gx-wb-req${card.checks[i] ? " gx-on" : ""}`} disabled={readOnly} onClick={() => toggleCheck(card.id, i)} aria-pressed={!!card.checks[i]}>
													<span className="gx-wb-dot" />
													<span>{s.label}</span>
													<span className="gx-toolbar-spacer" />
													<svg className="gx-wb-updown" width="12" height="20" viewBox="0 0 12 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2 7.5 6 3.5 10 7.5M2 12.5 6 16.5 10 12.5" /></svg>
												</Button>
											</li>
										))}
									</ol>
								</>
							)}
							{selectedTab.kind === "properties" && <PropertyListFor key={`${selectedTab.id}:${objectKey}`} card={card} type={typeOf(card.type)} selection={selectedTab.selection} />}
							{selectedTab.kind === "links" && <LinksFor key={objectKey} card={card} typeOf={typeOf} cards={board.cards} onAdd={addCard} />}
							{selectedTab.kind === "activity" && (
								card.log.length || card.events?.length ? <ActivityLog card={card} find={find} /> : <NonIdealState className="gx-wb-pad" icon="history" title="No activity yet" />
							)}
						</div>
						<footer className="gx-wb-foot">
							<span className="gx-wb-sub">{!nextStage ? "This card is in the last column" : !unsupportedProfile && profile.checklist.length > 0 && profile.tabs.some((panel) => panel.kind === "checklist") ? `Moves to ${nextStage.name} once this checklist is complete` : "Move this card manually"}</span>
							{!readOnly && <Button intent="primary" className="gx-wb-foot-cta" text={nextStage ? `Move to ${nextStage.name} now` : "No next column"} disabled={!nextStage} aria-label={nextStage ? `Move to ${nextStage.name} now` : "No next column"} title={nextStage ? `Move to ${nextStage.name} now` : undefined} onClick={() => nextStage && moveTo(card.id, nextStage.id)} />}
						</footer>
					</aside>
				)}
			</div>
		</div>
	);
};

type DetailState<T> = { status: "loading" } | { status: "error" } | { status: "ready"; data: T };

const useCardDetail = <T,>(card: Card, load: (type: string, pk: string) => Promise<T>) => {
	const [state, setState] = useState<DetailState<T>>({ status: "loading" });
	const [attempt, setAttempt] = useState(0);
	const { type, pk } = card;
	useEffect(() => {
		let current = true;
		load(type, pk).then(
			(data) => { if (current) setState({ status: "ready", data }); },
			() => { if (current) setState({ status: "error" }); },
		);
		return () => { current = false; };
	}, [type, pk, load, attempt]);
	const retry = () => {
		setState({ status: "loading" });
		setAttempt((n) => n + 1);
	};
	return { state, retry, retried: attempt > 0 };
};

const DetailLoading = ({ label }: { label: string }) => <output className="gx-wb-pad" aria-label={label}><Spinner size={20} /></output>;

const DetailError = ({ title, retry, focusAction = false }: { title: string; retry: () => void; focusAction?: boolean }) => (
	<NonIdealState className="gx-wb-pad" icon="error" title={title} action={<Button size="small" text="Retry" autoFocus={focusAction && document.activeElement === document.body} onClick={retry} />} />
);

const PropertyListFor = ({ card, type, selection }: { card: Card; type?: ObjectType; selection?: PropertySelection }) => {
	if (selection && selection.objectType !== card.type) return <NonIdealState className="gx-wb-pad" icon="properties" title="No configured properties for this object type" />;
	return <ObjectProperties card={card} type={type} selection={selection} />;
};

const ObjectProperties = ({ card, type, selection }: { card: Card; type?: ObjectType; selection?: PropertySelection }) => {
	const { state, retry, retried } = useCardDetail(card, getObject);
	if (state.status === "loading") return <DetailLoading label="Loading profile" />;
	if (state.status === "error") return <DetailError title="Could not load profile" retry={retry} focusAction={retried} />;
	const data = state.data;
	const obj = selection ? { ...Object.fromEntries(selection.keys.filter((key) => Object.hasOwn(data, key)).map((key) => [key, data[key]])), __apiName: data.__apiName, __primaryKey: data.__primaryKey } : data;
	if (!Object.keys(obj).some((key) => !key.startsWith("__"))) return <NonIdealState className="gx-wb-pad" icon="properties" title="No properties" />;
	return <PropertyList obj={obj} type={type} />;
};

const loadLinks = async (type: string, pk: string) => {
	const definitions = await linkTypes(type, true);
	return Promise.all(definitions.map(async (link) => ({
		id: link.apiName,
		name: link.displayName,
		objs: await allLinkedObjects(type, pk, link.apiName),
	})));
};

const LinksFor = ({ card, typeOf, cards, onAdd }: { card: Card; typeOf: (name: string) => ObjectType | undefined; cards: Card[]; onAdd: (obj: Obj) => void }) => {
	const { state, retry, retried } = useCardDetail(card, loadLinks);
	if (state.status === "loading") return <DetailLoading label="Loading links" />;
	if (state.status === "error") return <DetailError title="Could not load links" retry={retry} focusAction={retried} />;
	if (state.data.every((link) => !link.objs.length)) return <NonIdealState className="gx-wb-pad" icon="link" title="No linked objects" />;
	return (
		<div className="gx-wb-links">
			{state.data.map((l) => (
				<div key={l.id}>
					<div className="gx-wb-req-head">
						<span title={l.name}>{l.name}</span>
						<Tag round minimal className="gx-wb-tag">{l.objs.length}</Tag>
					</div>
					{l.objs.map((o) => {
						const title = titleOf(o, typeOf(o.__apiName));
						const onBoard = cards.some((c) => !c.archived && c.type === o.__apiName && c.pk === String(o.__primaryKey));
						return (
							<div key={String(o.__primaryKey)} className="gx-wb-link-row">
								<Button variant="minimal" className="gx-wb-req" onClick={() => navigate(`/workspace/dossier?object=${o.__apiName}/${encodeURIComponent(String(o.__primaryKey))}`)}>
									<IconFor name={visualOf(o.__apiName, typeOf(o.__apiName)).icon} size={16} color={legibleGlyphColor(visualOf(o.__apiName, typeOf(o.__apiName)).color, "#2f343c")} />
									<span title={title}>{title}</span>
								</Button>
								{(!readOnly || onBoard) && <Tip label={onBoard ? "Show card" : "Add as card"}>{(tip) => <Button {...tip} variant="minimal" className="gx-wb-icon" icon={onBoard ? "locate" : "add"} aria-label={onBoard ? `Show card for ${title}` : `Add ${title} as a card`} onClick={() => onAdd(o)} />}</Tip>}
							</div>
						);
					})}
				</div>
			))}
		</div>
	);
};

export const Workbench = () => (
	<PortalProvider portalClassName="gx-wb-portal">
		<WorkbenchBoard />
	</PortalProvider>
);
