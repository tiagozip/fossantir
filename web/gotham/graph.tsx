import {
	Button,
	Checkbox,
	ContextMenuPopover,
	Dialog,
	EditableText,
	FormGroup,
	InputGroup,
	HTMLSelect,
	HTMLTable,
	Menu,
	MenuDivider,
	MenuItem,
	NonIdealState,
	Popover,
	Switch,
	Tag,
	Tooltip,
} from "@blueprintjs/core";
import type { IconName } from "@blueprintjs/icons";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { getObject, type LinkType, linkTypes, type Obj, type ObjectType, propertiesOf, type Saved, saved, titleOf } from "./api";
import "./graph.css";
import "./graph-flows.css";
import { GraphImport, graphImportType } from "./graph-import";
import type { GraphImportPayload } from "./graph-finder";
import { objectRefFromDrop } from "./graph-drop";
import { graphObjectTypes } from "./graph-search";
import { marqueeBounds, marqueeContains } from "./graph-marquee";
import { type BrowserListMember, BrowserLists } from "./browser-lists";
import { graphFileName, graphHtml } from "./graph-export";
import { fullTimeView, panTimeView, timeViewBin, zoomTimeView } from "./graph-timeview";
import { xlsxBytes, xlsxRows } from "./graph-xlsx";
import { linkedByLabel, linkedByType, linkedSelection } from "./graph-linked";
import { cartesianLayout, clusterLayout, gridLayout, hierarchyLayout, lineLayout, radialLayout } from "./graph-layouts";
import { graphCsvCell } from "./graph-csv";
import { useStaleKeyGuard } from "./graph-held-keys";
import { browserHref, isGraphContextKey, isGraphDeleteKey, isGraphSelectAllKey, selectGraphNode } from "./graph-selection";
import { fitBelowTrigger } from "./graph-popover-fit";
import { matchesGraphQuery, parseGraphQuery } from "./graph-query";
import { countLabel, countRelatedObjects, isEventType, type RelatedCounts, relatedObjectTypes, searchRelatedObjects, shortestPath } from "./graph-search-around";
import { allLinkedObjects } from "./graph-linked-pages";
import { selectBucket } from "./graph-bucket-selection";
import { createSavedSelection, defaultSavedSelectionName, type SavedSelection, savedSelectionPalette, selectionBorderColors, selectionBorderSegments, withMembersAdded, withMembersRemoved } from "./graph-saved-selections";
import { countAxis, timelineTick } from "./graph-axis";
import { fitPoints } from "./graph-viewport";
import { zoomCamera } from "./graph-zoom";
import { isSearchShortcut } from "./shell-logic";
import { PropertyList } from "./property-list";
import { focusTitle, useArtifactFile } from "./files";
import { DataSourceButton } from "./data-source";
import { IconFor, navigate, sendTo, useArtifactTitle, useCommands, useMe, useWorkspaceRefs, visualOf } from "./ui";
import { readOnly } from "./public-mode";

type Node = { id: string; obj: Obj; x: number; y: number; color?: string; size?: number; label?: string };
type Edge = { id: string; from: string; to: string; label: string; color?: string; dash?: "solid" | "dashed" | "dotted"; width?: number };
type Note = { id: string; x: number; y: number; text: string };
type Layout = "force" | "circle" | "grid" | "hierarchy-down" | "hierarchy-right" | "row" | "column" | "radial" | "cluster" | "cartesian";
type Helper = "histogram" | "selection" | "history" | "layers" | "graphs";
type Drawer = "table" | "timeline";
type Point = { x: number; y: number };

const nodeId = (o: Obj) => `${o.__apiName}:${o.__primaryKey}`;
const palette = ["#8F99A8", "#2D72D2", "#238551", "#C87619", "#CD4246", "#7961DB", "#D1980B", "#00A396", "#DB2C6F", "#F6F7F9"];
const seriesColors = ["#DB2C6F", "#8EB125", "#9D3F9D", "#00A396", "#D1980B", "#D33D17", "#7961DB", "#29A634", "#2D72D2", "#96622D"];
const dashes = { solid: undefined, dashed: "6 4", dotted: "1 3" };

const relax = (nodes: Node[], edges: Edge[], pinned: Set<string>, rounds = 200) => {
	const pos = new Map(nodes.map((n) => [n.id, { x: n.x, y: n.y }]));
	for (let round = 0; round < rounds; round++) {
		const force = new Map(nodes.map((n) => [n.id, { x: 0, y: 0 }]));
		for (let i = 0; i < nodes.length; i++) {
			for (let j = i + 1; j < nodes.length; j++) {
				const a = pos.get(nodes[i].id) as Point;
				const b = pos.get(nodes[j].id) as Point;
				const dx = a.x - b.x || 0.1;
				const dy = a.y - b.y || 0.1;
				const d2 = Math.max(dx * dx + dy * dy, 100);
				const push = 12000 / d2;
				const d = Math.sqrt(d2);
				const fa = force.get(nodes[i].id) as Point;
				const fb = force.get(nodes[j].id) as Point;
				fa.x += (dx / d) * push;
				fa.y += (dy / d) * push;
				fb.x -= (dx / d) * push;
				fb.y -= (dy / d) * push;
			}
		}
		for (const e of edges) {
			const a = pos.get(e.from);
			const b = pos.get(e.to);
			if (!a || !b) continue;
			const dx = b.x - a.x;
			const dy = b.y - a.y;
			const d = Math.hypot(dx, dy) || 1;
			const pull = (d - 160) * 0.05;
			const fa = force.get(e.from) as Point;
			const fb = force.get(e.to) as Point;
			fa.x += (dx / d) * pull;
			fa.y += (dy / d) * pull;
			fb.x -= (dx / d) * pull;
			fb.y -= (dy / d) * pull;
		}
		const cool = 1 - round / rounds;
		for (const n of nodes) {
			if (pinned.has(n.id)) continue;
			const p = pos.get(n.id) as Point;
			const f = force.get(n.id) as Point;
			p.x += Math.max(-20, Math.min(20, f.x)) * cool;
			p.y += Math.max(-20, Math.min(20, f.y)) * cool;
		}
	}
	return nodes.map((n) => ({ ...n, ...(pos.get(n.id) as Point) }));
};

const arrange = (nodes: Node[], edges: Edge[], layout: Layout) => {
	if (layout === "circle") {
		const r = Math.max(140, nodes.length * 20);
		return nodes.map((n, i) => ({ ...n, x: Math.cos((i / nodes.length) * 2 * Math.PI) * r, y: Math.sin((i / nodes.length) * 2 * Math.PI) * r }));
	}
	if (layout === "grid") {
		const cols = Math.ceil(Math.sqrt(nodes.length));
		const byType = [...nodes].sort((a, b) => a.obj.__apiName.localeCompare(b.obj.__apiName));
		return byType.map((n, i) => ({ ...n, x: (i % cols) * 150, y: Math.floor(i / cols) * 120 }));
	}
	return relax(nodes, edges, new Set());
};

const NodeLabel = ({ label, y }: { label: string; y: number }) => {
	const text = useRef<SVGTextElement>(null);
	const [bounds, setBounds] = useState({ x: -label.length * 3.1, width: label.length * 6.2 });
	useLayoutEffect(() => {
		let active = true;
		const measure = () => {
			if (text.current?.textContent !== label) return;
			const { x, width } = text.current.getBBox();
			if (active && Number.isFinite(x) && Number.isFinite(width)) setBounds((previous) => previous.x === x && previous.width === width ? previous : { x, width });
		};
		measure();
		document.fonts.ready.then(measure);
		document.fonts.addEventListener("loadingdone", measure);
		return () => {
			active = false;
			document.fonts.removeEventListener("loadingdone", measure);
		};
	}, [label]);
	return (
		<>
			<rect x={bounds.x - 4} y={y} width={bounds.width + 8} height={15} rx={2} className="gg-label-bg" />
			<text ref={text} y={y + 11} textAnchor="middle" className="gg-label">
				{label}
			</text>
		</>
	);
};

const Group = ({ label, children }: { label: string; children: ReactNode }) => (
	<div className="gg-group">
		<span className="gg-group-label">{label}</span>
		<div className="gg-group-items">{children}</div>
	</div>
);

const shortcutHelp: [string, string][] = [
	["?", "Show this list"],
	["L", "Select linked objects"],
	["Shift + L", "Expand the selection to linked objects"],
	["Shift + F10", "Open the context menu"],
	["Ctrl or Cmd + A", "Select every visible object"],
	["Delete or Backspace", "Remove the selection"],
	["Ctrl or Cmd + C", "Copy the selection"],
	["Ctrl or Cmd + Shift + S", "Search around for all linked objects"],
	["Ctrl or Cmd + Alt + S", "Find links to objects on the graph"],
	["Ctrl or Cmd + Shift + H", "Open the Histogram helper"],
	["Enter or Space", "Select the focused object"],
	["Escape", "Clear the selection"],
];

const dropFit = [fitBelowTrigger("--gg-drop-max-height")];

const Drop = ({ label, icon, children, disabled }: { label: string; icon: ReactNode; children: ReactNode; disabled?: boolean }) => {
	const [isOpen, setIsOpen] = useState(false);
	const trigger = useRef<HTMLButtonElement>(null);
	const surface = useRef<HTMLElement | null>(null);
	useStaleKeyGuard(trigger);
	useEffect(() => {
		if (!isOpen || disabled) return;
		const dismiss = () => {
			if (surface.current) surface.current.inert = true;
			setIsOpen(false);
		};
		const leave = (event: KeyboardEvent) => {
			if (event.key !== "Tab" && event.key !== "Escape") return;
			if (event.defaultPrevented || !(event.target instanceof Node) || !surface.current?.contains(event.target)) return;
			event.preventDefault();
			dismiss();
			trigger.current?.focus();
		};
		document.addEventListener("keydown", leave, true);
		window.addEventListener("popstate", dismiss);
		return () => {
			document.removeEventListener("keydown", leave, true);
			window.removeEventListener("popstate", dismiss);
		};
	}, [isOpen, disabled]);
	return (
		<Popover
			minimal
			placement="bottom-start"
			disabled={disabled}
			popoverClassName="gg-drop-popover"
			portalClassName="gg-drop-portal"
			modifiersCustom={dropFit}
			content={children}
			isOpen={isOpen && !disabled}
			onInteraction={setIsOpen}
			shouldReturnFocusOnClose
			onOpening={(node) => {
				surface.current = node.closest<HTMLElement>(".gg-drop-portal") ?? node;
				surface.current.inert = false;
			}}
			onOpened={(node) => {
				const active = document.activeElement;
				if (active instanceof HTMLElement && active !== document.body && active !== trigger.current && !active.closest(".bp6-portal")) return;
				node.querySelector<HTMLElement>("[role=menuitem]:not([aria-disabled=true]), button:not([disabled])")?.focus();
			}}
			onClosing={(node) => {
				const portal = node.closest<HTMLElement>(".gg-drop-portal") ?? surface.current;
				if (portal) portal.inert = true;
			}}
			onClosed={() => {
				surface.current = null;
				if (document.activeElement === document.body) trigger.current?.focus();
			}}
		>
			<Tooltip
				content={label}
				compact
				placement="bottom"
				disabled={isOpen || disabled}
				openOnTargetFocus={false}
				renderTarget={({ isOpen: _tooltipOpen, ref, ...targetProps }) => (
					<Button
						{...targetProps}
						onKeyDown={(event) => {
							targetProps.onKeyDown?.(event);
							if (event.key !== "Escape" || !isOpen) return;
							event.preventDefault();
							event.stopPropagation();
							setIsOpen(false);
						}}
						ref={(element) => {
							trigger.current = element;
							if (typeof ref === "function") ref(element);
							else if (ref) ref.current = element;
						}}
						variant="minimal"
						size="small"
						className="gg-drop"
						aria-label={label}
						aria-haspopup="menu"
						aria-expanded={isOpen && !disabled}
						icon={icon}
						endIcon="caret-down"
						disabled={disabled}
					/>
				)}
			/>
		</Popover>
	);
};

const Swatches = ({ onPick }: { onPick: (c: string) => void }) => (
	<fieldset
		className="gg-swatches"
		aria-label="Color swatches"
		onKeyDown={(event) => {
			if (event.key === "Enter" || event.key === " ") {
				event.stopPropagation();
				return;
			}
			const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : event.key === "ArrowDown" ? 5 : event.key === "ArrowUp" ? -5 : 0;
			if (!step && event.key !== "Home" && event.key !== "End") return;
			const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button")];
			const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
			if (current < 0 || !buttons.length) return;
			event.preventDefault();
			event.stopPropagation();
			const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (current + step + buttons.length) % buttons.length;
			buttons[next]?.focus();
		}}
	>
		{palette.map((c) => (
			<Button variant="minimal" key={c} aria-label={c} className="gx-plain bp6-popover-dismiss" style={{ background: c }} onClick={() => onPick(c)} />
		))}
	</fieldset>
);

export const propertyDisplayName = (types: ObjectType[], key: string) => {
	const names = [...new Set(types.map((type) => type.properties[key]?.displayName).filter((name): name is string => !!name))];
	return names.length === 1 ? names[0] : key;
};

export const frequencyPercent = (count: number, total: number) => {
	if (!Number.isFinite(count) || !Number.isFinite(total) || count <= 0 || total <= 0) return 0;
	return Math.min(100, (count / total) * 100);
};

const Bar = ({ count, total, selected = 0 }: { count: number; total: number; selected?: number }) => (
	<span className="gg-bar">
		<span style={{ width: `${frequencyPercent(count, total)}%`, minWidth: count > 0 ? 1 : 0 }} />
		{selected > 0 && <span className="gg-bar-picked" style={{ width: `${frequencyPercent(Math.min(count, selected), total)}%`, minWidth: 1 }} />}
	</span>
);

export const Graph = () => {
	const [types, setTypes] = useState<ObjectType[]>([]);
	const [typesFailed, setTypesFailed] = useState(false);
	const [nodes, setNodes] = useState<Node[]>([]);
	const [edges, setEdges] = useState<Edge[]>([]);
	const [notes, setNotes] = useState<Note[]>([]);
	const [savedSelections, setSavedSelections] = useState<SavedSelection[]>([]);
	const [hiddenBorders, setHiddenBorders] = useState<Set<string>>(new Set());
	const [selection, setSelection] = useState<Set<string>>(new Set());
	const [pan, setPan] = useState({ x: 0, y: 0, k: 1 });
	const [size, setSize] = useState({ w: 800, h: 600 });
	const [graphs, setGraphs] = useState<Saved[]>([]);
	const [graphsLoading, setGraphsLoading] = useState(false);
	const [graphsFailed, setGraphsFailed] = useState(false);
	const [graph, setGraph] = useState<Saved>();
	const [openingGraph, setOpeningGraph] = useState(() => new URLSearchParams(location.search).has("graph"));
	const [graphLoadFailed, setGraphLoadFailed] = useState(false);
	const [title, setTitle] = useState("Untitled graph");
	const [busy, setBusy] = useState(false);
	const [helper, setHelper] = useState<Helper | undefined>("histogram");
	const [drawer, setDrawer] = useState<Drawer>();
	const [timelineMaximized, setTimelineMaximized] = useState(false);
	const [timelineWidth, setTimelineWidth] = useState<number>();
	const [toolbarOpen, setToolbarOpen] = useState(true);
	const [findOpen, setFindOpen] = useState(true);
	const [hidden, setHidden] = useState<Set<string>>(new Set());
	const [selectionFilter, setSelectionFilter] = useState<Set<string>>();
	const [edgeLabels, setEdgeLabels] = useState(true);
	const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
	const [showAll, setShowAll] = useState<Set<string>>(new Set());
	const [rowCap, setRowCap] = useState(5);
	const [log, setLog] = useState<{ id: number; text: string; at: Date; by?: string }[]>([]);
	const [menu, setMenu] = useState<{ left: number; top: number; links: LinkType[] }>();
	const [menuCounts, setMenuCounts] = useState<RelatedCounts>();
	const menuReturnFocus = useRef<HTMLElement>();
	const labelReturnFocus = useRef<HTMLElement>();
	const labelSubmitted = useRef(false);
	const [hiddenSeries, setHiddenSeries] = useState<Set<string>>(new Set());
	const [histogramScope, setHistogramScope] = useState<Set<string>>();
	const [labelEdit, setLabelEdit] = useState<{ id: string; text: string }>();
	const [newSearch, setNewSearch] = useState<{ ids: string[]; types: string[]; type: string; query: string }>();
	const labelOpen = !!labelEdit;
	useEffect(() => {
		if (!labelOpen) return;
		const popped = () => setLabelEdit(undefined);
		window.addEventListener("popstate", popped);
		return () => window.removeEventListener("popstate", popped);
	}, [labelOpen]);
	const newSearchOpen = !!newSearch;
	useEffect(() => {
		if (!newSearchOpen) return;
		const popped = () => setNewSearch(undefined);
		window.addEventListener("popstate", popped);
		return () => window.removeEventListener("popstate", popped);
	}, [newSearchOpen]);
	const [shortcutsOpen, setShortcutsOpen] = useState(false);
	useEffect(() => {
		if (!shortcutsOpen) return;
		const popped = () => setShortcutsOpen(false);
		window.addEventListener("popstate", popped);
		return () => window.removeEventListener("popstate", popped);
	}, [shortcutsOpen]);
	const shortcutsReturnFocus = useRef<HTMLElement | SVGElement>();
	const svg = useRef<SVGSVGElement>(null);
	const timelineChart = useRef<HTMLDivElement>(null);
	const closeHelper = useRef<HTMLButtonElement>(null);
	const helperRail = useRef<HTMLElement>(null);
	const drawerToggles = useRef<HTMLDivElement>(null);
	const findControl = useRef<HTMLDivElement>(null);
	const toolbarToggle = useRef<HTMLButtonElement>(null);
	const restoreControlFocus = useRef<"finder" | "toolbar">();
	useLayoutEffect(() => {
		const control = restoreControlFocus.current;
		restoreControlFocus.current = undefined;
		if (control === "finder") findControl.current?.querySelector<HTMLElement>("input, button")?.focus();
		if (control === "toolbar") toolbarToggle.current?.focus();
	});
	const openFinder = () => {
		restoreControlFocus.current = "finder";
		setFindOpen(true);
		if (findOpen) findControl.current?.querySelector<HTMLElement>("input, button")?.focus();
	};
	const toggleFinder = () => {
		restoreControlFocus.current = "finder";
		setFindOpen(!findOpen);
	};
	const toggleToolbar = () => {
		restoreControlFocus.current = "toolbar";
		setToolbarOpen(!toolbarOpen);
	};
	useArtifactTitle(title);
	const [marquee, setMarquee] = useState<ReturnType<typeof marqueeBounds>>();
	const drag = useRef<{ kind: "node" | "pan" | "note" | "marquee"; id?: string; moving?: Set<string>; x: number; y: number; ox: number; oy: number; moved: boolean }>(undefined);
	const lastNode = useRef<string | undefined>(undefined);
	const saving = useRef<Promise<void>>(undefined);
	const saveSnapshot = useRef<{ id?: string; body: Record<string, unknown>; key: string }>(undefined);
	const saveDirty = useRef(false);
	const openGeneration = useRef(0);
	const hydrationBlocked = useRef(false);
	const openedFile = useRef(false);
	const searchingAround = useRef(false);
	const duplicating = useRef(false);
	const draggedObjects = useRef<{ payload: GraphImportPayload; generation: number }>(undefined);
	const refs = useWorkspaceRefs();

	const listGeneration = useRef(0);
	const loadGraphs = useCallback(async (trigger?: HTMLElement) => {
		const generation = ++listGeneration.current;
		setGraphsLoading(true);
		try {
			const items = await saved.list("graphs");
			if (generation !== listGeneration.current) return;
			setGraphs(items);
			if (trigger && document.activeElement === trigger) trigger.closest("aside")?.querySelector<HTMLButtonElement>('[aria-label="Close helper"]')?.focus();
			setGraphsFailed(false);
		} catch {
			if (generation === listGeneration.current) setGraphsFailed(true);
		} finally {
			if (generation === listGeneration.current) setGraphsLoading(false);
		}
	}, []);
	const loadingTypes = useRef(false);
	const loadTypes = useCallback(async (trigger?: HTMLButtonElement) => {
		if (loadingTypes.current) return;
		loadingTypes.current = true;
		try {
			setTypes(await graphObjectTypes());
			if (trigger && document.activeElement === trigger) trigger.closest("aside")?.querySelector<HTMLButtonElement>('[aria-label="Close helper"]')?.focus();
			setTypesFailed(false);
		} catch {
			setTypesFailed(true);
		} finally {
			loadingTypes.current = false;
		}
	}, []);
	const typeOf = (apiName: string) => types.find((t) => t.apiName === apiName);
	const me = useMe();
	const author = useRef<string>(undefined);
	author.current = me?.displayName;
	const record = (text: string) => setLog((l) => [{ id: Math.random(), text, at: new Date(), by: author.current }, ...l].slice(0, 200));

	useEffect(() => {
		const histogramShortcut = (event: KeyboardEvent) => {
			if (!event.ctrlKey || !event.shiftKey || event.altKey || event.metaKey || event.key.toLowerCase() !== "h") return;
			event.preventDefault();
			setHelper("histogram");
		};
		window.addEventListener("keydown", histogramShortcut);
		return () => window.removeEventListener("keydown", histogramShortcut);
	}, []);

	useEffect(() => {
		loadTypes();
		loadGraphs();
	}, [loadTypes, loadGraphs]);

	useEffect(() => {
		const el = svg.current;
		if (!el) return;
		const observer = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
		observer.observe(el);
		const wheel = (event: WheelEvent) => {
			event.preventDefault();
			setPan((p) => ({ ...p, k: Math.max(0.2, Math.min(3, p.k * (1 - event.deltaY * 0.001))) }));
		};
		el.addEventListener("wheel", wheel, { passive: false });
		return () => {
			observer.disconnect();
			el.removeEventListener("wheel", wheel);
		};
	}, []);

	useEffect(() => {
		const chart = timelineChart.current;
		if (drawer !== "timeline" || !chart) return;
		const observer = new ResizeObserver(([entry]) => {
			if (entry) setTimelineWidth(entry.contentRect.width);
		});
		observer.observe(chart);
		return () => observer.disconnect();
	}, [drawer]);

	const addObjects = useCallback((objs: Obj[], links: Edge[] = [], anchor?: Point, atDrop = false, selectAdded = false) => {
		setNodes((current) => {
			const known = new Set(current.map((n) => n.id));
			const incoming = objs.filter((o, i) => !known.has(nodeId(o)) && objs.findIndex((x) => nodeId(x) === nodeId(o)) === i);
			const radius = incoming.length === 1 && selectAdded ? 0 : atDrop ? 58 : 160;
			const fresh = incoming.map((o, i) => {
				const angle = (i / incoming.length) * 2 * Math.PI;
				return { id: nodeId(o), obj: o, x: (anchor?.x ?? 0) + Math.cos(angle) * radius, y: (anchor?.y ?? 0) + Math.sin(angle) * radius };
			});
			const next = [...current, ...fresh];
			if (selectAdded && fresh.length) setSelection(new Set(fresh.map((node) => node.id)));
			setEdges((existing) => {
				const all = [...existing, ...links.filter((l) => !existing.some((e) => e.id === l.id || (e.from === l.from && e.to === l.to && e.label === l.label)))];
				if (!atDrop) setNodes((settled) => relax(settled, all, new Set(current.map((n) => n.id)), 150));
				return all;
			});
			if (fresh.length) setLog((l) => [{ id: Math.random(), text: `Added ${fresh.length} ${fresh.length === 1 ? "object" : "objects"}`, at: new Date(), by: author.current }, ...l]);
			return next;
		});
	}, []);

	useEffect(() => {
		if (!refs.length) return;
		const generation = openGeneration.current;
		const payload = localStorage.getItem("gotham.workspace");
		const request = new AbortController();
		Promise.all(refs.map((r) => getObject(r.type, r.pk).catch(() => undefined))).then((objs) => {
			if (request.signal.aborted) return;
			if (generation === openGeneration.current) addObjects(objs.filter((o): o is Obj => !!o));
			const failed = refs.filter((_, index) => !objs[index]);
			if (payload === localStorage.getItem("gotham.workspace")) {
				if (failed.length) localStorage.setItem("gotham.workspace", JSON.stringify(failed));
				else localStorage.removeItem("gotham.workspace");
			}
			if (failed.length && generation === openGeneration.current) setLog((current) => [{ id: Math.random(), text: "Some objects could not be added; reopen Graph to retry", at: new Date() }, ...current]);
		});
		return () => request.abort();
	}, [refs, addObjects]);

	const searchAround = async (ids: string[], only?: string, targetType?: string, mode?: "onGraph" | "path" | "events" | "entities", keep?: (object: Obj) => boolean) => {
		if (busy || searchingAround.current || hydrationBlocked.current) return;
		searchingAround.current = true;
		const generation = openGeneration.current;
		setBusy(true);
		try {
			const byId = new Map(nodes.map((node) => [node.id, node]));
			const sources = ids.map((id) => byId.get(id)).filter((node): node is Node => node !== undefined);
			const category = mode === "events" || mode === "entities" ? (apiName: string) => isEventType(typeOf(apiName)) === (mode === "events") : undefined;
			const api = only || category
				? {
						linkTypes: async (type: string) => (await linkTypes(type, true)).filter((link) => (!only || link.apiName === only) && (!category || category(link.objectTypeApiName))),
						linkedObjects: allLinkedObjects,
					}
				: undefined;
			const result = mode === "path" && sources.length === 2
				? await shortestPath(sources[0], sources[1])
				: await searchRelatedObjects(sources, targetType, api, mode === "onGraph" ? new Set(byId.keys()) : undefined);
			if (generation !== openGeneration.current) return;
			if (keep) {
				const kept = new Set(result.objects.filter(keep).map((object) => `${object.__apiName}:${object.__primaryKey}`));
				const sourceIds = new Set(sources.map((source) => source.id));
				result.objects = result.objects.filter((object) => kept.has(`${object.__apiName}:${object.__primaryKey}`));
				result.connections = result.connections.filter((connection) => (sourceIds.has(connection.from) || kept.has(connection.from)) && (sourceIds.has(connection.to) || kept.has(connection.to)));
			}
			addObjects(result.objects, result.connections, sources[0]);
			if (mode === "path") record(result.connections.length ? `Found a path of ${result.connections.length} ${result.connections.length === 1 ? "link" : "links"}` : "No path found between the selected objects");
			else if (mode === "onGraph") record(`Found ${result.connections.length} ${result.connections.length === 1 ? "link" : "links"} to objects on the graph`);
			else if (keep) record(`Search found ${result.objects.length} matching ${result.objects.length === 1 ? "object" : "objects"}`);
			else record(`Searched around ${sources.length} ${sources.length === 1 ? "object" : "objects"}`);
		} catch {
			if (generation === openGeneration.current) record("Could not search around the selected objects");
		} finally {
			searchingAround.current = false;
			if (generation === openGeneration.current) setBusy(false);
		}
	};

	const removeSelected = () => {
		const survivor = visible.find((n) => !selection.has(n.id))?.id;
		setNodes((all) => all.filter((n) => !selection.has(n.id)));
		setEdges((all) => all.filter((e) => !selection.has(e.from) && !selection.has(e.to)));
		setNotes((all) => all.filter((n) => !selection.has(n.id)));
		setSavedSelections((all) => all.map((sel) => withMembersRemoved(sel, selection)));
		record(`Removed ${selection.size} ${selection.size === 1 ? "item" : "items"}`);
		setSelection(new Set());
		const finder = findControl.current?.querySelector<HTMLElement>("input, button") ?? undefined;
		menuReturnFocus.current = finder;
		const active = document.activeElement;
		if (!(active instanceof Element) || !active.closest("[data-node], .gg-note")) return;
		requestAnimationFrame(() => {
			if (document.activeElement && document.activeElement !== document.body && document.activeElement.isConnected) return;
			const next = survivor && svg.current?.querySelector<SVGGElement>(`[data-node="${CSS.escape(survivor)}"]`);
			(next ?? finder)?.focus();
		});
	};

	const [layoutOptions, setLayoutOptions] = useState({ reverse: false, orderBy: "", density: 3, clusterBy: "", xProperty: "", yProperty: "", staggered: false, gridAxis: "auto" as "auto" | "rows" | "columns", gridCount: 3 });
	const [layoutOptionsOpen, setLayoutOptionsOpen] = useState(false);
	useEffect(() => {
		if (!layoutOptionsOpen) return;
		const popped = () => setLayoutOptionsOpen(false);
		window.addEventListener("popstate", popped);
		return () => window.removeEventListener("popstate", popped);
	}, [layoutOptionsOpen]);
	const layoutOptionsReturn = useRef<HTMLElement | null>(null);
	const layoutProperties = useMemo(() => {
		const keys = new Set<string>();
		for (const node of nodes) for (const [key, value] of propertiesOf(node.obj)) if (value !== null && value !== undefined && value !== "" && typeof value !== "object") keys.add(key);
		return [...keys].sort();
	}, [nodes]);
	const numericProperties = useMemo(() => {
		const seen = new Map<string, boolean>();
		for (const node of nodes) {
			for (const [key, value] of propertiesOf(node.obj)) {
				if (value === null || value === undefined || value === "") continue;
				const numeric = typeof value === "number" && Number.isFinite(value);
				seen.set(key, (seen.get(key) ?? true) && numeric);
			}
		}
		return [...seen.entries()].filter(([, numeric]) => numeric).map(([key]) => key).sort();
	}, [nodes]);
	const layoutNames: Record<Layout, string> = { force: "force", circle: "circle", grid: "grid", "hierarchy-down": "top to bottom hierarchy", "hierarchy-right": "left to right hierarchy", row: "horizontal row", column: "vertical column", radial: "radial", cluster: "cluster", cartesian: "cartesian" };
	const layout = (kind: Layout) => {
		const anchor = selection.size === 1 ? [...selection][0] : undefined;
		const { reverse, orderBy, density, clusterBy, xProperty, yProperty, staggered, gridAxis, gridCount } = layoutOptions;
		const propertyOf = (node: Node, key: string) => {
			const found = propertiesOf(node.obj).find(([name]) => name === key);
			return found ? (typeof found[1] === "number" ? found[1] : String(found[1])) : undefined;
		};
		const orderKey = (node: Node) => (orderBy ? propertyOf(node, orderBy) : (node.label ?? titleOf(node.obj, typeOf(node.obj.__apiName))).toLowerCase());
		setNodes((all) => {
			if (kind === "hierarchy-down" || kind === "hierarchy-right") return hierarchyLayout(all, edges, kind === "hierarchy-right", reverse, anchor);
			if (kind === "row" || kind === "column") return lineLayout(all, kind === "column", orderKey, reverse);
			if (kind === "radial") return radialLayout(all, anchor, density);
			if (kind === "grid" && (staggered || gridAxis !== "auto")) {
				const byType = [...all].sort((a, b) => a.obj.__apiName.localeCompare(b.obj.__apiName));
				return gridLayout(byType, staggered, gridAxis === "rows" ? { rows: gridCount } : gridAxis === "columns" ? { columns: gridCount } : undefined);
			}
			if (kind === "cartesian") {
				const numberOf = (node: Node, key: string) => {
					const value = key ? propertiesOf(node.obj).find(([name]) => name === key)?.[1] : undefined;
					return typeof value === "number" ? value : undefined;
				};
				return cartesianLayout(all, (node) => numberOf(node, xProperty), (node) => numberOf(node, yProperty), 900, 600, reverse);
			}
			if (kind === "cluster") return clusterLayout(all, (node) => (clusterBy ? String(propertyOf(node, clusterBy) ?? "") : (typeOf(node.obj.__apiName)?.displayName ?? node.obj.__apiName)));
			return arrange(all, edges, kind);
		});
		record(`Applied ${layoutNames[kind]} layout`);
	};

	const styleNodes = (patch: Partial<Node>) => {
		const targets = selection.size ? selection : new Set(nodes.map((n) => n.id));
		setNodes((all) => all.map((n) => (targets.has(n.id) ? { ...n, ...patch } : n)));
		record("Styled nodes");
	};

	const styleLinks = (patch: Partial<Edge>) => {
		setEdges((all) => all.map((e) => (!selection.size || selection.has(e.from) || selection.has(e.to) ? { ...e, ...patch } : e)));
		record("Styled links");
	};

	const addNote = (fromKeyboard = false) => {
		const id = `note:${Date.now()}`;
		setNotes((all) => [...all, { id, x: -pan.x / pan.k, y: -pan.y / pan.k, text: "Text" }]);
		setSelection(new Set([id]));
		record("Added a text annotation");
		if (!fromKeyboard) return;
		requestAnimationFrame(() => {
			const field = document.querySelector<HTMLElement>(`[data-note="${CSS.escape(id)}"] .bp6-editable-text`);
			field?.focus();
		});
	};

	const linkSelected = () => {
		const ids = nodes.filter((n) => selection.has(n.id)).map((n) => n.id);
		const links = ids.slice(1).map((to) => ({ id: `${ids[0]}|${to}|manual`, from: ids[0], to, label: "Linked" }));
		setEdges((all) => [...all, ...links.filter((l) => !all.some((e) => e.id === l.id))]);
		record(`Linked ${ids.length} objects`);
	};

	const visible = useMemo(() => nodes.filter((node) => !hidden.has(node.obj.__apiName) && (!selectionFilter || selectionFilter.has(node.id))), [nodes, hidden, selectionFilter]);
	const fit = useCallback(() => {
		setPan(fitPoints(visible, size.w, size.h));
	}, [visible, size]);

	const save = async () => {
		if (hydrationBlocked.current) {
			record("Reopen the graph to load its objects before saving");
			return;
		}
		const body = {
			title,
			nodes: nodes.map((n) => ({ type: n.obj.__apiName, pk: n.obj.__primaryKey, x: n.x, y: n.y, color: n.color, size: n.size, label: n.label })),
			edges,
			notes,
			savedSelections,
		};
		const key = JSON.stringify(body);
		if (saving.current && saveSnapshot.current?.key === key) return saving.current;
		saveSnapshot.current = { id: graph?.id, body, key };
		if (saving.current) {
			saveDirty.current = true;
			return saving.current;
		}
		const generation = openGeneration.current;
		const request = (async () => {
			try {
				let currentId = saveSnapshot.current?.id;
				while (saveSnapshot.current && generation === openGeneration.current) {
					saveDirty.current = false;
					const { body } = saveSnapshot.current;
					const result = currentId ? await saved.update("graphs", currentId, body) : await saved.create("graphs", body);
					if (generation !== openGeneration.current) return;
					currentId = result.id;
					if (saveSnapshot.current) saveSnapshot.current.id = currentId;
					setGraph(result);
					if (saveDirty.current) continue;
					await loadGraphs();
					if (generation !== openGeneration.current) return;
					if (!saveDirty.current) break;
				}
				if (generation === openGeneration.current) record("Saved graph");
			} catch {
				if (generation === openGeneration.current) record("Could not save the graph");
			} finally {
				if (generation === openGeneration.current) {
					saving.current = undefined;
					saveDirty.current = false;
				}
			}
		})();
		saving.current = request;
		return request;
	};
	const duplicate = async () => {
		if (duplicating.current) return;
		if (hydrationBlocked.current) {
			record("Reopen the graph to load its objects before duplicating");
			return;
		}
		const copyTitle = `${title} copy`;
		const body = {
			title: copyTitle,
			nodes: nodes.map((n) => ({ type: n.obj.__apiName, pk: n.obj.__primaryKey, x: n.x, y: n.y, color: n.color, size: n.size, label: n.label })),
			edges,
			notes,
			savedSelections,
		};
		duplicating.current = true;
		const generation = ++openGeneration.current;
		saving.current = undefined;
		saveSnapshot.current = undefined;
		saveDirty.current = false;
		setBusy(false);
		try {
			const result = await saved.create("graphs", body);
			if (generation !== openGeneration.current) return;
			openedFile.current = false;
			setGraph(result);
			setTitle(copyTitle);
			await loadGraphs();
			if (generation === openGeneration.current) record(`Duplicated ${title} as ${copyTitle}`);
		} catch {
			if (generation === openGeneration.current) record("Could not duplicate the graph");
		} finally {
			duplicating.current = false;
		}
	};
	const open = async (g: Saved) => {
		openedFile.current = true;
		const generation = ++openGeneration.current;
		saving.current = undefined;
		saveSnapshot.current = undefined;
		saveDirty.current = false;
		setBusy(false);
		hydrationBlocked.current = true;
		setOpeningGraph(true);
		setGraphLoadFailed(false);
		const stored = (g.nodes as { type: string; pk: string; x: number; y: number; color?: string; size?: number; label?: string }[]) ?? [];
		try {
			const objs = await Promise.all(stored.map((s) => getObject(s.type, String(s.pk))));
			if (generation !== openGeneration.current) return;
			setGraph(g);
			setSelectionFilter(undefined);
			setTitle(String(g.title));
			setHistogramScope(undefined);
			setNodes(stored.map((s, i) => ({ id: nodeId(objs[i]), obj: objs[i], x: s.x, y: s.y, color: s.color, size: s.size, label: s.label })));
			setEdges((g.edges as Edge[]) ?? []);
			setNotes((g.notes as Note[]) ?? []);
			setSavedSelections((g.savedSelections as SavedSelection[]) ?? []);
			setHiddenBorders(new Set());
			setSelection(new Set());
			hydrationBlocked.current = false;
			record(`Opened ${String(g.title)}`);
		} catch {
			if (generation === openGeneration.current) {
				setGraphLoadFailed(true);
				record("Could not load every graph object; reopen the graph to retry");
			}
		} finally {
			if (generation === openGeneration.current) setOpeningGraph(false);
		}
	};
	useArtifactFile("graphs", graph?.id, open, setTitle, () => {
		hydrationBlocked.current = false;
		setOpeningGraph(false);
		setGraphLoadFailed(true);
		record("Could not load the graph; reopen it to retry");
	});

	const detach = useCallback((clearCanvas: boolean) => {
		openGeneration.current++;
		openedFile.current = false;
		hydrationBlocked.current = false;
		saving.current = undefined;
		saveSnapshot.current = undefined;
		saveDirty.current = false;
		setBusy(false);
		setOpeningGraph(false);
		setGraphLoadFailed(false);
		setGraph(undefined);
		setTitle("Untitled graph");
		if (!clearCanvas) return;
		setSelectionFilter(undefined);
		setHistogramScope(undefined);
		setNodes([]);
		setEdges([]);
		setNotes([]);
		setSavedSelections([]);
		setHiddenBorders(new Set());
		setSelection(new Set());
	}, []);
	useEffect(() => {
		const sync = () => {
			const hasGraph = new URLSearchParams(location.search).has("graph");
			if (!hasGraph && (openingGraph || graphLoadFailed)) {
				detach(true);
				return;
			}
			if ((!graph && !openedFile.current) || hasGraph) return;
			const clearCanvas = openedFile.current;
			detach(clearCanvas);
			if (!clearCanvas) setLog((l) => [{ id: Math.random(), text: "Left the saved graph; Save graph will create a new one", at: new Date(), by: author.current }, ...l].slice(0, 200));
		};
		addEventListener("popstate", sync);
		return () => removeEventListener("popstate", sync);
	}, [detach, graph, graphLoadFailed, openingGraph]);

	const reset = () => {
		detach(true);
		record("Started a new graph");
	};
	const saveSelection = (ids: string[]) => {
		if (!ids.length) return;
		const next = createSavedSelection(savedSelections, ids);
		setSavedSelections((all) => [...all, next]);
		setHelper("layers");
		record(`Saved ${ids.length} ${ids.length === 1 ? "object" : "objects"} as ${next.name}`);
	};
	const newGraph = () => {
		const params = new URLSearchParams(location.search);
		if (graph || params.has("graph")) {
			params.delete("graph");
			const query = params.toString();
			history.pushState(null, "", `${location.pathname}${query ? `?${query}` : ""}${location.hash}`);
		}
		reset();
		focusTitle();
	};

	const exportHtml = () => {
		const markup = svg.current?.outerHTML;
		if (!markup) return;
		const name = title || "Graph";
		const link = document.createElement("a");
		link.href = URL.createObjectURL(new Blob([graphHtml(name, markup)], { type: "text/html;charset=utf-8" }));
		link.download = graphFileName(name);
		document.body.append(link);
		link.click();
		link.remove();
		setTimeout(() => URL.revokeObjectURL(link.href), 1000);
		record("Exported graph as HTML");
	};

	const exportExcel = async (list: Node[], what: string) => {
		try {
			const bytes = await xlsxBytes(
				xlsxRows(list.map((node) => ({ type: typeOf(node.obj.__apiName)?.displayName ?? node.obj.__apiName, title: node.label ?? titleOf(node.obj, typeOf(node.obj.__apiName)), properties: propertiesOf(node.obj) }))),
				"Objects",
			);
			const link = document.createElement("a");
			link.href = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
			link.download = `${(title || "Graph").trim().replace(/[\\/:*?"<>|]+/g, "-") || "Graph"} histogram.xlsx`;
			document.body.append(link);
			link.click();
			link.remove();
			setTimeout(() => URL.revokeObjectURL(link.href), 1000);
			record(`Exported ${what} to Excel`);
		} catch {
			record(`Could not export ${what} to Excel`);
		}
	};

	useCommands({ save: () => save(), new: newGraph, add: openFinder });
	const copyNodes = async (ids: ReadonlySet<string>, what: string) => {
		const text = nodes.filter((node) => ids.has(node.id)).map((node) => `${node.obj.__apiName}\t${node.label ?? titleOf(node.obj, typeOf(node.obj.__apiName))}`).join("\n");
		try {
			if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
			await navigator.clipboard.writeText(text);
			record(`Copied ${what}`);
		} catch {
			record(`Could not copy ${what}`);
		}
	};

	const canvasKeys = useRef<(event: KeyboardEvent) => void>(undefined);
	canvasKeys.current = (event) => {
		const target = event.target as HTMLElement | null;
		if (event.defaultPrevented || target?.closest("input, textarea, select, [contenteditable=true], .bp6-dialog, .bp6-overlay-content, .gg-note")) return;
		if (isGraphSelectAllKey(event.key, event.ctrlKey, event.metaKey)) {
			event.preventDefault();
			setSelection(new Set(visible.map((node) => node.id)));
			return;
		}
		if (isGraphDeleteKey(event.key) && selection.size && !readOnly) {
			event.preventDefault();
			removeSelected();
			return;
		}
		if (event.key === "?") {
			event.preventDefault();
			shortcutsReturnFocus.current = document.activeElement instanceof HTMLElement || document.activeElement instanceof SVGElement ? document.activeElement : undefined;
			setShortcutsOpen(true);
			return;
		}
		if ((event.ctrlKey || event.metaKey) && event.code === "KeyS" && (event.shiftKey || event.altKey) && !(event.shiftKey && event.altKey) && selection.size) {
			event.preventDefault();
			void searchAround([...selection], undefined, undefined, event.altKey ? "onGraph" : undefined);
			return;
		}
		if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "c" && selection.size) {
			event.preventDefault();
			void copyNodes(selection, `${selection.size} ${selection.size === 1 ? "object" : "objects"}`);
			return;
		}
		if (event.key.toLowerCase() === "l" && !event.ctrlKey && !event.metaKey && !event.altKey) {
			event.preventDefault();
			const visibleIds = new Set(visible.map((node) => node.id));
			setSelection((current) => linkedSelection(current, edges, visibleIds, event.shiftKey));
		}
	};
	useEffect(() => {
		const listen = (event: KeyboardEvent) => canvasKeys.current?.(event);
		window.addEventListener("keydown", listen);
		return () => window.removeEventListener("keydown", listen);
	}, []);

	const selected = nodes.filter((n) => selection.has(n.id));
	const single = selected.length === 1 ? selected[0] : undefined;

	const histogramNodes = useMemo(() => nodes.filter((node) => !histogramScope || histogramScope.has(node.id)), [nodes, histogramScope]);

	const visibleTypes = useMemo(() => {
		const present = new Set(visible.map((n) => n.obj.__apiName));
		return types.filter((t) => present.has(t.apiName));
	}, [types, visible]);

	const countTypes = (items: Node[]) => {
		const counts = new Map<string, number>();
		for (const n of items) counts.set(n.obj.__apiName, (counts.get(n.obj.__apiName) ?? 0) + 1);
		return [...counts.entries()].sort((a, b) => b[1] - a[1]);
	};

	const typeCounts = countTypes(histogramNodes);
	const layerCounts = histogramScope ? countTypes(nodes) : typeCounts;

	const propertyCounts = useMemo(() => {
		const byProp = new Map<string, Map<string, string[]>>();
		for (const n of histogramNodes) {
			for (const [key, value] of propertiesOf(n.obj)) {
				if (value === null || value === undefined || value === "" || typeof value === "object") continue;
				const values = byProp.get(key) ?? new Map<string, string[]>();
				const text = String(value);
				values.set(text, [...(values.get(text) ?? []), n.id]);
				byProp.set(key, values);
			}
		}
		return [...byProp.entries()]
			.map(([key, values]) => ({ key, values: [...values.entries()].sort((a, b) => b[1].length - a[1].length) }))
			.sort((a, b) => a.key.localeCompare(b.key));
	}, [histogramNodes]);

	const timeline = useMemo(() => {
		const points: { name: string; date: Date; id: string }[] = [];
		for (const n of visible) {
			const type = types.find((t) => t.apiName === n.obj.__apiName);
			for (const [key, value] of propertiesOf(n.obj)) {
				const kind = type?.properties[key]?.dataType.type;
				const isDate = kind === "date" || kind === "timestamp" || (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value));
				const date = new Date(String(value));
				if (!isDate || Number.isNaN(date.getTime())) continue;
				points.push({ name: type?.properties[key]?.displayName ?? key, date, id: n.id });
			}
		}
		const names = [...new Set(points.map((p) => p.name))].sort();
		if (!points.length) return { names, bins: [], unit: "years", first: "", last: "" };
		const times = points.map((p) => p.date.getTime());
		const [first, last] = [new Date(Math.min(...times)), new Date(Math.max(...times))];
		const years = last.getUTCFullYear() - first.getUTCFullYear();
		const unit = years > 3 ? "years" : "months";
		const keyOf = (d: Date) => (unit === "years" ? d.getUTCFullYear() : d.getUTCFullYear() * 12 + d.getUTCMonth());
		const start = keyOf(first);
		const bins = Array.from({ length: keyOf(last) - start + 1 }, (_, i) => ({
			label: unit === "years" ? String(start + i) : new Date(Date.UTC(Math.floor((start + i) / 12), (start + i) % 12)).toLocaleDateString([], { month: "short", year: "2-digit", timeZone: "UTC" }),
			counts: new Map<string, number>(),
			ids: new Map<string, Set<string>>(),
		}));
		for (const p of points) {
			const bin = bins[keyOf(p.date) - start];
			bin.counts.set(p.name, (bin.counts.get(p.name) ?? 0) + 1);
			bin.ids.set(p.name, (bin.ids.get(p.name) ?? new Set()).add(p.id));
		}
		return { names, bins, unit, first: first.toLocaleDateString(), last: last.toLocaleDateString() };
	}, [visible, types]);

	const shownTimelineSeries = timeline.names.filter((name) => !hiddenSeries.has(name));
	const timelineAxis = countAxis(Math.max(0, ...timeline.bins.map((bin) => shownTimelineSeries.reduce((sum, name) => sum + (bin.counts.get(name) ?? 0), 0))));

	const toggleIn = (set: Set<string>, key: string) => {
		const next = new Set(set);
		next.has(key) ? next.delete(key) : next.add(key);
		return next;
	};

	const toScreen = (p: Point) => ({ x: size.w / 2 + pan.x + p.x * pan.k, y: size.h / 2 + pan.y + p.y * pan.k });

	const menuOpeningFocus = useRef<Element | null>(null);
	const menuToken = useRef<object>();
	const openMenu = async (event: React.MouseEvent) => {
		event.preventDefault();
		menuOpeningFocus.current = document.activeElement;
		menuReturnFocus.current = (event.target as Element).closest<HTMLElement>("[data-node]") ?? findControl.current?.querySelector<HTMLElement>("input, button") ?? undefined;
		const id = (event.target as Element).closest("[data-node]")?.getAttribute("data-node");
		if (id && !selection.has(id)) setSelection(new Set([id]));
		const selectedIds = id && !selection.has(id) ? new Set([id]) : selection;
		const sourceTypes = [...new Set(nodes.filter((node) => selectedIds.has(node.id)).map((node) => node.obj.__apiName))];
		const pending = { left: event.clientX, top: event.clientY, links: [] as LinkType[] };
		menuToken.current = pending;
		setMenu(pending);
		setMenuCounts(undefined);
		const links = (await Promise.all(sourceTypes.map((type) => linkTypes(type).catch(() => [] as LinkType[])))).flat();
		setMenu((current) => current === pending ? { ...pending, links } : current);
		const known = new Set(nodes.map((node) => node.id));
		const sources = nodes.filter((node) => selectedIds.has(node.id));
		const counts = await countRelatedObjects(sources, known).catch(() => undefined);
		if (counts) setMenuCounts((current) => (menuToken.current === pending ? counts : current));
	};

	const [bucketMenu, setBucketMenu] = useState<{ left: number; top: number; ids: Set<string>; labels: string[] }>();
	const bucketSelection = useRef<{ selection: Set<string>; buckets: { key: string; label: string; ids: string[] }[] }>();
	const selectHistogramBucket = (key: string, ids: string[], label: string, additive: boolean) => {
		const next = selectBucket(selection, ids, additive);
		const previous = additive && bucketSelection.current?.selection === selection ? bucketSelection.current.buckets : [];
		const buckets = previous.filter((bucket) => bucket.key !== key && bucket.ids.every((id) => next.has(id)));
		if (ids.every((id) => next.has(id))) buckets.push({ key, label, ids });
		bucketSelection.current = { selection: next, buckets };
		setSelection(next);
	};
	const bucketReturnFocus = useRef<HTMLElement>();
	const activeMenuClass = menu ? ".gg-context-menu:not(.gg-bucket-menu)" : bucketMenu ? ".gg-bucket-menu" : undefined;
	useEffect(() => {
		if (!activeMenuClass) return;
		let pendingSubmenu: HTMLElement | undefined;
		const enterSubmenu = (trigger: HTMLElement) => {
			if (document.activeElement !== trigger) return;
			const submenu = trigger.parentElement?.querySelector<HTMLElement>(":scope > .bp6-overlay .bp6-popover-content > ul");
			const item = submenu?.querySelector<HTMLElement>("[role=menuitem]:not([aria-disabled=true]), button:not([disabled])");
			if (!item) return;
			observer.disconnect();
			pendingSubmenu = undefined;
			item.focus();
		};
		const observer = new MutationObserver(() => {
			if (pendingSubmenu) enterSubmenu(pendingSubmenu);
		});
		const closeOnEscape = (event: KeyboardEvent) => {
			observer.disconnect();
			pendingSubmenu = undefined;
			if (event.key === "Escape") {
				event.preventDefault();
				event.stopPropagation();
				const activeBeforeClose = document.activeElement;
				const preserveFocus = !!activeBeforeClose?.matches("button, input, textarea, select, [data-node], [contenteditable=true]") && !activeBeforeClose.closest(activeMenuClass);
				if (activeMenuClass !== ".gg-bucket-menu") {
					setMenu(undefined);
				} else {
					setBucketMenu(undefined);
				}
				if (!preserveFocus) {
					const target = activeMenuClass !== ".gg-bucket-menu" ? menuReturnFocus.current : bucketReturnFocus.current;
					(target?.isConnected ? target : closeHelper.current)?.focus();
				}
				return;
			}
			if (event.key === "Tab" && !event.defaultPrevented) {
				const portal = (event.target instanceof Element ? event.target : document.activeElement)?.closest<HTMLElement>(".bp6-portal");
				if (!portal?.querySelector(activeMenuClass)) return;
				portal.inert = true;
				const target = activeMenuClass !== ".gg-bucket-menu" ? menuReturnFocus.current : bucketReturnFocus.current;
				if (activeMenuClass !== ".gg-bucket-menu") setMenu(undefined);
				else setBucketMenu(undefined);
				target?.isConnected ? target.focus() : closeHelper.current?.focus();
				return;
			}
			if (!["ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft"].includes(event.key)) return;
			const root = document.querySelector<HTMLElement>(`${activeMenuClass} .gg-menu`);
			const active = document.activeElement;
			if (!root || !(active instanceof HTMLElement) || !root.contains(active)) return;
			const scope = active.closest("ul") ?? root;
			if (event.key === "ArrowRight") {
				if (!active.matches('.bp6-submenu > .bp6-popover-target[role="menuitem"]')) return;
				const wrapper = active.parentElement;
				if (!wrapper) return;
				event.preventDefault();
				pendingSubmenu = active;
				observer.observe(wrapper, { childList: true, subtree: true });
				enterSubmenu(active);
				return;
			}
			if (event.key === "ArrowLeft") {
				if (active.closest(".gg-swatches") || scope === root) return;
				const parent = scope.closest(".bp6-overlay")?.parentElement?.querySelector<HTMLElement>(":scope > .bp6-popover-target");
				if (!parent || !root.contains(parent)) return;
				event.preventDefault();
				parent.focus();
				return;
			}
			const items = [...(scope?.querySelectorAll<HTMLElement>("[role=menuitem]:not([aria-disabled=true])") ?? [])].filter((item) => item.closest("ul") === scope);
			if (!items.length) return;
			event.preventDefault();
			const current = items.indexOf(document.activeElement as HTMLElement);
			const next = event.key === "ArrowDown" ? (current + 1) % items.length : (current <= 0 ? items.length - 1 : current - 1);
			items[next]?.focus();
		};
		const popped = () => {
			for (const portal of document.querySelectorAll<HTMLElement>(".bp6-portal")) {
				if (portal.querySelector(".gg-context-menu")) portal.inert = true;
			}
			if (activeMenuClass !== ".gg-bucket-menu") setMenu(undefined);
			else setBucketMenu(undefined);
		};
		document.addEventListener("keydown", closeOnEscape, true);
		window.addEventListener("popstate", popped);
		return () => {
			observer.disconnect();
			document.removeEventListener("keydown", closeOnEscape, true);
			window.removeEventListener("popstate", popped);
		};
	}, [activeMenuClass]);

	const [timeWindows, setTimeWindows] = useState<{ id: number; from: number; to: number }[]>([]);
	const windowDrag = useRef<{ id: number; anchor: number; moved: boolean; last?: number }>(undefined);
	const [timeViewState, setTimeViewState] = useState<{ from: number; to: number }>();
	const panDrag = useRef<{ x: number; from: number; moved: boolean }>(undefined);
	const timeView = timeViewState && timeViewState.to < timeline.bins.length ? timeViewState : fullTimeView(timeline.bins.length);
	const zoomTimeline = (factor: number, focus = (timeView.from + timeView.to) / 2) => setTimeViewState(zoomTimeView(timeView, timeline.bins.length, focus, factor));
	const zoomLatest = useRef(zoomTimeline);
	zoomLatest.current = zoomTimeline;
	const timeViewLatest = useRef(timeView);
	timeViewLatest.current = timeView;
	const nextWindow = useRef(1);
	useEffect(() => {
		if (drawer !== "timeline") {
			setTimeWindows([]);
			setTimeViewState(undefined);
		}
	}, [drawer]);
	useEffect(() => {
		const chart = timelineChart.current;
		if (drawer !== "timeline" || !chart) return;
		const onWheel = (event: WheelEvent) => {
			event.preventDefault();
			const rect = chart.getBoundingClientRect();
			const view = timeViewLatest.current;
			const focus = timeViewBin(view, (event.clientX - rect.left - 8) / Math.max(1, rect.width - 16));
			zoomLatest.current(event.deltaY < 0 ? 1.5 : 1 / 1.5, focus);
		};
		const onMenu = (event: MouseEvent) => {
			if (!(event.target as Element).closest(".gg-window")) event.preventDefault();
		};
		chart.addEventListener("wheel", onWheel, { passive: false });
		chart.addEventListener("contextmenu", onMenu);
		return () => {
			chart.removeEventListener("wheel", onWheel);
			chart.removeEventListener("contextmenu", onMenu);
		};
	}, [drawer]);
	const binAt = (event: React.PointerEvent<HTMLElement>) => {
		const rect = event.currentTarget.getBoundingClientRect();
		const inner = Math.max(1, rect.width - 16);
		return timeViewBin(timeView, (event.clientX - rect.left - 8) / inner);
	};
	const windowIds = (from: number, to: number) => {
		const ids = new Set<string>();
		for (const bin of timeline.bins.slice(from, to + 1)) {
			for (const [name, members] of bin.ids) {
				if (hiddenSeries.has(name)) continue;
				for (const id of members) ids.add(id);
			}
		}
		return ids;
	};
	const allWindowIds = (windows: { from: number; to: number }[]) => {
		const ids = new Set<string>();
		for (const window of windows) for (const id of windowIds(window.from, window.to)) ids.add(id);
		return ids;
	};
	const [listMembers, setListMembers] = useState<BrowserListMember[]>();
	const listOpen = !!listMembers;
	useEffect(() => {
		if (!listOpen) return;
		const popped = () => setListMembers(undefined);
		window.addEventListener("popstate", popped);
		return () => window.removeEventListener("popstate", popped);
	}, [listOpen]);
	const openBucketMenu = (event: React.MouseEvent<HTMLElement>, ids: Iterable<string>, label: string, useCurrentSelection = true, key?: string) => {
		event.preventDefault();
		if (readOnly) return;
		const members = [...ids];
		const preserve = useCurrentSelection && members.every((id) => selection.has(id));
		const target = new Set(preserve ? selection : members);
		const tracked = preserve && bucketSelection.current?.selection === selection ? bucketSelection.current.buckets : [];
		const buckets = key && tracked.some((bucket) => bucket.key === key) ? tracked : key ? [{ key, label, ids: members }] : [];
		bucketSelection.current = { selection: target, buckets };
		setSelection(target);
		bucketReturnFocus.current = event.currentTarget;
		setBucketMenu({ left: event.clientX, top: event.clientY, ids: target, labels: buckets.length ? buckets.map((bucket) => bucket.label) : [label] });
	};
	const onBucketKey = (event: React.KeyboardEvent<HTMLElement>) => {
		if (!isGraphContextKey(event.key, event.shiftKey)) return;
		const bounds = event.currentTarget.getBoundingClientRect();
		event.preventDefault();
		event.currentTarget.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: bounds.left, clientY: bounds.bottom }));
	};
	const linkVisibleIds = new Set(visible.map((node) => node.id));
	const linkedTypeRows = menu ? linkedByType(selection, edges, linkVisibleIds, (id) => nodes.find((node) => node.id === id)?.obj.__apiName ?? id) : [];
	const linkedLabelRows = menu ? linkedByLabel(selection, edges, linkVisibleIds) : [];
	const menuIds = menu ? [...selection] : [];
	const menuCount = menuIds.length;

	const helpers: { id: Helper; icon: IconName; label: string }[] = [
		{ id: "histogram", icon: "horizontal-bar-chart", label: "Histogram" },
		{ id: "selection", icon: "info-sign", label: "Selection" },
		{ id: "history", icon: "history", label: "History" },
		{ id: "layers", icon: "layers", label: "Layers" },
		{ id: "graphs", icon: "folder-open", label: "Graphs" },
	];

	const minimap = useMemo(() => {
		if (!nodes.length) return undefined;
		const xs = nodes.map((n) => n.x);
		const ys = nodes.map((n) => n.y);
		const [x0, x1, y0, y1] = [Math.min(...xs) - 60, Math.max(...xs) + 60, Math.min(...ys) - 60, Math.max(...ys) + 60];
		const k = Math.min(108 / (x1 - x0), 68 / (y1 - y0));
		return { x0, y0, k };
	}, [nodes]);

	return (
		<div className="gg-graph">
			<div className="gg-stage">
				<svg
					ref={svg}
					className="gg-canvas"
					role="application"
					aria-label="Graph canvas"
					onContextMenu={readOnly ? (event) => event.preventDefault() : openMenu}
					onDragOver={(event) => {
						if (readOnly) return;
						const fromFinder = event.dataTransfer.types.includes(graphImportType);
						if (!fromFinder && !event.dataTransfer.types.includes("text/uri-list")) return;
						event.preventDefault();
						const stale = fromFinder && draggedObjects.current?.generation !== openGeneration.current;
						event.dataTransfer.dropEffect = stale || openingGraph || graphLoadFailed || hydrationBlocked.current ? "none" : "copy";
					}}
					onDrop={async (event) => {
						if (readOnly) return;
						const fromFinder = event.dataTransfer.types.includes(graphImportType);
						const ref = fromFinder ? undefined : objectRefFromDrop(event.dataTransfer.getData("text/uri-list"), location.origin);
						if (!fromFinder && !event.dataTransfer.types.includes("text/uri-list")) return;
						event.preventDefault();
						if (openingGraph || graphLoadFailed || hydrationBlocked.current || (!fromFinder && !ref)) return;
						const rect = event.currentTarget.getBoundingClientRect();
						const x = (event.clientX - rect.left - size.w / 2 - pan.x) / pan.k;
						const y = (event.clientY - rect.top - size.h / 2 - pan.y) / pan.k;
						if (fromFinder) {
							const staged = draggedObjects.current;
							draggedObjects.current = undefined;
							if (staged?.generation !== openGeneration.current) return;
							addObjects(staged.payload.objects, staged.payload.links, { x, y }, true, true);
							return;
						}
						const generation = openGeneration.current;
						try {
							const object = await getObject(ref.type, ref.pk);
							if (generation === openGeneration.current) addObjects([object], [], { x, y }, true, true);
						} catch {
							if (generation === openGeneration.current) record("Could not add the dropped object");
						}
					}}
					onPointerDown={(event) => {
						if (event.button !== 0 && event.button !== 1) return;
						if (event.button === 1) event.preventDefault();
						const target = (event.target as Element).closest("[data-node],[data-note]");
						const id = target?.getAttribute("data-node") ?? target?.getAttribute("data-note") ?? undefined;
						(event.currentTarget as Element).setPointerCapture(event.pointerId);
						lastNode.current = target?.hasAttribute("data-node") ? (id ?? undefined) : undefined;
						if (id && event.button === 0) {
							const isNote = target?.hasAttribute("data-note");
							const item = isNote ? notes.find((x) => x.id === id) : nodes.find((x) => x.id === id);
							const nextSelection = event.shiftKey || event.metaKey || event.ctrlKey ? toggleIn(selection, id) : selection.has(id) ? selection : new Set([id]);
							drag.current = { kind: isNote ? "note" : "node", id, moving: nextSelection.has(id) && !readOnly ? new Set(nextSelection) : new Set(), x: event.clientX, y: event.clientY, ox: item?.x ?? 0, oy: item?.y ?? 0, moved: false };
							setSelection(nextSelection);
							return;
						}
						drag.current = { kind: event.button === 1 || event.altKey ? "pan" : "marquee", x: event.clientX, y: event.clientY, ox: pan.x, oy: pan.y, moved: false };
					}}
					onPointerMove={(event) => {
						const d = drag.current;
						if (!d) return;
						const dx = event.clientX - d.x;
						const dy = event.clientY - d.y;
						if (Math.abs(dx) + Math.abs(dy) > 2) d.moved = true;
						if (d.kind === "marquee") {
							const rect = event.currentTarget.getBoundingClientRect();
							if (d.moved) setMarquee(marqueeBounds({ x: d.x - rect.left, y: d.y - rect.top }, { x: event.clientX - rect.left, y: event.clientY - rect.top }));
							return;
						}
						if (d.kind === "pan") {
							setPan((p) => ({ ...p, x: d.ox + dx, y: d.oy + dy }));
							return;
						}
						if (d.kind === "note") {
							if (readOnly) return;
							setNotes((all) => all.map((n) => (n.id === d.id ? { ...n, x: d.ox + dx / pan.k, y: d.oy + dy / pan.k } : n)));
							return;
						}
						if (!d.moved || !d.moving?.size) return;
						setNodes((all) => {
							const anchor = all.find((x) => x.id === d.id);
							if (!anchor) return all;
							const sx = d.ox + dx / pan.k - anchor.x;
							const sy = d.oy + dy / pan.k - anchor.y;
							return all.map((n) => (d.moving?.has(n.id) ? { ...n, x: n.x + sx, y: n.y + sy } : n));
						});
					}}
					onPointerUp={(event) => {
						const d = drag.current;
						drag.current = undefined;
						if (d?.kind !== "marquee") return;
						setMarquee(undefined);
						const rect = event.currentTarget.getBoundingClientRect();
						const box = marqueeBounds({ x: d.x - rect.left, y: d.y - rect.top }, { x: event.clientX - rect.left, y: event.clientY - rect.top });
						const hits = d.moved ? visible.filter((n) => marqueeContains(box, toScreen(n))).map((n) => n.id) : [];
						const additive = event.ctrlKey || event.metaKey || event.shiftKey;
						setSelection((current) => new Set([...(additive ? current : []), ...hits]));
					}}
					onPointerCancel={() => {
						drag.current = undefined;
						setMarquee(undefined);
					}}
					onLostPointerCapture={() => {
						drag.current = undefined;
						setMarquee(undefined);
					}}
					onDoubleClick={() => {
						if (readOnly) return;
						const node = nodes.find((n) => n.id === lastNode.current);
						if (node) window.open(browserHref(node.obj), "_blank");
					}}
				>
					<defs>
						<pattern id="gg-dots" width={24 * pan.k} height={24 * pan.k} x={size.w / 2 + pan.x} y={size.h / 2 + pan.y} patternUnits="userSpaceOnUse">
							<circle cx="1" cy="1" r="1" className="gg-dot" />
						</pattern>
					</defs>
					<rect width="100%" height="100%" fill="url(#gg-dots)" />
					<g transform={`translate(${size.w / 2 + pan.x},${size.h / 2 + pan.y}) scale(${pan.k})`}>
						{edges.map((e) => {
							const a = visible.find((n) => n.id === e.from);
							const b = visible.find((n) => n.id === e.to);
							if (!a || !b) return null;
							const active = selection.has(a.id) || selection.has(b.id);
							return (
								<g key={e.id} className={`gg-edge${active ? " gg-active" : ""}`}>
									<line x1={a.x} y1={a.y} x2={b.x} y2={b.y} style={{ stroke: e.color, strokeWidth: e.width }} strokeDasharray={dashes[e.dash ?? "solid"]} />
									{edgeLabels && pan.k > 0.6 && (
										<text x={(a.x + b.x) / 2} y={(a.y + b.y) / 2 + 3} textAnchor="middle">
											{e.label}
										</text>
									)}
								</g>
							);
						})}
						{visible.map((n) => {
							const type = typeOf(n.obj.__apiName);
							const { icon, color } = visualOf(type?.apiName, type);
							const s = n.size ?? 4;
							const half = 14 + s * 2;
							const label = n.label ?? titleOf(n.obj, type);
							const borderColors = selectionBorderColors(savedSelections, hiddenBorders, n.id);
							const borderInset = half + 3;
							return (
								<g
									key={n.id}
									data-node={n.id}
									transform={`translate(${n.x},${n.y})`}
									className={`gg-node${selection.has(n.id) ? " gg-selected" : ""}`}
									role="button"
									tabIndex={0}
									aria-label={label}
									aria-pressed={selection.has(n.id)}
									onKeyDown={(event) => {
										if (isGraphContextKey(event.key, event.shiftKey)) {
											const bounds = event.currentTarget.getBoundingClientRect();
											event.preventDefault();
											event.currentTarget.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: bounds.right, clientY: bounds.top }));
											return;
										}
										if (event.key === "Escape") {
											event.preventDefault();
											setSelection(new Set());
											return;
										}
										if (event.key !== "Enter" && event.key !== " ") return;
										event.preventDefault();
										setSelection((s) => selectGraphNode(s, n.id, event.shiftKey || event.metaKey || event.ctrlKey));
									}}
								>
									<rect x={-half} y={-half} width={half * 2} height={half * 2} rx={2} className="gg-tile" />
									{selectionBorderSegments(borderColors, borderInset * 8).map((segment) => (
										<rect
											key={segment.color}
											data-selection-border={segment.color}
											className="gg-selection-border"
											x={-borderInset}
											y={-borderInset}
											width={borderInset * 2}
											height={borderInset * 2}
											rx={3}
											stroke={segment.color}
											strokeDasharray={segment.dash}
											strokeDashoffset={segment.offset}
										/>
									))}
									<g transform={`translate(${-half * 0.6},${-half * 0.6}) scale(${(half * 1.2) / 20})`}>
										<IconFor name={icon} size={20} color={n.color ?? color} />
									</g>
									<NodeLabel label={label} y={half + 3} />
								</g>
							);
						})}
					</g>
					{marquee && <rect {...marquee} fill="#4589c9" fillOpacity={0.15} stroke="#4589c9" pointerEvents="none" />}
				</svg>
				{notes.map((n) => {
					const p = toScreen(n);
					return (
						<div
							key={n.id}
							data-note={n.id}
							className={`gg-note${selection.has(n.id) ? " gg-selected" : ""}`}
							style={{ left: p.x, top: p.y }}
							onPointerDown={(event) => {
								if (event.button !== 0 || event.target !== event.currentTarget) return;
								event.currentTarget.setPointerCapture(event.pointerId);
								const nextSelection = event.shiftKey || event.metaKey || event.ctrlKey ? toggleIn(selection, n.id) : new Set([n.id]);
								drag.current = { kind: "note", id: n.id, moving: nextSelection.has(n.id) && !readOnly ? new Set([n.id]) : new Set(), x: event.clientX, y: event.clientY, ox: n.x, oy: n.y, moved: false };
								setSelection(nextSelection);
							}}
							onPointerMove={(event) => {
								const active = drag.current;
								if (active?.kind !== "note" || active.id !== n.id || !active.moving?.has(n.id)) return;
								const dx = event.clientX - active.x;
								const dy = event.clientY - active.y;
								if (!active.moved && Math.abs(dx) + Math.abs(dy) <= 2) return;
								active.moved = true;
								setNotes((all) => all.map((note) => note.id === n.id ? { ...note, x: active.ox + dx / pan.k, y: active.oy + dy / pan.k } : note));
							}}
							onLostPointerCapture={() => {
								if (drag.current?.kind === "note" && drag.current.id === n.id) drag.current = undefined;
							}}
						>
							<EditableText
								multiline
								disabled={readOnly}
								value={n.text}
								onChange={(text) => setNotes((all) => all.map((x) => (x.id === n.id ? { ...x, text } : x)))}
							/>
						</div>
					);
				})}
				{!nodes.length && !notes.length && !openingGraph && !graphLoadFailed ? (
					<div className="gg-empty gg-empty-action">
						<NonIdealState
							icon="graph"
							title="This graph is empty, add objects to get started."
							action={readOnly ? undefined : <Button intent="primary" icon="add" text="Add objects" onClick={openFinder} />}
						/>
					</div>
				) : nodes.length && !visible.length ? (
					<div className="gg-empty gg-empty-action">
						<NonIdealState
							icon="filter-remove"
							title="No objects are visible"
							description="Clear the current filters to show this graph."
							action={<Button text="Clear filters" onClick={() => { setHidden(new Set()); setSelectionFilter(undefined); (closeHelper.current ?? findControl.current?.querySelector<HTMLElement>("input, button"))?.focus(); }} />}
						/>
					</div>
				) : null}
				{!readOnly && <div className="gg-top">
					{toolbarOpen ? (
						<div className="gg-toolbar">
							<Group label="Organize">
								<Drop label="Layout" icon="layout-auto">
									<Menu>
										<MenuItem icon="layout" text="Force" onClick={() => layout("force")} />
										<MenuItem icon="layout-circle" text="Circle" onClick={() => layout("circle")} />
										<MenuItem icon="layout-grid" text="Grid" onClick={() => layout("grid")} />
										<MenuItem icon="layout-hierarchy" text="Hierarchy, top to bottom" onClick={() => layout("hierarchy-down")} />
										<MenuItem icon="diagram-tree" text="Hierarchy, left to right" onClick={() => layout("hierarchy-right")} />
										<MenuItem icon="layout-linear" text="Horizontal row" onClick={() => layout("row")} />
										<MenuItem icon="column-layout" text="Vertical column" onClick={() => layout("column")} />
										<MenuItem icon="layout-circle" text="Radial" onClick={() => layout("radial")} />
										<MenuItem icon="layout-group-by" text={layoutOptions.clusterBy ? `Cluster by ${propertyDisplayName(types, layoutOptions.clusterBy)}` : "Cluster by type"} onClick={() => layout("cluster")} />
										<MenuItem icon="scatter-plot" text="Cartesian" disabled={!layoutOptions.xProperty && !layoutOptions.yProperty} onClick={() => layout("cartesian")} />
										<MenuDivider />
										<MenuItem
											icon="cog"
											text="Layout options…"
											onClick={(event) => {
												layoutOptionsReturn.current = document.querySelector<HTMLElement>(`.gg-drop[aria-label="Layout"]`) ?? (event.currentTarget as HTMLElement);
												setLayoutOptionsOpen(true);
											}}
										/>
									</Menu>
								</Drop>
								<Drop label="Layers" icon="layers">
									<Menu>
										<MenuItem icon="eye-open" text="Show all types" onClick={() => setHidden(new Set())} />
										<MenuItem icon={edgeLabels ? "tick" : "blank"} text="Link labels" onClick={() => setEdgeLabels(!edgeLabels)} />
										<MenuItem icon="layers" text="Open layers" onClick={() => setHelper("layers")} />
									</Menu>
								</Drop>
							</Group>
							<Group label="Annotations">
								<Tooltip content="Add text" compact placement="bottom">
									<Button variant="minimal" size="small" icon="new-text-box" aria-label="Add text" onClick={(event) => addNote(event.detail === 0)} />
								</Tooltip>
								<Tooltip content="Link selected objects" compact placement="bottom">
									<Button variant="minimal" size="small" icon="new-link" aria-label="Link selected objects" disabled={selected.length < 2} onClick={linkSelected} />
								</Tooltip>
							</Group>
							<div className="gg-group gg-styling">
								<Group label="Node styling">
									<Drop label="Node color" icon={<span className="gg-chip" style={{ background: single?.color ?? "#8F99A8" }} />}>
										<Swatches onPick={(color) => styleNodes({ color })} />
									</Drop>
									<Drop label="Node size" icon={<span className="gg-num">{single?.size ?? 4}</span>}>
										<Menu>
											{[1, 2, 3, 4, 5, 6, 7, 8].map((s) => (
												<MenuItem key={s} text={String(s)} onClick={() => styleNodes({ size: s })} />
											))}
										</Menu>
									</Drop>
								</Group>
								<Group label="Link styling">
									<Drop label="Link color" icon={<span className="gg-chip" style={{ background: "#8F99A8" }} />}>
										<Swatches onPick={(color) => styleLinks({ color })} />
									</Drop>
									<Drop label="Link style" icon="minus">
										<Menu>
											<MenuItem text="Solid" onClick={() => styleLinks({ dash: "solid" })} />
											<MenuItem text="Dashed" onClick={() => styleLinks({ dash: "dashed" })} />
											<MenuItem text="Dotted" onClick={() => styleLinks({ dash: "dotted" })} />
										</Menu>
									</Drop>
									<Drop label="Link width" icon={<span className="gg-num">1px</span>}>
										<Menu>
											{[1, 2, 3, 4].map((w) => (
												<MenuItem key={w} text={`${w}px`} onClick={() => styleLinks({ width: w })} />
											))}
										</Menu>
									</Drop>
								</Group>
							</div>
							<Button ref={toolbarToggle} variant="minimal" className="gg-collapse" icon="chevron-left" aria-label="Collapse toolbar" onClick={toggleToolbar} />
						</div>
					) : (
						<div className="gg-toolbar gg-toolbar-closed">
							<Button ref={toolbarToggle} variant="minimal" className="gg-collapse" icon="chevron-right" aria-label="Expand toolbar" onClick={toggleToolbar} />
						</div>
					)}
					<div ref={findControl} className={`gg-find${findOpen ? "" : " gg-find-closed"}`}>
						{findOpen ? (
							<GraphImport
								disabled={openingGraph || graphLoadFailed}
								onImport={(payload) => {
									if (hydrationBlocked.current) return;
									addObjects(payload.objects, payload.links, { x: -pan.x / pan.k, y: -pan.y / pan.k }, false, true);
								}}
								onDragObjects={(payload) => { draggedObjects.current = payload.objects.length ? { payload, generation: openGeneration.current } : undefined; }}
							/>
						) : (
							<Button variant="minimal" size="small" icon="add" text="Add objects" onClick={toggleFinder} />
						)}
						{findOpen && <Button variant="minimal" size="small" icon="chevron-left" aria-label="Collapse search" onClick={toggleFinder} />}
					</div>
					{(selectionFilter || hidden.size > 0) && (visible.length > 0 || !nodes.length) && (
						<section
							className="gg-filters"
							aria-label="Applied filters"
							onKeyUp={(event) => {
								const remove = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>(".bp6-tag-remove");
								if (!remove || (event.key !== "Enter" && event.key !== " ")) return;
								event.stopPropagation();
								remove.click();
							}}
						>
							{selectionFilter && (
								<Tag
									onRemove={() => {
										setSelectionFilter(undefined);
										record("Removed the selection filter");
									}}
								>
									{`Selection: ${selectionFilter.size} ${selectionFilter.size === 1 ? "object" : "objects"}`}
								</Tag>
							)}
							{[...hidden].map((apiName) => (
								<Tag key={apiName} onRemove={() => setHidden(toggleIn(hidden, apiName))}>{`Hidden: ${typeOf(apiName)?.displayName ?? apiName}`}</Tag>
							))}
							<Button
								variant="minimal"
								size="small"
								text="Clear filters"
								onClick={() => {
									setHidden(new Set());
									setSelectionFilter(undefined);
									requestAnimationFrame(() => findControl.current?.querySelector<HTMLElement>("input, button")?.focus());
								}}
							/>
						</section>
					)}
					{(openingGraph || busy) && <output className="gg-operation-status">{openingGraph ? "Loading graph…" : "Searching around selected objects…"}</output>}
					{graphLoadFailed && <div className="gg-operation-status" role="alert">Could not load graph. Reopen the graph to retry.</div>}
				</div>}
				<div ref={drawerToggles} className="gg-corner gg-corner-left">
					<Tooltip content="Table" compact placement="top" popoverClassName="gg-view-tooltip" renderTarget={({ isOpen: _tooltipOpen, ...targetProps }) => (
						<Button {...targetProps} size="small" icon="th" aria-label="Table" aria-expanded={drawer === "table"} aria-controls={drawer === "table" ? "graph-drawer" : undefined} active={drawer === "table"} onClick={() => { setTimelineMaximized(false); setDrawer(drawer === "table" ? undefined : "table"); }} />
					)} />
					<Tooltip content="Fit to screen" compact placement="top" popoverClassName="gg-view-tooltip">
						<Button size="small" icon="zoom-to-fit" aria-label="Fit to screen" onClick={fit} />
					</Tooltip>
					<Tooltip content="Timeline" compact placement="top" popoverClassName="gg-view-tooltip" renderTarget={({ isOpen: _tooltipOpen, ...targetProps }) => (
						<Button {...targetProps} size="small" icon="time" aria-label="Timeline" aria-expanded={drawer === "timeline"} aria-controls={drawer === "timeline" ? "graph-drawer" : undefined} active={drawer === "timeline"} onClick={() => { if (drawer === "timeline") setTimelineMaximized(false); setDrawer(drawer === "timeline" ? undefined : "timeline"); }} />
					)} />
				</div>
				<div className={`gg-corner gg-corner-right${drawer ? " gg-hidden" : ""}`}>
					{minimap && (
						<svg className="gg-minimap" width={120} height={80} aria-hidden="true">
							{visible.map((n) => (
								<rect key={n.id} x={6 + (n.x - minimap.x0) * minimap.k - 2} y={6 + (n.y - minimap.y0) * minimap.k - 2} width={4} height={4} className={selection.has(n.id) ? "gg-mini-sel" : undefined} />
							))}
						</svg>
					)}
					<div className="gg-zoom">
						<Button variant="minimal" size="small" icon="zoom-in" aria-label="Zoom in" onClick={() => setPan((camera) => zoomCamera(camera, 1.2))} />
						<Button variant="minimal" size="small" icon="zoom-to-fit" aria-label="Fit" onClick={fit} />
						<Button variant="minimal" size="small" icon="zoom-out" aria-label="Zoom out" onClick={() => setPan((camera) => zoomCamera(camera, 1 / 1.2))} />
					</div>
				</div>
				{drawer && (
					<section id="graph-drawer" className={drawer === "timeline" ? "gg-drawer gg-timeline-drawer" : "gg-drawer"} data-maximized={drawer === "timeline" && timelineMaximized ? "true" : undefined} aria-label={drawer === "table" ? "Table" : "Timeline"}>
						<header>
							<strong>{drawer === "table" ? "Table" : "Timeline"}</strong>
							<span className="gg-sub">
								{drawer === "table"
									? `${visible.length} objects`
									: timeline.names.length
										? `Showing ${timeline.first} to ${timeline.last}`
										: "No dates on this graph"}
							</span>
							{drawer === "timeline" && <span className="gg-sub gg-push">Bin size: {timeline.unit}</span>}
							{drawer === "timeline" && (
								<Button
									variant="minimal"
									size="small"
									icon={timelineMaximized ? "minimize" : "maximize"}
									aria-label={timelineMaximized ? "Restore Timeline" : "Maximize Timeline"}
									aria-pressed={timelineMaximized}
									onClick={() => setTimelineMaximized((current) => !current)}
								/>
							)}
							<Button variant="minimal" size="small" icon="cross" aria-label="Close" className={drawer === "table" ? "gg-push" : undefined} onClick={() => { drawerToggles.current?.querySelector<HTMLButtonElement>("button[aria-expanded=true]")?.focus(); setTimelineMaximized(false); setDrawer(undefined); }} />
						</header>
						{drawer === "table" && (
							<div className="gg-drawer-body">
								<HTMLTable compact interactive className="gg-table">
									<thead>
										<tr>
											<th>Title</th>
											<th>Type</th>
											<th>Links</th>
										</tr>
									</thead>
									<tbody>
										{visible.map((n) => {
											const type = typeOf(n.obj.__apiName);
											return (
												<tr
													key={n.id}
													className={selection.has(n.id) ? "gg-row-selected" : undefined}
													tabIndex={0}
													aria-selected={selection.has(n.id)}
													onClick={(event) => setSelection((current) => selectGraphNode(current, n.id, event.shiftKey || event.metaKey || event.ctrlKey))}
													onKeyDown={(event) => {
														if ((event.key !== "Enter" && event.key !== " ") || isSearchShortcut(event)) return;
														event.preventDefault();
														setSelection((current) => selectGraphNode(current, n.id, event.shiftKey || event.metaKey || event.ctrlKey));
													}}
												>
													<td>{n.label ?? titleOf(n.obj, type)}</td>
													<td>{type?.displayName ?? n.obj.__apiName}</td>
													<td>{edges.filter((e) => e.from === n.id || e.to === n.id).length}</td>
												</tr>
											);
										})}
									</tbody>
								</HTMLTable>
							</div>
						)}
						{drawer === "timeline" && (
							<div className="gg-drawer-body gg-timeline">
								<div
									className="gg-chart"
									ref={timelineChart}
									onPointerDown={(event) => {
										const target = event.target as Element;
										if (target.closest(".gg-chart-zoom")) return;
										if (event.button === 2 && !target.closest(".gg-window") && timeline.bins.length) {
											event.currentTarget.setPointerCapture(event.pointerId);
											panDrag.current = { x: event.clientX, from: timeView.from, moved: false };
											return;
										}
										if (event.button !== 0 || !timeline.bins.length || target.closest(".gg-window")) return;
										event.currentTarget.setPointerCapture(event.pointerId);
										windowDrag.current = { id: nextWindow.current++, anchor: binAt(event), moved: false };
									}}
									onPointerMove={(event) => {
										const pan = panDrag.current;
										if (pan) {
											const span = timeView.to - timeView.from + 1;
											const perBin = Math.max(1, event.currentTarget.getBoundingClientRect().width - 16) / span;
											const shift = Math.round((pan.x - event.clientX) / perBin);
											const moved = panTimeView({ from: pan.from, to: pan.from + span - 1 }, timeline.bins.length, shift);
											if (shift !== 0) pan.moved = true;
											setTimeViewState(moved);
											return;
										}
										const drag = windowDrag.current;
										if (!drag) return;
										const at = binAt(event);
										if (at !== drag.anchor) drag.moved = true;
										if (drag.moved) {
											drag.last = at;
											const range = { id: drag.id, from: Math.min(at, drag.anchor), to: Math.max(at, drag.anchor) };
											setTimeWindows((all) => (all.some((window) => window.id === drag.id) ? all.map((window) => (window.id === drag.id ? range : window)) : [...all, range]));
										}
									}}
									onPointerUp={() => {
										panDrag.current = undefined;
										const drag = windowDrag.current;
										windowDrag.current = undefined;
										if (!drag?.moved || drag.last === undefined) return;
										const range = { id: drag.id, from: Math.min(drag.last, drag.anchor), to: Math.max(drag.last, drag.anchor) };
										setSelection(allWindowIds([...timeWindows.filter((window) => window.id !== drag.id), range]));
									}}
									onLostPointerCapture={() => {
										panDrag.current = undefined;
										windowDrag.current = undefined;
									}}
								>
									<div className="gg-chart-zoom">
										<Button variant="minimal" size="small" icon="plus" aria-label="Zoom timeline in" disabled={timeView.to - timeView.from < 1} onClick={() => zoomTimeline(1.5)} />
										<Button variant="minimal" size="small" icon="minus" aria-label="Zoom timeline out" disabled={timeView.to - timeView.from + 1 >= timeline.bins.length} onClick={() => zoomTimeline(1 / 1.5)} />
									</div>
									{timeWindows.filter((window) => window.to < timeline.bins.length && window.to >= timeView.from && window.from <= timeView.to).map((window) => (
										<div
											key={window.id}
											className="gg-window"
											role="group"
											tabIndex={0}
											aria-label={`Time window ${timeline.bins[window.from].label} to ${timeline.bins[window.to].label}`}
											style={{ left: `calc(8px + (100% - 16px) * ${(Math.max(window.from, timeView.from) - timeView.from) / (timeView.to - timeView.from + 1)})`, width: `calc((100% - 16px) * ${(Math.min(window.to, timeView.to) - Math.max(window.from, timeView.from) + 1) / (timeView.to - timeView.from + 1)})` }}
											onKeyDown={onBucketKey}
											onContextMenu={(event) => openBucketMenu(event, allWindowIds(timeWindows), timeWindows.length > 1 ? `${timeWindows.length} time windows` : `${timeline.bins[window.from].label} to ${timeline.bins[window.to].label}`, false)}
										>
											<Button
												variant="minimal"
												size="small"
												icon="small-cross"
												aria-label="Remove time window"
												onClick={(event) => {
													const chart = event.currentTarget.closest<HTMLElement>(".gg-chart");
													const other = [...(chart?.querySelectorAll<HTMLElement>(".gg-window") ?? [])].find((element) => !element.contains(event.currentTarget));
													setTimeWindows((all) => all.filter((item) => item.id !== window.id));
													requestAnimationFrame(() => {
														const target = other?.isConnected ? other.querySelector<HTMLElement>("button") : chart?.querySelector<HTMLElement>('[aria-label="Zoom timeline in"]');
														target?.focus();
													});
												}}
											/>
										</div>
									))}
									{timeline.bins.length > 0 && (
										<section className="gg-count-axis" aria-label="Timeline count axis">
											{timelineAxis.ticks.map((value) => (
												<div key={value} className="gg-count-grid" style={{ bottom: `${(value / timelineAxis.ceiling) * 100}%` }}><span>{value}</span></div>
											))}
										</section>
									)}
									{timeline.bins.slice(timeView.from, timeView.to + 1).map((bin, i) => {
										return (
											<div key={bin.label} className="gg-col">
												<div className="gg-stack">
													{shownTimelineSeries.map((name) =>
														bin.counts.get(name) ? (
															<span key={name} style={{ height: `${((bin.counts.get(name) ?? 0) / timelineAxis.ceiling) * 100}%`, background: seriesColors[timeline.names.indexOf(name) % seriesColors.length] }} />
														) : null,
													)}
												</div>
												<span className="gg-tick">{timelineTick(bin.label, i, timeView.to - timeView.from + 1, timeline.unit, timelineWidth)}</span>
											</div>
										);
									})}
								</div>
								<div className="gg-legend">
									{timeline.names.map((name, i) => (
										<Checkbox key={name} checked={!hiddenSeries.has(name)} onChange={() => setHiddenSeries(toggleIn(hiddenSeries, name))}>
											<span className="gg-legend-label" title={name}>{name}</span>
											<span className="gg-chip" style={{ background: seriesColors[i % seriesColors.length] }} />
										</Checkbox>
									))}
								</div>
							</div>
						)}
					</section>
				)}
				<ContextMenuPopover
					isOpen={!!menu}
					isDarkTheme
					popoverClassName="gg-context-menu"
					onOpened={(popup) => {
						if (document.activeElement === document.body || document.activeElement === menuOpeningFocus.current) {
							popup.querySelector<HTMLElement>("[role=menuitem]:not([aria-disabled=true])")?.focus();
						}
					}}
					targetOffset={menu}
					onClose={() => {
						setMenu(undefined);
						requestAnimationFrame(() => {
							const active = document.activeElement;
							if (active === document.body || active?.closest(".gg-context-menu")) menuReturnFocus.current?.focus();
						});
					}}
					content={
						<Menu className="gg-menu">
							{menuCount > 0 && <MenuDivider title={`${menuCount} selected ${menuCount === 1 ? "item" : "items"}`} />}
							{selected.length > 0 && (
								<MenuItem
									icon="filter"
									text="Add selection as filter"
									onClick={() => {
										setSelectionFilter(new Set(selected.map((node) => node.id)));
										setHelper("layers");
									}}
								/>
							)}
							<MenuItem icon="select" text="Select on graph">
								<MenuItem text="All" label="Ctrl+A" onClick={() => setSelection(new Set(visible.map((n) => n.id)))} />
								<MenuItem text="Invert" onClick={() => setSelection(new Set(visible.filter((n) => !selection.has(n.id)).map((n) => n.id)))} />
								<MenuItem
									text="Same type"
									disabled={!menuCount}
									onClick={() => {
										const kinds = new Set(selected.map((n) => n.obj.__apiName));
										setSelection(new Set(visible.filter((n) => kinds.has(n.obj.__apiName)).map((n) => n.id)));
									}}
								/>
								<MenuItem
									text="Neighbors"
									label="Shift+L"
									disabled={!menuCount}
									onClick={() => setSelection(new Set([...selection, ...edges.flatMap((e) => (selection.has(e.from) ? [e.to] : selection.has(e.to) ? [e.from] : []))]))}
								/>
								<MenuItem text="Linked objects by type" disabled={!menuCount || !linkedTypeRows.length}>
									{linkedTypeRows.map((row) => (
										<MenuItem key={row.type} icon={<IconFor name={visualOf(row.type, typeOf(row.type)).icon} />} text={`${typeOf(row.type)?.displayName ?? row.type} (${row.ids.size})`} onClick={() => setSelection(new Set(row.ids))} />
									))}
								</MenuItem>
								<MenuItem text="Follow link" disabled={!menuCount || !linkedLabelRows.length}>
									{linkedLabelRows.map((row) => (
										<MenuItem key={row.label} text={`${row.label || "Unlabeled"} (${row.ids.size})`} onClick={() => setSelection(new Set(row.ids))} />
									))}
								</MenuItem>
								<MenuDivider />
								<MenuItem icon="bookmark" text="Save objects in current selection" disabled={!menuCount} onClick={() => saveSelection(menuIds)} />
							</MenuItem>
							<MenuItem icon="search-around" text="Search around" disabled={!menuCount || busy}>
								<MenuItem icon="add" text="All linked objects" label="Ctrl+Shift+S" onClick={() => searchAround(menuIds)} />
								<MenuItem icon="link" text="Links to objects on graph" label="Ctrl+Alt+S" onClick={() => searchAround(menuIds, undefined, undefined, "onGraph")} />
								<MenuItem icon="route" text="Shortest path" disabled={menuCount !== 2} onClick={() => searchAround(menuIds, undefined, undefined, "path")} />
								<MenuDivider />
								{([["Entities", "cube", false], ["Events", "calendar", true]] as const).map(([label, icon, events]) => {
									const kinds = relatedObjectTypes(menu?.links ?? []).filter((apiName) => isEventType(typeOf(apiName)) === events);
									const emptyKinds = kinds.filter((apiName) => countLabel(menuCounts?.get(apiName)) === "0");
									const typeRow = (apiName: string) => (
										<MenuItem key={apiName} icon={<IconFor name={visualOf(apiName, typeOf(apiName)).icon} />} text={typeOf(apiName)?.pluralDisplayName ?? typeOf(apiName)?.displayName ?? apiName} label={countLabel(menuCounts?.get(apiName))} onClick={() => searchAround(menuIds, undefined, apiName)} />
									);
									return (
										<MenuItem key={label} icon={icon} text={label} disabled={!kinds.length} popoverProps={{ modifiers: { preventOverflow: { options: { altAxis: true, tether: false, padding: 8 } } } }}>
											<MenuItem text="All objects" onClick={() => searchAround(menuIds, undefined, undefined, events ? "events" : "entities")} />
											<MenuDivider />
											{kinds.filter((apiName) => countLabel(menuCounts?.get(apiName)) !== "0").map(typeRow)}
											{emptyKinds.length > 0 && (
												<MenuItem icon="eye-off" text={`Show ${emptyKinds.length} ${emptyKinds.length === 1 ? "relation" : "relations"} with no linked object results`}>
													{emptyKinds.map(typeRow)}
												</MenuItem>
											)}
										</MenuItem>
									);
								})}
								<MenuDivider />
								<MenuItem
									icon="search-template"
									text="Create new search…"
									disabled={!relatedObjectTypes(menu?.links ?? []).length}
									onClick={() => {
										labelReturnFocus.current = menuReturnFocus.current;
										setNewSearch({ ids: menuIds, types: relatedObjectTypes(menu?.links ?? []), type: "", query: "" });
									}}
								/>
							</MenuItem>
							<MenuItem icon="layout-auto" text="Layout">
								<MenuItem icon="layout" text="Force" onClick={() => layout("force")} />
								<MenuItem icon="layout-circle" text="Circle" onClick={() => layout("circle")} />
								<MenuItem icon="layout-grid" text="Grid" onClick={() => layout("grid")} />
								<MenuItem icon="layout-hierarchy" text="Hierarchy, top to bottom" onClick={() => layout("hierarchy-down")} />
								<MenuItem icon="diagram-tree" text="Hierarchy, left to right" onClick={() => layout("hierarchy-right")} />
								<MenuItem icon="layout-linear" text="Horizontal row" onClick={() => layout("row")} />
								<MenuItem icon="column-layout" text="Vertical column" onClick={() => layout("column")} />
								<MenuItem icon="layout-circle" text="Radial" onClick={() => layout("radial")} />
								<MenuItem icon="layout-group-by" text="Cluster by type" onClick={() => layout("cluster")} />
							</MenuItem>
							<MenuItem icon="layers" text="Layers">
								<MenuItem icon="eye-open" text="Show all types" onClick={() => setHidden(new Set())} />
								<MenuItem icon={edgeLabels ? "tick" : "blank"} text="Link labels" onClick={() => setEdgeLabels(!edgeLabels)} />
								<MenuItem icon="layers" text="Open layers" onClick={() => setHelper("layers")} />
							</MenuItem>
							<MenuItem icon="applications" text="Actions" disabled={!selected.length}>
								<MenuItem icon="document" text="Open in Browser" disabled={!single} onClick={() => single && window.open(browserHref(single.obj), "_blank")} />
								<MenuItem icon="send-to-map" text="Send to map" onClick={() => sendTo("gaia", selected.map((n) => n.obj))} />
								<MenuItem icon="document-open" text="Open in Dossier" disabled={!single} onClick={() => single && navigate(`/workspace/dossier?object=${single.obj.__apiName}/${encodeURIComponent(single.obj.__primaryKey)}`)} />
							</MenuItem>
							{single && (
								<>
									<MenuDivider title="1 selected node" />
									<MenuItem icon="style" text="Style">
										<MenuItem text="Color">
											<Swatches onPick={(color) => styleNodes({ color })} />
										</MenuItem>
										<MenuItem text="Size">
											{[2, 4, 6, 8].map((s) => (
												<MenuItem key={s} text={String(s)} onClick={() => styleNodes({ size: s })} />
											))}
										</MenuItem>
									</MenuItem>
									<MenuItem icon="edit" text="Edit label…" onClick={() => { labelReturnFocus.current = menuReturnFocus.current; labelSubmitted.current = false; setLabelEdit({ id: single.id, text: single.label ?? titleOf(single.obj, typeOf(single.obj.__apiName)) }); }} />
								</>
							)}
							<MenuDivider />
							<MenuItem icon="remove" text="Remove" disabled={!menuCount} onClick={removeSelected} />
						</Menu>
					}
				/>
			</div>
			<Dialog isOpen={layoutOptionsOpen} title="Layout options" className="gg-layout-options" onClose={() => setLayoutOptionsOpen(false)} onClosed={() => {
				const target = layoutOptionsReturn.current;
				const active = document.activeElement;
				if (target?.isConnected && (!active || active === document.body || !!active.closest(".gg-layout-options, .bp6-overlay"))) target.focus();
			}}>
				<div className="bp6-dialog-body">
					<Switch checked={layoutOptions.reverse} label="Reverse order" onChange={() => setLayoutOptions((current) => ({ ...current, reverse: !current.reverse }))} />
					<FormGroup label="Order rows and columns by" labelFor="gg-order-by">
						<HTMLSelect id="gg-order-by" fill value={layoutOptions.orderBy} onChange={(event) => setLayoutOptions((current) => ({ ...current, orderBy: event.currentTarget.value }))} options={[{ value: "", label: "Title" }, ...layoutProperties.map((key) => ({ value: key, label: propertyDisplayName(types, key) }))]} />
					</FormGroup>
					<FormGroup label="Cluster by" labelFor="gg-cluster-by">
						<HTMLSelect id="gg-cluster-by" fill value={layoutOptions.clusterBy} onChange={(event) => setLayoutOptions((current) => ({ ...current, clusterBy: event.currentTarget.value }))} options={[{ value: "", label: "Object type" }, ...layoutProperties.map((key) => ({ value: key, label: propertyDisplayName(types, key) }))]} />
					</FormGroup>
					<FormGroup label="Cartesian x property" labelFor="gg-x-property">
						<HTMLSelect id="gg-x-property" fill value={layoutOptions.xProperty} onChange={(event) => setLayoutOptions((current) => ({ ...current, xProperty: event.currentTarget.value }))} options={[{ value: "", label: "None" }, ...numericProperties.map((key) => ({ value: key, label: propertyDisplayName(types, key) }))]} />
					</FormGroup>
					<FormGroup label="Cartesian y property" labelFor="gg-y-property">
						<HTMLSelect id="gg-y-property" fill value={layoutOptions.yProperty} onChange={(event) => setLayoutOptions((current) => ({ ...current, yProperty: event.currentTarget.value }))} options={[{ value: "", label: "None" }, ...numericProperties.map((key) => ({ value: key, label: propertyDisplayName(types, key) }))]} />
					</FormGroup>
					<Switch checked={layoutOptions.staggered} label="Stagger grid rows" onChange={() => setLayoutOptions((current) => ({ ...current, staggered: !current.staggered }))} />
					<FormGroup label="Grid dimensions" labelFor="gg-grid-axis">
						<HTMLSelect id="gg-grid-axis" fill value={layoutOptions.gridAxis} onChange={(event) => setLayoutOptions((current) => ({ ...current, gridAxis: event.currentTarget.value as "auto" | "rows" | "columns" }))} options={[{ value: "auto", label: "Automatic" }, { value: "rows", label: "Fixed rows" }, { value: "columns", label: "Fixed columns" }]} />
					</FormGroup>
					{layoutOptions.gridAxis !== "auto" && (
						<FormGroup label={layoutOptions.gridAxis === "rows" ? "Rows" : "Columns"} labelFor="gg-grid-count">
							<HTMLSelect id="gg-grid-count" fill value={layoutOptions.gridCount} onChange={(event) => setLayoutOptions((current) => ({ ...current, gridCount: Number(event.currentTarget.value) }))} options={[1, 2, 3, 4, 5, 6, 8, 10].map((value) => ({ value, label: String(value) }))} />
						</FormGroup>
					)}
					<FormGroup label={`Radial density: ${layoutOptions.density}`} labelFor="gg-density">
						<HTMLSelect id="gg-density" fill value={layoutOptions.density} onChange={(event) => setLayoutOptions((current) => ({ ...current, density: Number(event.currentTarget.value) }))} options={[1, 2, 3, 4, 5].map((value) => ({ value, label: String(value) }))} />
					</FormGroup>
				</div>
				<div className="bp6-dialog-footer"><Button text="Close" onClick={() => setLayoutOptionsOpen(false)} /></div>
			</Dialog>
			<Dialog isOpen={!!newSearch} title="Create new search" className="gg-new-search" onClose={() => setNewSearch(undefined)} shouldReturnFocusOnClose={false} onClosed={(dialog) => {
				const active = document.activeElement;
				if (active !== document.body && active?.isConnected && !dialog.contains(active)) return;
				const target = labelReturnFocus.current;
				(target?.isConnected ? target : findControl.current?.querySelector<HTMLElement>("input, button"))?.focus();
			}}>
				<form onSubmit={(event) => {
					event.preventDefault();
					if (!newSearch) return;
					const groups = parseGraphQuery(newSearch.query);
					const keep = (object: Obj) => matchesGraphQuery(groups, [titleOf(object, typeOf(object.__apiName)), ...propertiesOf(object).map(([, value]) => String(value))]);
					void searchAround(newSearch.ids, undefined, newSearch.type || undefined, undefined, keep);
					setNewSearch(undefined);
				}}>
					<div className="bp6-dialog-body">
						<FormGroup label="Related object type" labelFor="gg-new-search-type">
							<HTMLSelect id="gg-new-search-type" fill value={newSearch?.type ?? ""} onChange={(event) => { const type = event.currentTarget.value; setNewSearch((current) => current ? { ...current, type } : current); }} options={[{ value: "", label: "All related types" }, ...(newSearch?.types ?? []).map((apiName) => ({ value: apiName, label: typeOf(apiName)?.pluralDisplayName ?? typeOf(apiName)?.displayName ?? apiName }))]} />
						</FormGroup>
						<FormGroup label="Matching" labelFor="gg-new-search-query" helperText={<span id="gg-new-search-help">Leave empty to add every related object. Supports *, ?, quotes, AND and OR.</span>}>
							<InputGroup id="gg-new-search-query" aria-describedby="gg-new-search-help" onKeyDown={(event) => { if (!event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) return; event.stopPropagation(); if (event.key === "Enter") event.preventDefault(); }} autoFocus value={newSearch?.query ?? ""} onValueChange={(query) => setNewSearch((current) => current ? { ...current, query } : current)} />
						</FormGroup>
					</div>
					<div className="bp6-dialog-footer"><Button text="Cancel" onClick={() => setNewSearch(undefined)} /> <Button intent="primary" text="Search" type="submit" /></div>
				</form>
			</Dialog>
			<Dialog isOpen={!!labelEdit} title="Edit label" className="gg-label-edit" onClose={() => setLabelEdit(undefined)} shouldReturnFocusOnClose={false} onClosed={(dialog) => {
				const active = document.activeElement;
				if (active !== document.body && active?.isConnected && !dialog.contains(active)) return;
				const target = labelReturnFocus.current;
				(target?.isConnected ? target : findControl.current?.querySelector<HTMLElement>("input, button"))?.focus();
			}}>
				<form onSubmit={(event) => {
					event.preventDefault();
					if (!labelEdit || labelSubmitted.current) return;
					labelSubmitted.current = true;
					const label = labelEdit.text.trim() || undefined;
					setNodes((all) => all.map((node) => node.id === labelEdit.id ? { ...node, label } : node));
					record("Edited object label");
					setLabelEdit(undefined);
				}}>
					<div className="bp6-dialog-body"><InputGroup autoFocus aria-label="Object label" onKeyDown={(event) => { if (!event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) return; event.stopPropagation(); if (event.key === "Enter") event.preventDefault(); }} value={labelEdit?.text ?? ""} onValueChange={(text) => setLabelEdit((current) => current ? { ...current, text } : current)} /></div>
					<div className="bp6-dialog-footer"><Button text="Cancel" onClick={() => setLabelEdit(undefined)} /> <Button intent="primary" text="Save" type="submit" /></div>
				</form>
			</Dialog>
			<Dialog
				isOpen={shortcutsOpen}
				title="Keyboard shortcuts"
				className="gg-shortcut-sheet"
				onClose={() => setShortcutsOpen(false)}
				onOpened={(dialog) => dialog.querySelector<HTMLElement>(".bp6-dialog-footer .bp6-button")?.focus()}
				shouldReturnFocusOnClose={false}
				onClosed={(dialog) => {
					const active = document.activeElement;
					if (active !== document.body && active?.isConnected && !dialog.contains(active)) return;
					const target = shortcutsReturnFocus.current;
					(target?.isConnected ? target : findControl.current?.querySelector<HTMLElement>("input, button"))?.focus();
				}}
			>
				<div className="bp6-dialog-body">
					<HTMLTable compact>
						<tbody>
							{shortcutHelp.map(([keys, action]) => (
								<tr key={action}>
									<td><code>{keys}</code></td>
									<td>{action}</td>
								</tr>
							))}
						</tbody>
					</HTMLTable>
				</div>
				<div className="bp6-dialog-footer"><Button text="Close" onClick={() => setShortcutsOpen(false)} /></div>
			</Dialog>
			<ContextMenuPopover
				isOpen={!!bucketMenu}
				isDarkTheme
				popoverClassName="gg-context-menu gg-bucket-menu"
				onOpened={(popup) => popup.querySelector<HTMLElement>("[role=menuitem]:not([aria-disabled=true])")?.focus()}
				targetOffset={bucketMenu}
				onClose={() => {
					setBucketMenu(undefined);
					requestAnimationFrame(() => {
						const active = document.activeElement;
						if (active !== document.body && active?.isConnected && !active.closest(".gg-bucket-menu")) return;
						const target = bucketReturnFocus.current;
						(target?.isConnected ? target : closeHelper.current)?.focus();
					});
				}}
				content={
					<Menu className="gg-menu">
						<MenuItem
							icon="zoom-in"
							text="Drill down to current selection"
							onClick={() => {
								if (!bucketMenu) return;
								setHistogramScope(bucketMenu.ids);
								record("Drilled into histogram selection");
								setBucketMenu(undefined);
							}}
						/>
						<MenuItem
							icon="filter-keep"
							text="Remove other objects from graph"
							onClick={() => {
								if (!bucketMenu) return;
								const keep = bucketMenu.ids;
								setNodes((all) => all.filter((node) => keep.has(node.id)));
								setEdges((all) => all.filter((edge) => keep.has(edge.from) && keep.has(edge.to)));
								setSelection(keep);
								setHistogramScope(undefined);
								record("Removed other objects from graph");
								setBucketMenu(undefined);
							}}
						/>
						<MenuItem
							icon="filter-keep"
							text="Filter to"
							onClick={() => {
								if (!bucketMenu) return;
								setSelectionFilter(new Set(visible.filter((node) => bucketMenu.ids.has(node.id)).map((node) => node.id)));
								record("Filtered the graph to the histogram selection");
								setBucketMenu(undefined);
							}}
						/>
						<MenuItem
							icon="filter-remove"
							text="Filter out"
							disabled={!!bucketMenu && visible.every((node) => bucketMenu.ids.has(node.id))}
							onClick={() => {
								if (!bucketMenu) return;
								setSelectionFilter(new Set(visible.filter((node) => !bucketMenu.ids.has(node.id)).map((node) => node.id)));
								setSelection(new Set());
								bucketSelection.current = undefined;
								record("Filtered the histogram selection out of the graph");
								setBucketMenu(undefined);
							}}
						/>
						<MenuItem
							icon="zoom-out"
							text="Remove current selection and drill down"
							disabled={!!bucketMenu && histogramNodes.every((node) => bucketMenu.ids.has(node.id))}
							onClick={() => {
								if (!bucketMenu) return;
								setHistogramScope(new Set(histogramNodes.filter((node) => !bucketMenu.ids.has(node.id)).map((node) => node.id)));
								setSelection(new Set());
								bucketSelection.current = undefined;
								record("Drilled into objects outside the histogram selection");
								setBucketMenu(undefined);
							}}
						/>
						<MenuItem
							icon="send-to-map"
							text="Add current selection to map"
							onClick={() => {
								const ids = bucketMenu?.ids;
								setBucketMenu(undefined);
								if (ids) sendTo("gaia", nodes.filter((node) => ids.has(node.id)).map((node) => node.obj));
							}}
						/>
						<MenuItem
							icon="folder-new"
							text="Build list from current selection"
							onClick={() => {
								if (!bucketMenu) return;
								setListMembers(nodes.filter((node) => bucketMenu.ids.has(node.id)).map((node) => ({ id: node.id, title: node.label ?? titleOf(node.obj, typeOf(node.obj.__apiName)), source: `${node.obj.__apiName}/${node.obj.__primaryKey}` })));
								setBucketMenu(undefined);
							}}
						/>
						<MenuItem
							icon="clipboard"
							text="Copy selected"
							label="Ctrl+C"
							onClick={() => {
								const ids = bucketMenu?.ids;
								setBucketMenu(undefined);
								if (ids) void copyNodes(ids, "the histogram selection");
							}}
						/>
						<MenuItem
							icon="th-list"
							text="Copy selected bucket names to CSV"
							onClick={async () => {
								const labels = bucketMenu?.labels;
								setBucketMenu(undefined);
								if (!labels?.length) return;
								try {
									if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
									await navigator.clipboard.writeText(`${labels.map(graphCsvCell).join("\n")}\n`);
									record("Copied bucket name to CSV");
								} catch {
									record("Could not copy the bucket name");
								}
							}}
						/>
						<MenuItem
							icon="duplicate"
							text="Copy all visible"
							onClick={async () => {
								const text = histogramNodes.filter((node) => visible.includes(node)).map((node) => `${node.obj.__apiName}\t${node.label ?? titleOf(node.obj, typeOf(node.obj.__apiName))}`).join("\n");
								setBucketMenu(undefined);
								try {
									if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
									await navigator.clipboard.writeText(text);
									record("Copied all visible histogram objects");
								} catch {
									record("Could not copy the visible histogram objects");
								}
							}}
						/>
						<MenuItem
							icon="export"
							text="Export selection to Excel"
							onClick={() => {
								const ids = bucketMenu?.ids;
								setBucketMenu(undefined);
								if (ids) void exportExcel(nodes.filter((node) => ids.has(node.id)), "the histogram selection");
							}}
						/>
						<MenuItem
							icon="th-derived"
							text="Export all visible to Excel"
							onClick={() => {
								setBucketMenu(undefined);
								void exportExcel(histogramNodes.filter((node) => visible.includes(node)), "all visible histogram objects");
							}}
						/>
						<MenuItem
							icon="cross"
							text="Clear all histogram selections"
							onClick={() => {
								setBucketMenu(undefined);
								bucketSelection.current = undefined;
								setSelection(new Set());
							}}
						/>
					</Menu>
				}
			/>
			{listMembers && <BrowserLists members={listMembers} create onClose={() => {
				setListMembers(undefined);
				requestAnimationFrame(() => {
					const active = document.activeElement;
					if (active !== document.body && active?.isConnected && !active.closest(".bp6-dialog")) return;
					const target = bucketReturnFocus.current;
					(target?.isConnected ? target : closeHelper.current ?? findControl.current?.querySelector<HTMLElement>("input, button"))?.focus();
				});
			}} />}
			<nav ref={helperRail} className="gg-strip" aria-label="Helpers">
				{helpers.filter((h) => !readOnly || !["history", "graphs"].includes(h.id)).map((h) => (
					<Tooltip
						key={h.id}
						content={h.label}
						compact
						placement="left"
						popoverClassName="gg-view-tooltip"
						renderTarget={({ isOpen: _tooltipOpen, ...targetProps }) => (
							<Button {...targetProps} variant="minimal" size="small" icon={h.icon} aria-label={h.label} aria-expanded={helper === h.id} aria-controls={helper === h.id ? "graph-helper-panel" : undefined} active={helper === h.id} onClick={() => setHelper(helper === h.id ? undefined : h.id)} />
						)}
					/>
				))}
			</nav>
			{helper && (
				<aside id="graph-helper-panel" className="gg-panel" aria-label={helpers.find((h) => h.id === helper)?.label}>
					<header className="gg-panel-head">
						<span>{helpers.find((h) => h.id === helper)?.label}</span>
						<Button ref={closeHelper} variant="minimal" size="small" icon="cross" aria-label="Close helper" onClick={() => { helperRail.current?.querySelector<HTMLButtonElement>("button[aria-expanded=true]")?.focus(); setHelper(undefined); }} />
					</header>
					{helper === "histogram" && (
						<>
							<div className="gg-panel-tools">
								<Tooltip content="Expand all" compact>
									<Button variant="minimal" size="small" icon="double-caret-vertical" aria-label="Expand all" onClick={() => setCollapsed(new Set())} />
								</Tooltip>
								<Tooltip content="Collapse all" compact>
									<Button variant="minimal" size="small" icon="collapse-all" aria-label="Collapse all" onClick={() => setCollapsed(new Set(["types", ...propertyCounts.map((p) => p.key)]))} />
								</Tooltip>
								<span className="gg-tools-divider" />
								<Tooltip content="Drill down into selection" compact>
									<Button variant="minimal" size="small" icon="zoom-in" aria-label="Drill down into selection" disabled={!selected.length} onClick={() => setHistogramScope(new Set(selected.map((node) => node.id)))} />
								</Tooltip>
								{histogramScope && <Button variant="minimal" size="small" icon="undo" aria-label="Reset histogram" onClick={(event) => { const tools = event.currentTarget.closest(".gg-panel-tools"); setHistogramScope(undefined); const drill = tools?.querySelector<HTMLElement>("[aria-label='Drill down into selection']"); (drill && !drill.hasAttribute("disabled") ? drill : tools?.querySelector<HTMLElement>("[aria-label='Expand all']"))?.focus(); }} />}
								<HTMLSelect minimal className="gg-cap" aria-label="Rows shown by default" value={rowCap} onChange={(event) => setRowCap(Number(event.currentTarget.value))} options={[2, 3, 5, 7, 25, 100].map((n) => ({ value: n, label: `Show ${n}` }))} />
								<Button variant="minimal" size="small" className="gg-clear" text="Clear selection" aria-disabled={!selection.size} onClick={() => selection.size && setSelection(new Set())} />
							</div>
							<div className="gg-panel-scroll">
								<h4 className="gg-heading">Object types</h4>
								<Button variant="minimal" className="gx-plain gg-bucket" aria-expanded={!collapsed.has("types")} onClick={() => setCollapsed(toggleIn(collapsed, "types"))}>
									<IconFor name={collapsed.has("types") ? "caret-right" : "caret-down"} size={12} />
									<span className="gg-bucket-label">Objects</span>
									<span className="gg-count">{typeCounts.length}</span>
								</Button>
								{!collapsed.has("types") && (
									<ul className="gg-rows">
										{typeCounts.slice(0, showAll.has("types") ? undefined : rowCap).map(([apiName, count]) => {
											const type = typeOf(apiName);
											const label = type?.displayName ?? apiName;
											const ids = histogramNodes.filter((n) => n.obj.__apiName === apiName).map((n) => n.id);
											const on = ids.every((id) => selection.has(id));
											const picked = ids.filter((id) => selection.has(id)).length;
											return (
												<li key={apiName}>
													<Button variant="minimal" className={`gx-plain gg-row${on ? " gg-row-on" : ""}`} aria-pressed={on} onKeyDown={onBucketKey} onContextMenu={(event) => openBucketMenu(event, ids, label, true, `type:${apiName}`)} onClick={(event) => selectHistogramBucket(`type:${apiName}`, ids, label, event.ctrlKey || event.metaKey)}>
														<IconFor name={visualOf(type?.apiName, type).icon} color={visualOf(type?.apiName, type).color} />
														<span className="gg-row-label" title={label}>{label}</span>
														<span className="gg-row-count">{selection.size ? `${picked}/${count}` : count}</span>
														<Bar count={count} total={typeCounts[0][1]} selected={picked} />
													</Button>
												</li>
											);
										})}
									</ul>
								)}
								{typeCounts.length > rowCap && !collapsed.has("types") && (
									<Button variant="minimal" size="small" className="gg-more" aria-expanded={showAll.has("types")} text={showAll.has("types") ? "Show less" : "Show more…"} onClick={() => setShowAll(toggleIn(showAll, "types"))} />
								)}
								<h4 className="gg-heading">Property values</h4>
								{propertyCounts.map(({ key, values }) => (
									<div key={key}>
										<Button variant="minimal" className="gx-plain gg-bucket" aria-expanded={!collapsed.has(key)} onClick={() => setCollapsed(toggleIn(collapsed, key))}>
											<IconFor name={collapsed.has(key) ? "caret-right" : "caret-down"} size={12} />
											<IconFor name="properties" size={14} />
											<span className="gg-bucket-label" title={propertyDisplayName(visibleTypes, key)}>{propertyDisplayName(visibleTypes, key)}</span>
											<span className="gg-count">{values.length}</span>
										</Button>
										{!collapsed.has(key) && (
											<ul className="gg-rows">
												{values.slice(0, showAll.has(key) ? undefined : rowCap).map(([value, ids]) => {
													const peak = values[0][1].length;
													const on = ids.every((id) => selection.has(id));
													const picked = ids.filter((id) => selection.has(id)).length;
													return (
														<li key={value}>
															<Button variant="minimal" className={`gx-plain gg-row${on ? " gg-row-on" : ""}`} aria-pressed={on} onKeyDown={onBucketKey} onContextMenu={(event) => openBucketMenu(event, ids, value, true, JSON.stringify([key, value]))} onClick={(event) => selectHistogramBucket(JSON.stringify([key, value]), ids, value, event.ctrlKey || event.metaKey)}>
																<span className="gg-row-label" title={value}>{value}</span>
																<span className="gg-row-count">{selection.size ? `${picked}/${ids.length}` : ids.length}</span>
																<Bar count={ids.length} total={peak} selected={picked} />
															</Button>
														</li>
													);
												})}
											</ul>
										)}
										{values.length > rowCap && !collapsed.has(key) && (
											<Button variant="minimal" size="small" className="gg-more" aria-expanded={showAll.has(key)} text={showAll.has(key) ? "Show less" : "Show more…"} onClick={() => setShowAll(toggleIn(showAll, key))} />
										)}
									</div>
								))}
								{!nodes.length && <p className="gg-sub gg-pad">Add objects to see how often types and values occur.</p>}
							</div>
						</>
					)}
					{helper === "selection" && (
						<div className="gg-panel-scroll gg-selection-detail">
							{single ? (
								<>
									<div className="gg-sel-head">
										<IconFor name={visualOf(single.obj.__apiName, typeOf(single.obj.__apiName)).icon} color={visualOf(single.obj.__apiName, typeOf(single.obj.__apiName)).color} size={20} />
										<span className="gg-sel-title" title={single.label ?? titleOf(single.obj, typeOf(single.obj.__apiName))}>{single.label ?? titleOf(single.obj, typeOf(single.obj.__apiName))}</span>
										<Button
											size="small"
											icon="document-open"
											text="Dossier"
											onClick={() => navigate(`/workspace/dossier?object=${single.obj.__apiName}/${encodeURIComponent(single.obj.__primaryKey)}`)}
										/>
									</div>
									<PropertyList obj={single.obj} type={typeOf(single.obj.__apiName)} />
								</>
							) : (
								<p className="gg-sub gg-pad">{selection.size ? `${selection.size} items selected` : "Select an object to see its properties."}</p>
							)}
						</div>
					)}
					{helper === "history" && (
						<div className="gg-panel-scroll">
							{typesFailed && <Button size="small" icon="warning-sign" text="Could not load object types. Retry" onClick={(event) => loadTypes(event.currentTarget)} />}
							{log.length ? (
								<ul className="gg-log">
									{log.map((entry) => (
										<li key={entry.id}>
											<span>{entry.text}</span>
											<time className="gg-sub">
												{entry.by ? `${entry.by}, ` : ""}
												{entry.at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
											</time>
										</li>
									))}
								</ul>
							) : (
								<p className="gg-sub gg-pad">Changes to this graph show up here.</p>
							)}
						</div>
					)}
					{helper === "layers" && (
						<div className="gg-panel-scroll gg-pad">
							{selectionFilter && (
								<Button size="small" icon="filter-remove" text="Clear selection filter" onClick={() => { setSelectionFilter(undefined); closeHelper.current?.focus(); }} />
							)}
							<Switch checked={edgeLabels} label="Link labels" onChange={() => setEdgeLabels(!edgeLabels)} />
							<h4 className="gg-heading gg-flush">Object types</h4>
							{layerCounts.map(([apiName, count]) => {
								const type = typeOf(apiName);
								return (
									<div key={apiName} className="gg-layer-row">
									<Switch checked={!hidden.has(apiName)} onChange={() => setHidden(toggleIn(hidden, apiName))}>
										<IconFor name={visualOf(type?.apiName, type).icon} color={visualOf(type?.apiName, type).color} />
										<span className="gg-switch-label" title={type?.displayName ?? apiName}>{type?.displayName ?? apiName}</span>
										<span className="gg-sub">{count}</span>
									</Switch>
									<DataSourceButton apiName={apiName} displayName={type?.displayName ?? apiName} />
									</div>
								);
							})}
							<h4 className="gg-heading">Saved selections</h4>
							{savedSelections.length === 0 ? (
								<p className="gg-sub">Select nodes or edges and choose Save objects in current selection.</p>
							) : (
								<ul className="gg-saved-selections">
									{savedSelections.map((group) => (
										<li key={group.id} className="gg-saved-selection-row">
											<Button
												variant="minimal"
												size="small"
												aria-label={`Select ${group.name}`}
												icon={<span className="gg-chip" style={{ background: group.color }} />}
												onClick={() => setSelection(new Set(group.ids))}
											/>
											<EditableText
												className="gg-saved-selection-name"
												value={group.name}
												selectAllOnFocus
												onChange={(name) => setSavedSelections((all) => all.map((s) => (s.id === group.id ? { ...s, name } : s)))}
												onConfirm={(name) => {
													if (name.trim()) return;
													setSavedSelections((all) => all.map((s) => (s.id === group.id ? { ...s, name: defaultSavedSelectionName(all.filter((other) => other.id !== group.id)) } : s)));
												}}
											/>
											<span className="gg-sub">{group.ids.length}</span>
											<Tooltip content={hiddenBorders.has(group.id) ? "Show border" : "Hide border"} compact placement="top">
												<Button
													variant="minimal"
													size="small"
													icon={hiddenBorders.has(group.id) ? "eye-off" : "eye-open"}
													aria-label={hiddenBorders.has(group.id) ? "Show border" : "Hide border"}
													onClick={() => setHiddenBorders(toggleIn(hiddenBorders, group.id))}
												/>
											</Tooltip>
											<Popover
												placement="bottom-end"
												content={
													<Menu>
														<MenuItem icon="add" text="Add selected objects" disabled={!selection.size} onClick={() => setSavedSelections((all) => all.map((s) => (s.id === group.id ? withMembersAdded(s, selection) : s)))} />
														<MenuItem icon="remove" text="Remove selected objects" disabled={!selection.size} onClick={() => setSavedSelections((all) => all.map((s) => (s.id === group.id ? withMembersRemoved(s, selection) : s)))} />
														<MenuDivider title="Color" />
														{savedSelectionPalette.map((color) => (
															<MenuItem key={color} icon={<span className="gg-chip" style={{ background: color }} />} text={color} onClick={() => setSavedSelections((all) => all.map((s) => (s.id === group.id ? { ...s, color } : s)))} />
														))}
														<MenuDivider />
														<MenuItem icon="trash" text="Delete" onClick={() => { setSavedSelections((all) => all.filter((s) => s.id !== group.id)); setHiddenBorders((hidden) => { const next = new Set(hidden); next.delete(group.id); return next; }); }} />
													</Menu>
												}
											>
												<Button variant="minimal" size="small" icon="more" aria-label={`${group.name} options`} />
											</Popover>
										</li>
									))}
								</ul>
							)}
						</div>
					)}
					{helper === "graphs" && (
						<div className="gg-panel-scroll">
							<Menu className="gg-graphs">
								<MenuItem icon="duplicate" text="Duplicate graph" disabled={!nodes.length} onClick={duplicate} />
								<MenuItem icon="export" text="Export as HTML" disabled={!nodes.length} onClick={exportHtml} />
								{graphsLoading && <li className="gg-pad"><output>Loading saved graphs…</output></li>}
								{graphsFailed && <MenuItem disabled={graphsLoading} icon="warning-sign" text="Could not load saved graphs. Retry" onClick={(event) => loadGraphs(event.currentTarget)} />}
								{!graphsLoading && !graphsFailed && graphs.length === 0 && <MenuItem disabled icon="graph" text="No saved graphs yet" />}
								{graphs.length > 0 && <MenuDivider title="Saved graphs" />}
								{graphs.map((g) => (
									<MenuItem
										key={g.id}
										icon="graph"
										active={graph?.id === g.id}
										text={String(g.title)}
										label={`${(g.nodes as unknown[])?.length ?? 0}`}
										onClick={() => open(g)}
									/>
								))}
							</Menu>
							<div className="gg-pad">
								<EditableText value={title} onChange={setTitle} placeholder="Graph title" />
							</div>
						</div>
					)}
				</aside>
			)}
		</div>
	);
};
