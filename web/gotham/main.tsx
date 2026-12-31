import { AnchorButton, Button, Classes, FocusStyleManager, InputGroup, Menu, MenuDivider, MenuItem, NonIdealState, Popover, Spinner, Tooltip, type TooltipProps } from "@blueprintjs/core";
import { type IconName, Icons } from "@blueprintjs/icons";
import { getIconPaths } from "@blueprintjs/icons/lib/esm/allPaths";
import { type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import "./gotham.css";
import { Dossier } from "./dossier";
import { Explorer } from "./explorer";
import { Gaia } from "./gaia";
import { Graph } from "./graph";
import { Workbench } from "./workbench";
import { Browser } from "./browser";
import { Sheets } from "./sheets";
import { Slides } from "./slides";
import { Chat } from "./chat";
import { Inbox, useInboxCount } from "./inbox";
import { WarRoom } from "./warroom";
import { LogX } from "./logx";
import { Maverick } from "./maverick";
import { Video } from "./video";
import { Satellites } from "./satellites";
import { gothamAppFor, gothamHref } from "./paths";
import { Settings, useGothamSettings } from "./settings";
import { knownPerson, prefs, resolvePeople, saved } from "./api";
import { fileKinds } from "../../server/lib/gotham-kinds";
import { AppBoundary } from "./app-boundary";
import { PublicLinkPanel } from "./public-link";
import { bootPublic, publicPreview, publicSnapshot, readOnly, signInHref } from "./public-mode";
import { type ArtifactFile, FileBar, FileContext } from "./files";
import { canRetitleStar, enabledApps, type Grant, isPlainClick, leavesGotham, isSearchShortcut, namedGrants, readStars, retitleStar, type RecentItem, recentItems, recentKinds, searchHref, type Star, toggleStar as toggleStarEntry } from "./shell-logic";
import { ArtifactContext, IconFor, navigate, PersonAvatar, runCommand, useMe } from "./ui";

FocusStyleManager.onlyShowFocusOnTabs();
Icons.setLoaderOptions({ loader: async (name, size) => getIconPaths(name, size) });

type Item = { text: string; icon: IconName; run?: () => void; href?: string; disabled?: boolean; shellAction?: boolean; app?: string } | `-${string}`;

const FOUNDRY_HREF = "/workspace/compass?foundry=1";
const foundryItem: Item = { text: "Open Foundry", icon: "application", href: FOUNDRY_HREF };
type App = { id: string; name: string; icon: IconName; menus: string[]; render: () => ReactNode };

const apps: App[] = [
	{ id: "gaia", name: "Gaia", icon: "globe-network", menus: ["File", "Edit", "View", "Insert", "Map", "Tools", "Help"], render: () => <Gaia /> },
	{ id: "graph", name: "Graph", icon: "graph", menus: ["File", "Edit", "View", "Insert", "Selection", "Support"], render: () => <Graph /> },
	{ id: "explorer", name: "Object Explorer", icon: "search-template", menus: ["File", "Edit", "View", "Develop", "Exploration", "Window", "Help"], render: () => <Explorer /> },
	{ id: "workbench", name: "Workbench", icon: "column-layout", menus: ["File", "Edit", "View"], render: () => <Workbench /> },
	{ id: "dossier", name: "Dossier", icon: "document", menus: ["File", "View", "Navigate", "Support"], render: () => <Dossier /> },
	{ id: "browser", name: "Browser", icon: "document-open", menus: ["File", "Edit", "View", "Tools", "Help"], render: () => <Browser /> },
	{ id: "sheets", name: "Sheets", icon: "th", menus: ["File", "Edit", "View", "Insert", "Help"], render: () => <Sheets /> },
	{ id: "slides", name: "Slides", icon: "presentation", menus: ["File", "Edit", "View", "Insert", "Help"], render: () => <Slides /> },
	{ id: "chat", name: "Chat", icon: "chat", menus: ["File", "View", "Selection", "Help"], render: () => <Chat /> },
	{ id: "inbox", name: "Inbox", icon: "inbox", menus: ["File", "View", "Help"], render: () => <Inbox /> },
	{ id: "warroom", name: "War Room", icon: "people", menus: ["File", "Edit", "View", "Help"], render: () => <WarRoom /> },
	{ id: "logx", name: "LogX", icon: "truck", menus: ["File", "Edit", "View", "Tools", "Help"], render: () => <LogX /> },
	{ id: "maverick", name: "Maverick", icon: "predictive-analysis", menus: ["File", "Edit", "View", "Tools", "Help"], render: () => <Maverick /> },
	{ id: "video", name: "Video", icon: "video", menus: ["File", "View", "Tools", "Help"], render: () => <Video /> },
	{ id: "satellites", name: "Satellites", icon: "satellite", menus: ["File", "View", "Help"], render: () => <Satellites /> },
	{ id: "settings", name: "Settings", icon: "cog", menus: ["File", "View", "Help"], render: () => <Settings apps={apps} /> },
];

const enabledMenuItems = (menu: HTMLElement) => Array.from(menu.querySelectorAll<HTMLElement>("[role=menuitem]:not([aria-disabled=true]):not(.bp6-disabled)"));

const focusFirstMenuItem = (node: HTMLElement) => enabledMenuItems(node)[0]?.focus();

const navigateMenu = (event: ReactKeyboardEvent<HTMLUListElement>) => {
	if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
	if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
	const items = enabledMenuItems(event.currentTarget);
	if (!items.length) return;
	event.preventDefault();
	const current = items.indexOf(document.activeElement as HTMLElement);
	const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (current + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
	items[next].focus();
};

const menuKeys = { autoFocus: true, shouldReturnFocusOnClose: true, onOpened: focusFirstMenuItem } as const;

const tabThroughShareForm = (surface: HTMLElement, event: KeyboardEvent) => {
	const controls = Array.from(surface.querySelectorAll<HTMLElement>(".gx-public-link :is(input, select, button):enabled"));
	if (!controls.length) return false;
	const focus = document.activeElement;
	const index = focus instanceof HTMLElement ? controls.indexOf(focus) : -1;
	if (index >= 0 && (event.shiftKey ? index > 0 : index + 1 < controls.length)) return true;
	const menu = surface.querySelector<HTMLElement>("[role=menu]");
	const destination = event.shiftKey ? (index === 0 && menu ? enabledMenuItems(menu).at(-1) : undefined) : menu?.contains(focus) ? controls[0] : undefined;
	if (!destination) return false;
	event.preventDefault();
	destination.focus();
	return true;
};

const useMenuDisclosure = ({ restoreAfterClose = false, tabIntoPointerMenu = false, tabThroughForm = false } = {}) => {
	const [isOpen, setOpen] = useState(false);
	const restoreFocus = useRef(false);
	const trigger = useRef<HTMLButtonElement>(null);
	const surface = useRef<HTMLElement>();
	const heldSpace = useRef(false);
	const pointerOpened = useRef(false);
	useEffect(() => {
		const pressed = new Set<string>();
		let release: ReturnType<typeof setTimeout> | undefined;
		let canceledKey: string | undefined;
		const clear = () => {
			clearTimeout(release);
			heldSpace.current = false;
		};
		const down = (event: KeyboardEvent) => {
			const target = event.target;
			if ((event.isComposing || event.keyCode === 229) && (event.key === "Enter" || event.key === " ") && target instanceof Node && trigger.current?.contains(target)) {
				canceledKey = event.key;
				event.preventDefault();
				event.stopPropagation();
				return;
			}
			if (!event.repeat && (event.key === "Enter" || event.key === " ")) canceledKey = undefined;
			if ((event.key === "Enter" || event.key === " ") && target instanceof Node && trigger.current?.contains(target)) pressed.add(event.key);
			if (event.key !== " " || event.repeat) return;
			clear();
			heldSpace.current = target instanceof Node && (trigger.current?.contains(target) === true || Boolean(surface.current && !surface.current.inert && surface.current.contains(target)));
		};
		const up = (event: KeyboardEvent) => {
			const target = event.target;
			if ((event.isComposing || event.keyCode === 229 || canceledKey === event.key) && (event.key === "Enter" || event.key === " ") && target instanceof Node && trigger.current?.contains(target)) {
				canceledKey = undefined;
				event.preventDefault();
				event.stopPropagation();
				return;
			}
			const owned = pressed.delete(event.key);
			if ((event.key === "Enter" || event.key === " ") && !owned && target instanceof Node && trigger.current?.contains(target)) {
				event.preventDefault();
				event.stopPropagation();
				return;
			}
			if (event.key === " ") release = setTimeout(clear, 0);
		};
		addEventListener("keydown", down, true);
		addEventListener("keyup", up, true);
		addEventListener("blur", clear);
		return () => {
			removeEventListener("keydown", down, true);
			removeEventListener("keyup", up, true);
			removeEventListener("blur", clear);
			clear();
		};
	}, []);
	useEffect(() => {
		if (!isOpen) return;
		const close = (event: KeyboardEvent) => {
			if (event.isComposing || event.keyCode === 229) {
				if ((event.key === "Enter" || event.key === " ") && event.target instanceof Node && surface.current?.contains(event.target)) event.stopPropagation();
				return;
			}
			if (event.key !== "Escape" && event.key !== "Tab") return;
			const target = event.target;
			const inMenu = target instanceof Node && surface.current?.contains(target);
			const atTrigger = target instanceof Node && (trigger.current?.contains(target) || target === document.body);
			if (!inMenu && !atTrigger) {
				setOpen(false);
				return;
			}
			if (event.key === "Tab") {
				if (tabThroughForm && surface.current && tabThroughShareForm(surface.current, event)) return;
				if (tabIntoPointerMenu && pointerOpened.current && !event.shiftKey && surface.current) {
					pointerOpened.current = false;
					const items = enabledMenuItems(surface.current);
					const next = items[items.indexOf(document.activeElement as HTMLElement) + 1] ?? items[0];
					if (next) {
						event.preventDefault();
						next.focus();
						return;
					}
				}
				trigger.current?.focus();
				if (surface.current) surface.current.inert = true;
				flushSync(() => setOpen(false));
				return;
			}
			event.preventDefault();
			event.stopPropagation();
			trigger.current?.focus();
			restoreFocus.current = restoreAfterClose && document.activeElement === document.body;
			if (surface.current) surface.current.inert = true;
			flushSync(() => setOpen(false));
		};
		addEventListener("keydown", close, true);
		return () => removeEventListener("keydown", close, true);
	}, [isOpen, restoreAfterClose, tabIntoPointerMenu, tabThroughForm]);
	const onClosing = (node: HTMLElement) => {
		node.inert = true;
	};
	const onInteraction = (open: boolean, event?: { nativeEvent?: Event }) => {
		const native = event?.nativeEvent;
		if (open && heldSpace.current && native instanceof MouseEvent && native.detail === 0) return;
		if (open && native instanceof KeyboardEvent) pointerOpened.current = false;
		setOpen(open);
	};
	const onClosed = () => {
		if (restoreFocus.current && document.activeElement === document.body) trigger.current?.focus();
		restoreFocus.current = false;
	};
	return { trigger, setOpen, button: { active: isOpen, "aria-expanded": isOpen, "aria-haspopup": "menu" as const }, onPointerDown: () => { pointerOpened.current = true; }, popover: { isOpen, onInteraction, enforceFocus: false, canEscapeKeyClose: false, shouldReturnFocusOnClose: false, onClosing, onClosed, onOpening: (node: HTMLElement) => { restoreFocus.current = false; surface.current = node; node.inert = false; } } };
};

const copyLink = async () => {
	if (!navigator.clipboard) return false;
	try {
		await navigator.clipboard.writeText(location.href);
		return true;
	} catch {
		return false;
	}
};

const go = (href: string) => (event: ReactMouseEvent) => {
	if (!isPlainClick(event.nativeEvent)) return;
	event.preventDefault();
	if (href === location.pathname + location.search + location.hash) return;
	navigate(href);
};

const createNouns: Record<string, string> = { gaia: "map", graph: "graph", dossier: "dossier", workbench: "board", sheets: "sheet", slides: "deck", warroom: "room", chat: "channel" };

const canSave = (app: App, file?: ArtifactFile, href = location.pathname + location.search) => {
	if (["chat", "inbox", "warroom", "settings"].includes(app.id)) return false;
	if (app.id === "explorer") return Boolean(file?.rid || new URLSearchParams(href.split("?")[1]).get("type"));
	return app.id !== "dossier" || Boolean(file?.rid);
};

const menuItems = (menu: string, app: App, shown: App[], file?: ArtifactFile, href?: string, off = false, copy: () => unknown = copyLink): Item[] => {
	const openApps = shown.filter((a) => a.id !== app.id).map((a): Item => ({ text: `Open ${a.name}`, icon: a.icon, href: gothamHref(a.id) ?? "/" }));
	const items: Record<string, Item[]> = {
		File: [
			createNouns[app.id]
				? { text: `New ${createNouns[app.id]}`, icon: "add", run: () => runCommand("new") }
				: { text: `New ${app.name.toLowerCase()}`, icon: "add", ...(["logx", "maverick", "video", "satellites"].includes(app.id) ? { disabled: true } : { run: () => (["browser", "explorer"].includes(app.id) ? runCommand("new") : navigate(gothamHref(app.id) ?? "/")) }) },
			...(file ? [{ text: "Open…", icon: "folder-shared-open", run: () => runCommand("open") } as Item] : []),
			{ text: "Save", icon: "floppy-disk", ...(canSave(app, file, href) ? { run: () => runCommand("save") } : { disabled: true }) },
			...(app.id === "gaia"
				? ([
						{ text: "Save as new map", icon: "duplicate", run: () => runCommand("save-as") },
						"-home",
						{ text: "Gaia home", icon: "home", href: "/workspace/gaiaHomeApp?home=1" },
					] as Item[])
				: []),
			...(app.id === "dossier" && file?.rid
				? ([
						{ text: "Export as Word", icon: "export", run: () => runCommand("export-word") },
						{ text: "Export as PDF", icon: "document", run: () => runCommand("export-pdf") },
					] as Item[])
				: []),
			...(app.id === "workbench" && file?.rid && !readOnly ? [{ text: "Configure board profile…", icon: "cog", run: () => runCommand("configure-board-profile") } as Item] : []),
			"-file",
			{ text: "Copy link", icon: "link", shellAction: true, run: copy },
			{ text: "Open in new window", icon: "share", shellAction: true, run: () => open(location.href, "_blank", "noopener") },
		],
		Edit: [
			{ text: "Copy link", icon: "link", shellAction: true, run: copy },
			{ text: "Find objects", icon: "search", href: "/workspace/objectExplorer", app: "explorer" },
		],
		View: [{ text: "Reload", icon: "refresh", shellAction: true, run: () => location.reload() }, "-view", ...openApps],
		Insert: [
			{ text: "Objects from Object Explorer", icon: "search-template", href: "/workspace/objectExplorer", app: "explorer" },
			{ text: "Cards from Workbench", icon: "column-layout", href: "/workspace/targetWorkbench", app: "workbench" },
		],
		Map: [
			{ text: "Add layer", icon: "add", run: () => runCommand("add") },
			{ text: "Search for objects", icon: "search-template", run: () => runCommand("search") },
			{ text: "Create object", icon: "cube-add", run: () => runCommand("create-object") },
			"-map",
			{ text: "Switch between 2D and 3D", icon: "globe", run: () => runCommand("globe") },
			{ text: "Toggle timeline", icon: "time", run: () => runCommand("timeline") },
			{ text: "Toggle aircraft altitude", icon: "airplane", run: () => runCommand("altitude") },
			{ text: "Object list", icon: "list-detail-view", run: () => runCommand("list") },
		],
		Graph: [{ text: "Add objects", icon: "add", run: () => runCommand("add") }],
		Selection:
			app.id === "chat"
				? [{ text: "Find in conversation", icon: "search", run: () => runCommand("find") }]
				: [{ text: "Add objects", icon: "add", run: () => runCommand("add") }],
		Develop: [
			{ text: "Functions", icon: "function", href: "/workspace/functions" },
			{ text: "Ontology manager", icon: "graph", href: "/workspace/ontology" },
		],
		Exploration: [
			{ text: "New exploration", icon: "add", run: () => runCommand("new") },
			{ text: "Find objects", icon: "search", href: "/workspace/objectExplorer", app: "explorer" },
		],
		Window: openApps,
		Support: [foundryItem],
		Format: [{ text: "Save dossier", icon: "floppy-disk", run: () => runCommand("save") }],
		Tools: openApps,
		Help: [
			foundryItem,
			{ text: "fossantir on GitHub", icon: "git-repo", shellAction: true, run: () => open("https://github.com/tiagozip/fossantir", "_blank", "noopener") },
		],
	};
	const shownIds = new Set(shown.map((item) => item.id));
	const menuEntries = (items[menu] ?? openApps).filter((item) => typeof item === "string" || !item.app || shownIds.has(item.app));
	return off ? menuEntries.map((item) => typeof item === "string" || !item.run || item.shellAction ? item : { ...item, run: undefined, disabled: true }) : menuEntries;
};

const Recent = ({ stars }: { stars: Star[] }) => {
	const settings = useGothamSettings();
	const visible = (app?: string) => !app || settings?.apps?.[app]?.enabled !== false;
	const favorites = stars.filter((star) => {
		if (!URL.canParse(star.href, location.origin)) return false;
		const url = new URL(star.href, location.origin);
		return visible(gothamAppFor(url.pathname.split("/")[2], url.hash) ?? star.app);
	});
	const [loadedItems, setItems] = useState<RecentItem[]>();
	const items = loadedItems?.filter((item) => visible(item.app)).slice(0, 8);
	const [failedApps, setFailedApps] = useState<string[]>([]);
	const failed = failedApps.some(visible);
	const requestGeneration = useRef(0);
	const menuRef = useRef<HTMLUListElement>(null);
	const focusedRow = useRef<HTMLElement>();
	const load = useCallback(() => {
		const request = ++requestGeneration.current;
		setItems(undefined);
		setFailedApps([]);
		const visibleKinds = recentKinds.filter((kind) => settings?.apps?.[fileKinds[kind].app]?.enabled !== false);
		Promise.all(visibleKinds.map((kind) => saved.list(kind).then((list) => [kind, list] as const).catch(() => undefined))).then((all) => {
			if (request !== requestGeneration.current) return;
			const loaded = all.filter((entry) => entry !== undefined);
			setFailedApps(visibleKinds.filter((_, i) => !all[i]).map((kind) => fileKinds[kind].app));
			setItems(recentItems(Object.fromEntries(loaded), Number.POSITIVE_INFINITY));
		});
	}, [settings?.apps]);
	useEffect(() => {
		load();
		return () => { requestGeneration.current++; };
	}, [load]);
	useLayoutEffect(() => {
		const menu = menuRef.current;
		const removedFocus = focusedRow.current && !focusedRow.current.isConnected && document.activeElement === document.body;
		if (!menu || menu.closest("[inert]")) return;
		if (!removedFocus && (document.activeElement !== menu || !items)) return;
		(enabledMenuItems(menu)[0] ?? menu).focus();
	});
	return (
		<Menu ulRef={menuRef} tabIndex={-1} className="gx-shell-menu gx-recent-menu gx-recent-list-frame" onKeyDown={navigateMenu} onFocusCapture={(event) => { focusedRow.current = event.target as HTMLElement; }}>
			{favorites.length > 0 && <MenuDivider title="Favorites" />}
			{favorites.map((s) => (
				<MenuItem key={s.href} icon={apps.find((a) => a.id === s.app)?.icon ?? "star"} text={s.title} htmlTitle={s.title} href={s.href} onClick={go(s.href)} />
			))}
			{favorites.length > 0 && <MenuDivider title="Recent" />}
			{!items && <MenuItem disabled icon={<Spinner size={14} />} text="Loading recent items" />}
			{items?.length === 0 && !failed && <MenuItem disabled icon="history" text="Nothing saved yet" />}
			{items && failed && <MenuItem icon="warning-sign" text={items.length ? "Some recent items could not load" : "Could not load recent items"} label="Retry" shouldDismissPopover={false} onClick={() => { menuRef.current?.focus(); load(); }} />}
			{items?.map((i) => (
				<MenuItem key={i.kind + i.id} icon={apps.find((a) => a.id === i.app)?.icon} text={i.title} htmlTitle={i.title} label={new Date(i.at).toLocaleDateString()} href={i.href} onClick={go(i.href)} />
			))}
		</Menu>
	);
};

type Granted = { key: string; label: string; role: string };

const useGrants = (rid?: string) => {
	const [result, setResult] = useState<{ rid?: string; grants: Granted[]; state: "loading" | "failed" | "ready" }>({ grants: [], state: "ready" });
	const generation = useRef(0);
	const load = useCallback(() => {
		const request = ++generation.current;
		if (!rid) {
			setResult({ grants: [], state: "ready" });
			return;
		}
		setResult({ rid, grants: [], state: "loading" });
		fetch("/compass/api/roles", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ rids: [rid] }) })
			.then((r) => {
				if (!r.ok) throw new Error(`Compass returned ${r.status}`);
				return r.json();
			})
			.then(async (body) => {
				const grants: Grant[] = body?.resourceRolesResultMap?.[rid]?.grants ?? [];
				const named = namedGrants(grants);
				const keys = named.filter((g) => g.principal?.type === "USER").map((g) => g.principal?.id as string);
				if (keys.length) await resolvePeople(keys);
				if (generation.current !== request) return;
				setResult({
					rid,
					state: "ready",
					grants: named.map((g) => ({
						key: `${g.principal?.type}:${g.principal?.id ?? ""}`,
						role: String(g.role ?? "").replace("compass:", ""),
						label: g.principal?.type === "EVERYONE" ? "Everyone" : knownPerson(g.principal?.id ?? "")?.displayName ?? g.principal?.id ?? "",
					})),
				});
			})
			.catch(() => {
				if (generation.current === request) setResult({ rid, grants: [], state: "failed" });
			});
	}, [rid]);
	useEffect(() => {
		load();
		return () => {
			generation.current++;
		};
	}, [load]);
	if (!rid) return { grants: [], state: "ready" as const, retry: load };
	if (result.rid !== rid) return { grants: [], state: "loading" as const, retry: load };
	return { grants: result.grants, state: result.state, retry: load };
};

type ShareStatus = "ok" | "failed";

const ShareMenu = ({ file, grants, state, onRetry, status, onCopy }: { file: ArtifactFile; grants: Granted[]; state: "loading" | "failed" | "ready"; onRetry: () => void; status?: ShareStatus; onCopy: () => void }) => {
	const menuRef = useRef<HTMLUListElement>(null);
	useEffect(() => {
		const menu = menuRef.current;
		if (state !== "loading" && menu && document.activeElement === menu) focusFirstMenuItem(menu);
	}, [state]);
	return (
		<div className="gx-share-panel">
		<Menu ulRef={menuRef} tabIndex={-1} className="gx-shell-menu gx-share-list-frame" style={{ maxHeight: "calc(100vh - 40px)", overflowY: "auto", overscrollBehavior: "contain" }} onKeyDown={navigateMenu}>
			{file?.rid && <MenuDivider title={grants.length ? `${grants.length} with access` : "Access"} />}
			{state === "loading" && <MenuItem disabled icon={<Spinner size={14} />} text="Loading access" />}
			{state === "failed" && <MenuItem icon="warning-sign" text="Could not load access" label="Retry" shouldDismissPopover={false} onClick={() => { menuRef.current?.focus(); onRetry(); }} />}
			{grants.map((g) => (
				<MenuItem key={g.key} icon={g.key.startsWith("USER") ? "person" : "people"} text={g.label} htmlTitle={g.label} label={g.role} shouldDismissPopover={false} />
			))}
			{file?.rid && <MenuDivider />}
			<MenuItem icon={status === "failed" ? "warning-sign" : "link"} text={status === "ok" ? "Link copied" : status === "failed" ? "Could not copy" : "Copy link"} onClick={onCopy} shouldDismissPopover={false} />
			{file?.rid && <MenuItem icon="application" text="Manage sharing in Compass" href={`/workspace/compass/view/${file.rid}?foundry=1`} />}
		</Menu>
		{file?.rid && file.kind !== "sources" && <PublicLinkPanel rid={file.rid} />}
		</div>
	);
};

const SEEN = "gotham.recent.seen";

const useRecentDot = () => {
	const settings = useGothamSettings();
	const [latestByKind, setLatestByKind] = useState<Record<string, string>>({});
	const latest = recentKinds.filter((kind) => settings?.apps?.[fileKinds[kind].app]?.enabled !== false).map((kind) => latestByKind[kind] ?? "").sort().at(-1) ?? "";
	const [seen, setSeen] = useState(() => localStorage.getItem(SEEN) ?? "");
	useEffect(() => {
		if (!localStorage.getItem(SEEN)) {
			const now = new Date().toISOString();
			localStorage.setItem(SEEN, now);
			setSeen(now);
		}
		let generation = 0;
		const load = () => {
			const request = ++generation;
			const visibleKinds = recentKinds.filter((kind) => settings?.apps?.[fileKinds[kind].app]?.enabled !== false);
			Promise.all(visibleKinds.map((kind) => saved.list(kind).catch(() => undefined))).then((all) => {
				if (request !== generation) return;
				setLatestByKind((current) => ({ ...current, ...Object.fromEntries(visibleKinds.map((kind, i) => [kind, all[i] === undefined ? current[kind] ?? "" : all[i].map((item) => String(item.updatedAt ?? "")).sort().at(-1) ?? ""])) }));
			});
		};
		load();
		const timer = setInterval(load, 30000);
		return () => {
			generation++;
			clearInterval(timer);
		};
	}, [settings?.apps]);
	const markSeen = () => {
		const now = new Date().toISOString();
		localStorage.setItem(SEEN, now);
		setSeen(now);
	};
	return { dot: Boolean(latest) && latest > seen, markSeen };
};
const currentApp = () => apps.find((app) => app.id === (readOnly ? publicSnapshot()?.app : gothamAppFor(location.pathname.split("/")[2], location.hash))) ?? apps[0];

const useAppListFocus = (shown: App[], open: boolean) => {
	const menuRef = useRef<HTMLUListElement>(null);
	const hadMenuFocus = useRef(false);
	const shownIds = shown.map((app) => app.id).join(",");
	const previousShown = useRef(shownIds);
	useLayoutEffect(() => {
		const changed = previousShown.current !== shownIds;
		previousShown.current = shownIds;
		if (!open) {
			hadMenuFocus.current = false;
			return;
		}
		const menu = menuRef.current;
		if (changed && menu && hadMenuFocus.current && document.activeElement === document.body) focusFirstMenuItem(menu);
	}, [shownIds, open]);
	return { ulRef: menuRef, onFocusCapture: () => { hadMenuFocus.current = true; } };
};

const Launcher = ({ active }: { active: App }) => {
	const launcher = useMenuDisclosure();
	const settings = useGothamSettings();
	const shown = enabledApps(apps, settings);
	const listFocus = useAppListFocus(shown, launcher.popover.isOpen);
	return (
		<Popover
			placement="bottom-start"
			minimal
			{...menuKeys}
			{...launcher.popover}
			content={
				<Menu {...listFocus} className="gx-shell-menu gx-launcher-menu" onKeyDown={navigateMenu}>
					{shown.map((app) => (
						<MenuItem
							key={app.id}
							icon={<IconFor name={app.icon} />}
							text={app.name}
							active={app.id === active.id}
							href={gothamHref(app.id) ?? "/"}
							onClick={go(gothamHref(app.id) ?? "/")}
						/>
					))}
					<MenuDivider />
					<MenuItem icon={<IconFor name="cog" />} text="Gotham settings" active={active.id === "settings"} href="/workspace/gotham-settings" onClick={go("/workspace/gotham-settings")} />
					<MenuItem icon="application" text="Open Foundry" href="/workspace/compass?foundry=1" />
					<MenuItem icon="log-out" text="Sign out" href="/logout" />
				</Menu>
			}
		>
			<Button ref={launcher.trigger} {...launcher.button} variant="minimal" className="gx-bar-seg gx-bar-logo" aria-label="Open applications">
				<img className="gx-logo" src="/fossantir/api/settings/logo.svg?color=%23f6f7f9" alt="" />
				<IconFor name="caret-down" size={14} />
			</Button>
		</Popover>
	);
};

const AccountMenu = () => {
	const me = useMe();
	const disclosure = useMenuDisclosure();
	return (
		<Popover
			minimal
			placement="bottom-end"
			{...menuKeys}
			{...disclosure.popover}
			content={
				<Menu className="gx-shell-menu gx-account-menu" onKeyDown={navigateMenu}>
					<MenuItem icon={<PersonAvatar person={me} size={20} />} text={me?.displayName ?? ""} htmlTitle={me?.displayName} label={<span title={me?.username}>{me?.username}</span>} href="/login/account" />
					<MenuDivider />
					<MenuItem icon={<IconFor name="cog" />} text="Gotham settings" href="/workspace/gotham-settings" onClick={go("/workspace/gotham-settings")} />
					<MenuItem icon="log-out" text="Sign out" href="/logout" />
				</Menu>
			}
		>
			<Button ref={disclosure.trigger} {...disclosure.button} variant="minimal" className="gx-bar-menu gx-bar-account" aria-label="Account">
				<PersonAvatar person={me} size={22} />
			</Button>
		</Popover>
	);
};

const subscribeToRoute = (sync: () => void) => {
	addEventListener("popstate", sync);
	addEventListener("gotham:route", sync);
	return () => {
		removeEventListener("popstate", sync);
		removeEventListener("gotham:route", sync);
	};
};

const currentHref = () => location.pathname + location.search + location.hash;
const currentSearchQuery = () => currentApp().id === "explorer" ? new URLSearchParams(location.search).get("q") ?? "" : "";

const readStarPrefs = async () => {
	const response = await fetch("/gotham/api/users/me/prefs", { credentials: "same-origin", cache: "no-store" });
	if (!response.ok) throw new Error(String(response.status));
	return readStars(((await response.json()) as { stars?: unknown }).stars);
};

const ShellTooltip = ({ disabled, ...props }: Omit<TooltipProps, "isOpen" | "onInteraction" | "portalClassName">) => {
	const [open, setOpen] = useState(false);
	const shown = !disabled && open;
	useEffect(() => {
		if (disabled) setOpen(false);
	}, [disabled]);
	useEffect(() => {
		if (!shown) return;
		const close = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			setOpen(false);
		};
		addEventListener("keydown", close, true);
		return () => removeEventListener("keydown", close, true);
	}, [shown]);
	return <Tooltip {...props} disabled={disabled} isOpen={shown} onInteraction={setOpen} portalClassName="gx-shell-tooltip-portal" />;
};

const AppMenu = ({ label, children }: { label: string; children: ReactNode }) => {
	const disclosure = useMenuDisclosure({ tabIntoPointerMenu: true });
	return (
		<Popover minimal placement="bottom-start" {...menuKeys} {...disclosure.popover} content={<Menu className="gx-shell-menu gx-app-menu" onKeyDown={navigateMenu}>{children}</Menu>}>
			<Button ref={disclosure.trigger} onPointerDown={disclosure.onPointerDown} {...disclosure.button} variant="minimal" className="gx-bar-menu">{label}</Button>
		</Popover>
	);
};

const AppBar = ({ active, title, rawTitle, file }: { active: App; title: string; rawTitle: string; file?: ArtifactFile }) => {
	const settings = useGothamSettings();
	const inboxOn = settings?.apps?.inbox?.enabled !== false;
	const searchOn = settings?.apps?.explorer?.enabled !== false;
	const count = useInboxCount(inboxOn);
	const recent = useRecentDot();
	const quick = useMenuDisclosure();
	const inbox = useMenuDisclosure();
	const recentMenu = useMenuDisclosure({ restoreAfterClose: true });
	const shareMenu = useMenuDisclosure({ tabThroughForm: true });
	const [searchRequest, setSearchRequest] = useState(0);
	const [menuRequest, setMenuRequest] = useState(0);
	const [query, setQuery] = useState(currentSearchQuery);
	const searchInput = useRef<HTMLInputElement | null>(null);
	const submittingSearch = useRef(false);
	const routeQuery = useRef(currentSearchQuery());
	useEffect(() => {
		const key = (event: KeyboardEvent) => {
			if (!isSearchShortcut(event) || !searchInput.current || document.querySelector("[role=dialog]")) return;
			event.preventDefault();
			quick.setOpen(false);
			inbox.setOpen(false);
			recentMenu.setOpen(false);
			shareMenu.setOpen(false);
			setMenuRequest((request) => request + 1);
			setSearchRequest((request) => request + 1);
		};
		addEventListener("keydown", key, true);
		return () => removeEventListener("keydown", key, true);
	}, [inbox.setOpen, quick.setOpen, recentMenu.setOpen, shareMenu.setOpen]);
	useEffect(() => {
		if (!searchRequest) return;
		searchInput.current?.focus();
		searchInput.current?.select();
	}, [searchRequest]);
	const shown = enabledApps(apps, settings);
	const quickFocus = useAppListFocus(shown, quick.popover.isOpen);
	const off = active.id !== "settings" && settings?.apps?.[active.id]?.enabled === false;
	const [shared, setShared] = useState<ShareStatus>();
	const sharedReset = useRef<ReturnType<typeof setTimeout>>();
	const sharedRequest = useRef(0);
	useEffect(() => () => clearTimeout(sharedReset.current), []);
	const { grants, state: grantState, retry: retryGrants } = useGrants(file?.rid);
	const [stars, setStars] = useState<Star[]>([]);
	const [loadingStars, setLoadingStars] = useState(true);
	const starsLoaded = useRef(false);
	useEffect(() => {
		readStarPrefs()
			.then((loaded) => {
				starsLoaded.current = true;
				setStars(loaded);
			})
			.catch(() => undefined)
			.finally(() => setLoadingStars(false));
	}, []);
	const key = useSyncExternalStore(subscribeToRoute, currentHref);
	useEffect(() => {
		const onRoute = () => {
			quick.setOpen(false);
			inbox.setOpen(false);
			recentMenu.setOpen(false);
			shareMenu.setOpen(false);
			setMenuRequest((request) => request + 1);
			routeQuery.current = currentSearchQuery();
			if (!submittingSearch.current) setQuery(routeQuery.current);
		};
		const onReplace = () => {
			const next = currentSearchQuery();
			if (routeQuery.current === next) return;
			routeQuery.current = next;
			setQuery(next);
		};
		addEventListener("popstate", onRoute);
		addEventListener("gotham:route", onReplace);
		return () => {
			removeEventListener("popstate", onRoute);
			removeEventListener("gotham:route", onReplace);
		};
	}, [inbox.setOpen, quick.setOpen, recentMenu.setOpen, shareMenu.setOpen]);
	const shareRoute = useRef(key);
	useLayoutEffect(() => {
		if (shareRoute.current === key) return;
		shareRoute.current = key;
		sharedRequest.current++;
		clearTimeout(sharedReset.current);
		setShared(undefined);
	}, [key]);
	const bar = useRef<HTMLElement | null>(null);
	const dossierSurface = (() => {
		if (active.id !== "dossier") return undefined;
		const params = new URLSearchParams(key.slice(key.indexOf("?") + 1).split("#")[0]);
		const dossier = params.get("dossier");
		if (dossier) return `editor:${dossier}`;
		const object = params.get("object");
		if (object) return `profile:${object}`;
		return "home";
	})();
	useLayoutEffect(() => {
		if (dossierSurface && bar.current) bar.current.scrollLeft = 0;
	}, [dossierSurface]);
	const starred = stars.some((s) => s.href === key);
	useEffect(() => {
		if (!starsLoaded.current || !canRetitleStar(active, key, rawTitle, file?.rid)) return;
		setStars((current) => {
			const next = retitleStar(current, key, title);
			if (next !== current) prefs.update({ stars: next }).catch(() => undefined);
			return next;
		});
	}, [active, file?.rid, key, rawTitle, title]);
	const [savingStar, setSavingStar] = useState(false);
	const toggleStar = async () => {
		if (loadingStars || savingStar) return;
		setSavingStar(true);
		try {
			const recovering = !starsLoaded.current;
			const base = recovering ? await readStarPrefs() : stars;
			if (recovering) {
				starsLoaded.current = true;
				setStars(base);
				if (base.some((star) => star.href === key)) return;
			}
			const updated = await prefs.update({ stars: toggleStarEntry(base, { href: key, title, app: active.id }) });
			setStars(readStars(updated.stars));
		} catch {
			return;
		} finally {
			setSavingStar(false);
		}
	};
	const copySharedLink = async (direct = false) => {
		const href = currentHref();
		const request = ++sharedRequest.current;
		const copy = (event: ClipboardEvent) => {
			event.clipboardData?.setData("text/plain", location.href);
			event.preventDefault();
		};
		let copied = false;
		if (direct) {
			document.addEventListener("copy", copy);
			try {
				copied = document.execCommand("copy");
			} finally {
				document.removeEventListener("copy", copy);
			}
		}
		const result = (copied || await copyLink()) ? "ok" : "failed";
		if (request !== sharedRequest.current || href !== currentHref()) return;
		setShared(result);
		clearTimeout(sharedReset.current);
		sharedReset.current = setTimeout(() => flushSync(() => setShared(undefined)), 1800);
	};
	const copyFromMenu = () => copySharedLink();
	const compactDossier = () => active.id === "dossier" && matchMedia("(max-width: 800px)").matches;
	const shareButton = (
		<Button ref={shareMenu.trigger} {...(file?.rid ? shareMenu.button : undefined)} variant="minimal" className={`gx-bar-menu gx-bar-share${shared === "failed" ? " gx-share-failed" : ""}`} aria-label={shared ? undefined : "Share"} onClick={() => {
			if (compactDossier()) void copySharedLink(true);
			else if (!file?.rid) void copySharedLink();
		}}>
			{shared === "ok" ? "Link copied" : shared === "failed" ? "Could not copy" : grants.length ? `Share ${grants.length}` : "Share"}
		</Button>
	);
	return (
		<header ref={bar} className={`gx-bar gx-bar-${active.id}`}>
			<Launcher key={`launcher-${menuRequest}`} active={active} />
			{inboxOn && <span className="gx-bar-divider" />}
			{inboxOn && <Popover key={`inbox-${menuRequest}`} minimal placement="bottom-start" {...menuKeys} {...inbox.popover} content={<Menu className="gx-shell-menu" onKeyDown={navigateMenu}><MenuItem icon="inbox" text={count ? `${count} unread in Inbox` : "No unread notifications"} href="/workspace/inboxApp" onClick={go("/workspace/inboxApp")} /></Menu>}>
				<ShellTooltip compact placement="bottom" hoverOpenDelay={400} disabled={inbox.popover.isOpen} content={count ? `${count} unread in Inbox` : "No unread notifications"}>
					<Button ref={inbox.trigger} {...inbox.button} variant="minimal" className="gx-bar-seg" aria-label={count ? `${count} unread notification${count === 1 ? "" : "s"}` : "No unread notifications"}>
						<span className={`gx-inbox-tag${count ? " gx-hot" : ""}`}>
							<IconFor name="inbox" size={14} />
							{count}
						</span>
					</Button>
				</ShellTooltip>
			</Popover>}
			<span className="gx-bar-divider" />
			<FileBar key={active.id} file={file} title={title} icon={active.icon} menuKey={menuRequest} canSave={canSave(active, file, key)} canSaveTo={active.id !== "explorer" && canSave(active, file, key)}>
				<Button variant="minimal" className="gx-bar-mini" icon={starred ? "star" : "star-empty"} aria-label={starred ? "Remove from favorites" : "Add to favorites"} aria-pressed={starred} aria-disabled={loadingStars || savingStar} aria-busy={loadingStars || savingStar} onClick={toggleStar} />
			</FileBar>
			<span className="gx-bar-divider" />
			<div className="gx-bar-seg gx-bar-status">
				<IconFor name="shield" size={16} />
				<IconFor name="tick" size={16} color="#72CA9B" />
			</div>
			<span className="gx-bar-divider" />
			<nav className="gx-bar-menus" aria-label="Menu">
				{active.menus.filter((menu) => menuItems(menu, active, shown, file, key, off, copyFromMenu).some((item) => typeof item !== "string")).map((m) => (
					<AppMenu key={`${m}-${menuRequest}`} label={m}>
						{menuItems(m, active, shown, file, key, off, copyFromMenu).map((item) =>
							typeof item === "string" ? <MenuDivider key={item} /> : <MenuItem key={item.text} icon={<IconFor name={item.icon} />} text={item.text} disabled={item.disabled} href={item.href} onClick={item.href ? (leavesGotham(item.href) ? undefined : go(item.href)) : item.run} />,
						)}
					</AppMenu>
				))}
				<ShellTooltip compact placement="bottom" hoverOpenDelay={400} content="Copy link">
					<Button variant="minimal" className="gx-bar-menu gx-bar-icon" aria-label="Copy link" onClick={() => void copySharedLink()}>
						<IconFor name="duplicate" size={16} />
					</Button>
				</ShellTooltip>
			</nav>
			<span className="gx-bar-spacer" />
			<Popover
				key={`quick-${menuRequest}`}
				minimal
				placement="bottom-end"
				{...menuKeys}
				{...quick.popover}
				content={
					<Menu {...quickFocus} className="gx-shell-menu gx-quick-menu" onKeyDown={navigateMenu}>
						<MenuItem icon="floppy-disk" text="Save" disabled={off || !canSave(active, file, key)} onClick={() => runCommand("save")} />
						<MenuItem icon="link" text="Copy link" onClick={() => void copySharedLink()} />
						<MenuDivider />
						{shown.map((a) => (
							<MenuItem key={a.id} icon={<IconFor name={a.icon} />} text={a.name} active={a.id === active.id} href={gothamHref(a.id) ?? "/"} onClick={go(gothamHref(a.id) ?? "/")} />
						))}
					</Menu>
				}
			>
				<ShellTooltip compact placement="bottom" hoverOpenDelay={400} disabled={quick.popover.isOpen} content="Quick actions">
					<Button ref={quick.trigger} {...quick.button} variant="minimal" className="gx-bar-menu gx-bar-icon" aria-label="Quick actions">
						<IconFor name="lightning" size={16} />
					</Button>
				</ShellTooltip>
			</Popover>
			<Popover key={`recent-${menuRequest}`} minimal placement="bottom-end" content={<Recent stars={stars} />} popoverClassName="gx-recent-menu" {...menuKeys} {...recentMenu.popover} onOpening={(node) => { recentMenu.popover.onOpening(node); recent.markSeen(); }} onOpened={(node) => (enabledMenuItems(node)[0] ?? node.querySelector<HTMLElement>("[role=menu]"))?.focus()}>
				<ShellTooltip compact placement="bottom" hoverOpenDelay={400} disabled={recentMenu.popover.isOpen} content="Recent activity" renderTarget={({ isOpen: _isOpen, ...target }) => (
					<span {...target} style={{ display: "inline-flex" }}>
						<Button ref={recentMenu.trigger} {...recentMenu.button} variant="minimal" className={`gx-bar-menu gx-bar-icon${recent.dot ? " gx-has-dot" : ""}`} aria-label="Recent activity">
							<IconFor name="pulse" size={16} />
						</Button>
					</span>
				)} />
			</Popover>
			<span className="gx-bar-divider" />
			{file?.rid ? (
				<Popover key={`share-${menuRequest}`} minimal placement="bottom-end" {...menuKeys} {...shareMenu.popover} onInteraction={(open, event) => shareMenu.popover.onInteraction(open && !compactDossier(), event)} content={<ShareMenu file={file} status={shared} onCopy={() => void copySharedLink()} grants={grants} state={grantState} onRetry={retryGrants} />}>
					{shareButton}
				</Popover>
			) : shareButton}
			<span className="gx-bar-divider" />
			{searchOn && <form
				className="gx-bar-search"
				onSubmit={(event) => {
					event.preventDefault();
					submittingSearch.current = true;
					try {
						const href = searchHref(query);
						if (href === currentHref()) {
							history.replaceState(history.state, "", href);
							dispatchEvent(new PopStateEvent("popstate"));
						} else navigate(href);
					} finally {
						submittingSearch.current = false;
					}
				}}
			>
				<IconFor name="search" size={16} />
				<InputGroup
					value={query}
					onValueChange={setQuery}
					placeholder="Search"
					aria-label="Search"
					aria-keyshortcuts="Control+Space"
					inputRef={(el) => {
						searchInput.current = el;
					}}
					onKeyDown={(event) => {
						if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
							if (event.key === "Enter") event.preventDefault();
							return;
						}
						if (event.key !== "Escape") return;
						setQuery("");
						event.currentTarget.blur();
					}}
				/>
			</form>}
			<AccountMenu key={`account-${menuRequest}`} />
		</header>
	);
};

const PublicBar = ({ active, title }: { active: App; title: string }) => (
	<header className={`gx-bar gx-bar-${active.id} gx-bar-public`}>
		<span className="gx-bar-seg gx-bar-logo">
			<img className="gx-logo" src="/s/assets/logo.svg" alt="" />
		</span>
		<span className="gx-bar-divider" />
		<div className="gx-bar-seg gx-bar-artifact">
			<span className="gx-artifact-icon">
				<IconFor name={active.icon} size={14} />
			</span>
			<h1 className="gx-artifact-title">{title}</h1>
			<span className="gx-bar-shared">Shared</span>
		</div>
		<span className="gx-bar-spacer" />
		{!publicPreview && <AnchorButton className="gx-bar-signin" intent="primary" size="small" text="Sign in" href={signInHref} />}
	</header>
);

const PublicUnavailable = () => (
	<NonIdealState className="gx-disabled-app" icon="refresh" title="This link needs to be republished" description="Ask the person who shared it to republish the link." />
);

const Shell = () => {
	const [active, setActive] = useState(currentApp);
	const [title, setTitle] = useState("");
	const [file, setFile] = useState<ArtifactFile>();
	useEffect(() => {
		const sync = () => {
			const next = currentApp();
			if (next.id !== active.id) {
				setFile(undefined);
				setTitle("");
			}
			setActive(next);
		};
		addEventListener("popstate", sync);
		return () => removeEventListener("popstate", sync);
	}, [active.id]);
	const settings = useGothamSettings();
	const off = !readOnly && active.id !== "settings" && settings?.apps?.[active.id]?.enabled === false;
	const shown = title || (readOnly ? (publicSnapshot()?.title ?? "") : "") || `Untitled ${active.name.toLowerCase()}`;
	useEffect(() => {
		document.title = `${shown} | ${active.name}`;
	}, [active, shown]);
	return (
		<ArtifactContext.Provider value={setTitle}>
			<FileContext.Provider value={setFile}>
			<div className={`gx-shell ${Classes.DARK}`}>
				{readOnly ? <PublicBar active={active} title={shown} /> : <AppBar active={active} title={shown} rawTitle={title} file={file} />}
				<main className="gx-main" key={active.id}>
					{readOnly && !publicSnapshot()?.item ? (
						<PublicUnavailable />
					) : off ? (
						<NonIdealState
							className="gx-disabled-app"
							icon="disable"
							title="This app is turned off"
							description={settings?.admin ? undefined : "Ask an admin to turn it on."}
							action={<AnchorButton icon="cog" text="Gotham settings" href="/workspace/gotham-settings" onClick={go("/workspace/gotham-settings")} />}
						/>
					) : (
						<AppBoundary name={active.name}>{active.render()}</AppBoundary>
					)}
				</main>
			</div>
			</FileContext.Provider>
		</ArtifactContext.Provider>
	);
};

const root = document.getElementById("root");
if (root && readOnly)
	bootPublic()
		.then(() => createRoot(root).render(<Shell />))
		.catch(() => createRoot(root).render(<PublicUnavailable />));
else if (root) createRoot(root).render(<Shell />);
