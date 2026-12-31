import { Button, Checkbox, ContextMenuPopover, HTMLTable, InputGroup, Menu, MenuDivider, MenuItem, NonIdealState, Popover, Spinner, Tab, Tabs, Tooltip } from "@blueprintjs/core";
import type { Intent } from "@blueprintjs/core";
import { useEffect, useRef, useState } from "react";
import { listObjects, type Obj, type ObjectType, objectTypes, type Saved, saved, takeNextSaveParent, titleOf } from "./api";
import { focusTitle, useArtifactFile } from "./files";
import { formatValue, humanize, IconFor, navigate, PersonAvatar, sendTo, useArtifactTitle, useCommands, usePeople, visualOf } from "./ui";
import { readOnly } from "./public-mode";
import { clickSelect, contextTargets, copyResult, csvFileName, dropColumn, moveColumn, orderColumns, navTarget, rangeBetween, statusShortcut, toCsv, toggleHidden, toTsv } from "./sheets-select";
import { compareCells, saveFailure, selectionSummary, sheetView } from "./sheets-state";
import "./sheets.css";

const statuses: { name: string; intent: Intent }[] = [
	{ name: "New", intent: "none" },
	{ name: "Reviewed", intent: "success" },
	{ name: "Escalated", intent: "warning" },
	{ name: "Dismissed", intent: "danger" },
];

const PAGE = 200;

export const Sheets = () => {
	const [types, setTypes] = useState<ObjectType[]>();
	const [typesFailed, setTypesFailed] = useState(false);
	const [sheetFailed, setSheetFailed] = useState("");
	const [requestedSheet, setRequestedSheet] = useState(() => new URLSearchParams(location.search).get("sheet") ?? "");
	const [typesReload, setTypesReload] = useState(0);
	const [typeName, setTypeName] = useState(() => new URLSearchParams(location.search).get("type") ?? "");
	const [objs, setObjs] = useState<Obj[]>();
	const [sheet, setSheet] = useState<Saved>();
	const [statusMap, setStatusMap] = useState<Record<string, string>>({});
	const [sort, setSort] = useState<{ key: string; dir: 1 | -1 }>({ key: "", dir: 1 });
	const [filters, setFilters] = useState<Record<string, string>>({});
	const [statusTab, setStatusTab] = useState("all");
	const [checked, setChecked] = useState<Set<string>>(new Set());
	const [limit, setLimit] = useState(PAGE);
	const [message, setMessage] = useState("");
	const [failed, setFailed] = useState(false);
	const [saveError, setSaveError] = useState("");
	const [reload, setReload] = useState(0);
	const [saving, setSaving] = useState(false);
	const queue = useRef({ pending: Promise.resolve() as Promise<unknown>, current: undefined as Saved | undefined });
	const [menu, setMenu] = useState<{ left: number; top: number; pks: string[] }>();
	const menuRow = useRef<HTMLElement | null>(null);
	const anchor = useRef<string>();
	const [focusKey, setFocusKey] = useState<string>();
	const [hiddenCols, setHiddenCols] = useState<string[]>([]);
	const [colOrder, setColOrder] = useState<string[]>([]);
	const dragColumn = useRef<string>();

	useEffect(() => {
		let stale = false;
		setTypes(undefined);
		setTypesFailed(false);
		objectTypes()
			.then((all) => {
				if (stale) return;
				setTypes(all);
				setTypeName((current) => current || all[0]?.apiName || "");
			})
			.catch(() => {
				if (!stale) setTypesFailed(true);
			});
		return () => {
			stale = true;
		};
	}, [typesReload]);

	useEffect(() => {
		if (!typeName) return;
		setObjs(undefined);
		setChecked(new Set());
		setFilters({});
		setSort({ key: "", dir: 1 });
		setLimit(PAGE);
		setFailed(false);
		const params = new URLSearchParams(location.search);
		if (params.get("type") !== typeName) {
			params.set("type", typeName);
			history.replaceState(history.state, "", `${location.pathname}?${params}${location.hash}`);
		}
		let stale = false;
		listObjects(typeName, 500)
			.then((r) => {
				if (!stale) setObjs(r.data);
			})
			.catch(() => {
				if (stale) return;
				setObjs([]);
				setFailed(true);
			});
		return () => {
			stale = true;
		};
	}, [typeName, reload]);

	const type = (types ?? []).find((t) => t.apiName === typeName);
	useArtifactTitle(sheet ? String(sheet.title) : type ? `${type.pluralDisplayName ?? type.displayName} sheet` : "Sheets");
	const find = usePeople([sheet?.updatedBy]);
	const editor = find(sheet?.updatedBy);
	const allColumns = Object.keys(type?.properties ?? {}).filter((k) => !["geoshape", "geopoint", "mediaReference"].includes(type?.properties[k]?.dataType.type ?? ""));
	const orderedColumns = orderColumns(allColumns, colOrder);
	const columns = orderedColumns.filter((k) => !hiddenCols.includes(k));
	const labelOf = (key: string) => (key === "__status" ? "Status" : key === "__title" ? "Title" : (type?.properties[key]?.displayName ?? humanize(key)));

	const statusOf = (o: Obj) => statusMap[String(o.__primaryKey)] ?? "New";
	const cell = (o: Obj, key: string) => (key === "__status" ? statusOf(o) : key === "__title" ? titleOf(o, type) : o[key]);

	const copyGeneration = useRef(0);
	const persist = async (next: Record<string, string>, nextHidden = hiddenCols, nextOrder = colOrder) => {
		if (readOnly) return;
		copyGeneration.current++;
		const before = statusMap;
		const beforeHidden = hiddenCols;
		const beforeOrder = colOrder;
		setStatusMap(next);
		setHiddenCols(nextHidden);
		setColOrder(nextOrder);
		setSaveError("");
		setMessage("");
		setSaving(true);
		const title = `${type?.pluralDisplayName ?? type?.displayName ?? typeName} sheet`;
		const session = queue.current;
		const parentRid = takeNextSaveParent();
		const run = async () => {
			const open = session.current;
			const body = { objectType: typeName, statuses: next, hiddenColumns: nextHidden, columnOrder: nextOrder, ...(open ? {} : { title, ...(parentRid ? { parentRid } : {}) }) };
			try {
				const result = open ? await saved.update("sheets", open.id, body) : await saved.create("sheets", body);
				session.current = result;
				if (queue.current !== session) return;
				setSheet(result);
				if (session.pending === turn) {
					setStatusMap(next);
					setHiddenCols(nextHidden);
					setColOrder(nextOrder);
					setSaveError("");
					setMessage(`Saved ${new Date(result.updatedAt).toLocaleTimeString()}`);
				}
			} catch (error) {
				if (queue.current === session && session.pending === turn) {
					setStatusMap((session.current?.statuses as Record<string, string>) ?? (open ? before : {}));
					setHiddenCols(Array.isArray(session.current?.hiddenColumns) ? (session.current.hiddenColumns as string[]) : open ? beforeHidden : []);
					setColOrder(Array.isArray(session.current?.columnOrder) ? (session.current.columnOrder as string[]) : open ? beforeOrder : []);
					setMessage("");
					setSaveError(saveFailure(error));
				}
			}
		};
		const turn = session.pending.then(run);
		session.pending = turn;
		await turn;
		if (queue.current === session && session.pending === turn) setSaving(false);
	};
	const newSheet = async () => {
		if (readOnly || !type) return;
		startSheet(typeName);
		const session = queue.current;
		setSaving(true);
		const run = async () => {
			try {
				const result = await saved.create("sheets", { objectType: typeName, statuses: {}, hiddenColumns: [], columnOrder: [], title: `${type?.pluralDisplayName ?? type?.displayName ?? typeName} sheet` });
				session.current = result;
				if (queue.current !== session) return;
				if (session.pending === turn) {
					navigate(`${location.pathname}?sheet=${encodeURIComponent(result.id)}${location.hash}`);
					focusTitle();
				}
			} catch (error) {
				if (queue.current === session && session.pending === turn) setSaveError(saveFailure(error));
			}
		};
		const turn = session.pending.then(run);
		session.pending = turn;
		await turn;
		if (queue.current === session && session.pending === turn) setSaving(false);
	};
	const { reload: reloadSheet } = useArtifactFile(
		"sheets",
		sheet?.id,
		(item) => {
			setRequestedSheet(item.id);
			queue.current = { pending: Promise.resolve(), current: item };
			setSheetFailed("");
			setSaving(false);
			setSaveError("");
			setMessage("");
			setSheet(item);
			setChecked(new Set());
			anchor.current = undefined;
			setFocusKey(undefined);
			setMenu(undefined);
			setFilters({});
			setSort({ key: "", dir: 1 });
			setStatusTab("all");
			setLimit(PAGE);
			setStatusMap((item.statuses as Record<string, string>) ?? {});
			setHiddenCols(Array.isArray(item.hiddenColumns) ? (item.hiddenColumns as string[]) : []);
			setColOrder(Array.isArray(item.columnOrder) ? (item.columnOrder as string[]) : []);
			setTypeName(String(item.objectType ?? ""));
		},
		(title) => {
			if (queue.current.current) queue.current.current = { ...queue.current.current, title };
			setSheet((s) => s && { ...s, title });
		},
		() => {
			const failedRid = new URLSearchParams(location.search).get("sheet") ?? "";
			setRequestedSheet(failedRid);
			setSheetFailed(failedRid);
		},
	);
	useEffect(() => {
		const sync = () => {
			const wanted = new URLSearchParams(location.search).get("sheet") ?? "";
			setSheetFailed("");
			if (wanted !== (sheet?.id ?? "")) {
				queue.current = { pending: Promise.resolve(), current: wanted ? queue.current.current : undefined };
				setSaving(false);
				if (!wanted) {
					setSheet(undefined);
					setStatusMap({});
					setSaveError("");
					setMessage("");
					setHiddenCols([]);
					setColOrder([]);
					setChecked(new Set());
					anchor.current = undefined;
					setFocusKey(undefined);
					setMenu(undefined);
					setFilters({});
					setSort({ key: "", dir: 1 });
					setStatusTab("all");
					setLimit(PAGE);
					setTypeName(new URLSearchParams(location.search).get("type") ?? types?.[0]?.apiName ?? "");
				}
			}
			setRequestedSheet(wanted);
		};
		addEventListener("popstate", sync);
		return () => removeEventListener("popstate", sync);
	}, [sheet?.id, types]);
	const sheetLoading = Boolean(requestedSheet && sheet?.id !== requestedSheet && sheetFailed !== requestedSheet);
	const sheetError = Boolean(requestedSheet && sheetFailed === requestedSheet);
	const sheetUnavailable = sheetLoading || sheetError;
	const startSheet = (apiName: string) => {
		if (requestedSheet) {
			const params = new URLSearchParams(location.search);
			params.delete("sheet");
			history.replaceState(history.state, "", `${location.pathname}?${params}${location.hash}`);
		}
		setSheetFailed("");
		setRequestedSheet("");
		queue.current = { pending: Promise.resolve(), current: undefined };
		setSheet(undefined);
		setStatusMap({});
		setSaving(false);
		setSaveError("");
		setMessage("");
		setHiddenCols([]);
		setColOrder([]);
		setFilters({});
		setSort({ key: "", dir: 1 });
		setStatusTab("all");
		setChecked(new Set());
		setFocusKey(undefined);
		anchor.current = undefined;
		setMenu(undefined);
		setLimit(PAGE);
		setTypeName(apiName);
	};
	const pickType = (apiName: string) => {
		if (apiName === typeName && !sheet && !requestedSheet) return;
		startSheet(apiName);
	};
	useCommands({
		new: () => void newSheet(),
		save: () => {
			if (sheetUnavailable) return;
			persist(statusMap);
		},
	});

	const statusFocus = useRef<HTMLElement>();
	const setStatus = (pks: string[], value: string) => {
		const focused = document.activeElement;
		const menuFocused = focused?.closest(".bp6-menu");
		const rowFocused = focused?.closest<HTMLElement>(".gx-sh-table tbody tr[data-pk]");
		const statusFilter = filters.__status?.trim().toLowerCase();
		if (menuFocused || (rowFocused && pks.includes(rowFocused.dataset.pk ?? ""))) {
			const target = statusTab !== "all" && statusTab !== value
				? document.querySelector<HTMLElement>('.gx-sh-tabs [role="tab"][aria-selected="true"]')
				: statusFilter && !value.toLowerCase().includes(statusFilter)
					? document.querySelector<HTMLElement>('.gx-sh-filters input[aria-label="Filter status"]')
					: null;
			if (menuFocused && !menuFocused.classList.contains("gx-sh-context-menu")) statusFocus.current = target ?? undefined;
			target?.focus();
		}
		return persist({ ...statusMap, ...Object.fromEntries(pks.map((pk) => [pk, value])) });
	};

	const availableObjs = sheetUnavailable ? [] : (objs ?? []);
	const filtered = availableObjs
		.filter((o) => statusTab === "all" || statusOf(o) === statusTab)
		.filter((o) =>
			Object.entries(filters).every(([k, v]) => {
				const needle = v.trim().toLowerCase();
				if (!needle) return true;
				return formatValue(cell(o, k)).toLowerCase().includes(needle);
			}),
		);
	const rows = sort.key
		? [...filtered].sort((a, b) => compareCells(cell(a, sort.key), cell(b, sort.key), sort.dir))
		: filtered;
	const selected = rows.filter((o) => checked.has(String(o.__primaryKey)));
	const hidden = sheetUnavailable ? 0 : checked.size - selected.length;
	const counts = Object.fromEntries(statuses.map((s) => [s.name, availableObjs.filter((o) => statusOf(o) === s.name).length]));

	const hideColumn = (key: string, fromOwnMenu = false) => {
		const nextHidden = toggleHidden(hiddenCols, key);
		if (nextHidden.includes(key)) {
			if (fromOwnMenu && document.activeElement?.closest(".gx-sh-column-portal")) {
				requestAnimationFrame(() => {
					const fallback =
						document.querySelector<HTMLElement>('.gx-sh-filters input[aria-label="Filter status"]') ??
						document.querySelector<HTMLElement>('.gx-sh-tabs [role="tab"][aria-selected="true"]');
					if (document.activeElement === document.body || document.activeElement?.closest(".bp6-overlay")) fallback?.focus();
				});
			}
			setFilters((current) => {
				if (!current[key]) return current;
				const next = { ...current };
				delete next[key];
				return next;
			});
			setSort((current) => (current.key === key ? { key: "", dir: 1 } : current));
		}
		return persist(statusMap, nextHidden, colOrder);
	};
	const shiftColumn = (key: string, delta: -1 | 1) => persist(statusMap, hiddenCols, moveColumn(allColumns, colOrder, hiddenCols, key, delta));
	const columnMenu = (key: string) => {
		const index = columns.indexOf(key);
		return (
			<Menu onKeyDown={navigateMenu}>
				<MenuItem icon="sort-asc" text="Sort ascending" active={sort.key === key && sort.dir === 1} onClick={() => setSort({ key, dir: 1 })} />
				<MenuItem icon="sort-desc" text="Sort descending" active={sort.key === key && sort.dir === -1} onClick={() => setSort({ key, dir: -1 })} />
				{sort.key === key && <MenuItem icon="cross" text="Clear sort" onClick={() => setSort({ key: "", dir: 1 })} />}
				<MenuDivider />
				{!key.startsWith("__") && (
					<>
						<MenuItem icon="arrow-left" text="Move left" disabled={index <= 0} onClick={() => shiftColumn(key, -1)} />
						<MenuItem icon="arrow-right" text="Move right" disabled={index < 0 || index >= columns.length - 1} onClick={() => shiftColumn(key, 1)} />
						<MenuItem icon="eye-off" text="Hide column" onClick={() => hideColumn(key, true)} />
					</>
				)}
				<MenuItem icon="column-layout" text="Configure columns" submenuProps={{ className: "gx-sh-config-menu" }} popoverProps={{ modifiers: { preventOverflow: { options: { altAxis: true, padding: 16 } } } }}>
					{orderedColumns.map((c) => (
						<MenuItem key={c} className="gx-sh-config-column" title={labelOf(c)} text={labelOf(c)} icon={hiddenCols.includes(c) ? "blank" : "tick"} shouldDismissPopover={false} onClick={() => hideColumn(c, c === key)} />
					))}
					{(hiddenCols.length > 0 || colOrder.length > 0) && (
						<>
							<MenuDivider />
							{hiddenCols.length > 0 && <MenuItem text="Show all columns" onClick={() => persist(statusMap, [], colOrder)} />}
							{colOrder.length > 0 && <MenuItem text="Reset column order" onClick={() => persist(statusMap, hiddenCols, [])} />}
						</>
					)}
				</MenuItem>
			</Menu>
		);
	};
	const header = (key: string, label: string) => (
		<th
			key={key}
			aria-sort={sort.key === key ? (sort.dir === 1 ? "ascending" : "descending") : undefined}
			draggable={!readOnly && !key.startsWith("__")}
			onDragStart={() => {
				dragColumn.current = key;
			}}
			onDragOver={(event) => {
				if (dragColumn.current && dragColumn.current !== key && !key.startsWith("__")) event.preventDefault();
			}}
			onDrop={(event) => {
				const source = dragColumn.current;
				dragColumn.current = undefined;
				if (!source || key.startsWith("__")) return;
				event.preventDefault();
				persist(statusMap, hiddenCols, dropColumn(allColumns, colOrder, source, key));
			}}
			onDragEnd={() => {
				dragColumn.current = undefined;
			}}
		>
			<span className="gx-sh-head-cell">
				<Button
					variant="minimal"
					size="small"
					className={`gx-sh-sort${sort.key === key ? " gx-sh-sorted" : ""}`}
					title={label}
					text={label}
					endIcon={sort.key === key ? (sort.dir === 1 ? "chevron-up" : "chevron-down") : "double-caret-vertical"}
					onClick={() => setSort((s) => (s.key !== key ? { key, dir: 1 } : s.dir === 1 ? { key, dir: -1 } : { key: "", dir: 1 }))}
				/>
				{!readOnly && <Popover enforceFocus={false} content={columnMenu(key)} placement="bottom-end" shouldReturnFocusOnClose={!columnFocus.current} onOpened={columnOpened} portalClassName="gx-sh-column-portal" modifiers={{ preventOverflow: { options: { altAxis: true, tether: false, padding: 8 } } }} onOpening={(node) => node.closest(".gx-sh-column-portal")?.removeAttribute("inert")} onClosing={(node) => node.closest(".gx-sh-column-portal")?.setAttribute("inert", "")} onClose={columnClose} onClosed={columnClosed}>
					<Button variant="minimal" size="small" className="gx-sh-col-menu" icon="caret-down" aria-label={`${label} column menu`} />
				</Popover>}
			</span>
		</th>
	);

	const statusItems = (pks: string[], current?: string) =>
		statuses.map((s, i) => (
			<MenuItem
				key={s.name}
				text={s.name}
				label={String(i + 1)}
				active={s.name === current}
				icon={<span className={`gx-sh-dot gx-sh-${s.name.toLowerCase()}`} />}
				onClick={() => setStatus(pks, s.name)}
			/>
		));
	const statusMenu = (pks: string[], current?: string) => <Menu onKeyDown={navigateMenu}>{statusItems(pks, current)}</Menu>;
	const navigateMenu = (event: React.KeyboardEvent<HTMLUListElement>) => {
		if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
			if (event.key === "Escape") event.stopPropagation();
			return;
		}
		if (event.defaultPrevented) return;
		const target = event.target instanceof HTMLElement ? event.target : null;
		const menu = target?.closest<HTMLElement>('[role="menu"]') ?? event.currentTarget;
		const itemsOf = (node: HTMLElement) => Array.from(node.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')).filter((item) => item.closest('[role="menu"]') === node);
		if (event.key === "ArrowRight" && target?.matches('[role="menuitem"]') && target.parentElement?.classList.contains("bp6-submenu")) {
			event.preventDefault();
			const sub = target.parentElement;
			const focusSub = (left: number) => {
				if (document.activeElement !== target) return;
				const subMenu = sub.querySelector<HTMLElement>('[role="menu"]');
				const first = subMenu ? itemsOf(subMenu)[0] : undefined;
				if (first) first.focus();
				else if (left > 0) requestAnimationFrame(() => focusSub(left - 1));
			};
			focusSub(25);
			return;
		}
		if (event.key === "ArrowLeft" && menu !== event.currentTarget) {
			const trigger = menu.closest("li.bp6-submenu")?.querySelector<HTMLElement>(':scope > [role="menuitem"]');
			if (trigger) {
				event.preventDefault();
				trigger.focus();
				return;
			}
		}
		if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
		const items = itemsOf(menu);
		if (!items.length) return;
		const index = items.indexOf(document.activeElement as HTMLElement);
		const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
		event.preventDefault();
		items[next]?.focus();
	};
	const statusOpened = (node: HTMLElement) => {
		const focused = document.activeElement;
		if (focused?.closest(".bp6-menu")) return;
		if (focused !== document.body && !node.closest(".bp6-overlay")?.contains(focused) && !focused?.matches(".gx-sh-status, .gx-sh-foot .bp6-popover-target button")) return;
		node.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
	};
	const columnFocus = useRef<HTMLElement>();
	const columnOpened = (node: HTMLElement) => {
		const focused = document.activeElement;
		if (focused?.closest(".bp6-menu")) return;
		if (focused !== document.body && !node.closest(".bp6-overlay")?.contains(focused) && !focused?.matches(".gx-sh-col-menu")) return;
		node.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')?.focus();
	};
	const outsideTarget = (event?: React.SyntheticEvent<HTMLElement>) => {
		const raw = event?.nativeEvent ?? event;
		if (raw instanceof MouseEvent && raw.target instanceof Element && !raw.target.closest(".bp6-popover")) {
			const control = raw.target.closest("label")?.control;
			if (control instanceof HTMLElement) return control;
			return raw.target.closest<HTMLElement>("input, button, a, select, textarea, [tabindex]") ?? undefined;
		}
		return undefined;
	};
	const openMenuItem = (target: HTMLElement) =>
		target.matches(".gx-sh-col-menu, .gx-sh-status, .gx-sh-foot .bp6-popover-target button")
			? document.querySelector<HTMLElement>('.bp6-overlay-open .bp6-menu:not([inert] *) [role="menuitem"]:not([aria-disabled="true"])')
			: null;
	const columnClose = (event?: React.SyntheticEvent<HTMLElement>) => {
		const target = outsideTarget(event);
		if (target) columnFocus.current = target;
	};
	const columnClosed = (node: HTMLElement) => {
		const target = columnFocus.current;
		columnFocus.current = undefined;
		if (!target?.isConnected || target.closest("[inert]")) return;
		const active = document.activeElement;
		if (active && active !== document.body && !node.contains(active) && !active.closest("[inert]") && !active.matches(".gx-sh-col-menu")) return;
		(openMenuItem(target) ?? target).focus();
	};
	const statusClose = (event?: React.SyntheticEvent<HTMLElement>) => {
		const target = outsideTarget(event);
		if (target) statusFocus.current = target;
	};
	const statusClosed = (node: HTMLElement) => {
		const target = statusFocus.current;
		statusFocus.current = undefined;
		if (!target?.isConnected || target.closest("[inert]")) return;
		const active = document.activeElement;
		if (active && active !== document.body && !node.contains(active) && !active.closest("[inert]") && !active.matches(".gx-sh-status, .gx-sh-foot .bp6-popover-target button")) return;
		(openMenuItem(target) ?? target).focus();
	};

	const filtering = Object.values(filters).some((v) => v.trim());
	const view = sheetView({ loaded: Boolean(objs), failed, total: objs?.length ?? 0, shown: rows.length, statusTab, filtering, noTypes: types?.length === 0 });
	const retryFocus = useRef(false);
	useEffect(() => {
		if (!retryFocus.current || sheetLoading) return;
		if (failed || typesFailed || sheetError) {
			const retry = document.querySelector<HTMLElement>(".gx-sh-main .bp6-non-ideal-state button");
			if (!retry) return;
			retryFocus.current = false;
			if (document.activeElement === document.body) retry.focus();
			return;
		}
		if (!objs && types?.length !== 0) return;
		const target =
			document.querySelector<HTMLElement>('.gx-sh-filters input[aria-label="Filter status"]') ??
			document.querySelector<HTMLElement>('.gx-sh-tabs [role="tab"][aria-selected="true"]');
		if (!target) return;
		retryFocus.current = false;
		if (document.activeElement === document.body) target.focus();
	}, [objs, types, failed, typesFailed, sheetLoading, sheetError]);
	const focusFilters = () => requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.gx-sh-filters input[aria-label="Filter status"]')?.focus());
	const retryObjects = () => {
		retryFocus.current = true;
		setReload((n) => n + 1);
	};
	const retryTypes = () => {
		retryFocus.current = true;
		setTypesReload((n) => n + 1);
	};
	const clearView = () => {
		setFilters({});
		setSort({ key: "", dir: 1 });
		setStatusTab("all");
		focusFilters();
	};

	const rowKeys = rows.map((o) => String(o.__primaryKey));
	const toggleAll = () => setChecked(selected.length === rows.length ? new Set() : new Set(rowKeys));
	const visibleKeys = rowKeys.slice(0, limit);
	const pick = (pk: string, extend: boolean) => {
		getSelection()?.removeAllRanges();
		const origin = focusKey && visibleKeys.includes(focusKey) ? focusKey : pk;
		const start = extend && anchor.current && visibleKeys.includes(anchor.current) ? anchor.current : origin;
		setChecked((s) => clickSelect(s, visibleKeys, start, pk, extend));
		anchor.current = extend ? start : pk;
		setFocusKey(pk);
	};
	useEffect(() => {
		if (!menu) return;
		const close = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			if (event.isComposing || event.keyCode === 229) {
				event.stopPropagation();
				return;
			}
			const active = document.activeElement;
			const restore = active instanceof HTMLElement && !!active.closest(".gx-sh-context-menu");
			setMenu(undefined);
			if (restore) menuRow.current?.focus({ preventScroll: true });
		};
		addEventListener("keydown", close, true);
		return () => removeEventListener("keydown", close, true);
	}, [menu]);
	const openMenu = (event: React.MouseEvent<HTMLTableRowElement>, pk: string) => {
		if (readOnly) return;
		event.preventDefault();
		menuRow.current = event.currentTarget;
		const pks = contextTargets(checked, rowKeys, pk);
		if (!checked.has(pk)) {
			setChecked(new Set([pk]));
			anchor.current = pk;
		}
		setFocusKey(pk);
		setMenu({ left: event.clientX, top: event.clientY, pks });
	};
	const menuObjs = rows.filter((o) => menu?.pks.includes(String(o.__primaryKey)));
	const exportKeys = ["__status", "__title", ...columns];
	const grid = (list: Obj[]) => list.map((o) => exportKeys.map((k) => formatValue(cell(o, k))));
	const exportCsv = (list: Obj[]) => {
		copyGeneration.current++;
		const blob = new Blob([toCsv(exportKeys.map(labelOf), grid(list))], { type: "text/csv;charset=utf-8" });
		const link = document.createElement("a");
		link.href = URL.createObjectURL(blob);
		link.download = csvFileName(String(sheet?.title ?? `${type?.pluralDisplayName ?? typeName} sheet`));
		document.body.append(link);
		link.click();
		link.remove();
		setTimeout(() => URL.revokeObjectURL(link.href), 1000);
		setSaveError("");
		setMessage(`Exported ${list.length} ${list.length === 1 ? "row" : "rows"}`);
	};
	const copyRows = async (list: Obj[]) => {
		const generation = ++copyGeneration.current;
		const session = queue.current;
		setSaveError("");
		const clipboard = navigator.clipboard;
		const write = clipboard ? (text: string) => clipboard.writeText(text) : undefined;
		const result = await copyResult(write, toTsv([exportKeys.map(labelOf), ...grid(list)]), list.length);
		if (queue.current !== session || copyGeneration.current !== generation) return;
		const failure = /^Could not copy \d+ rows?: (clipboard .+)$/.exec(result)?.[1];
		setMessage(failure ? `Could not copy: ${failure} (${result})` : result);
	};

	const openObject = (o: Obj) => navigate(`/workspace/dossier?object=${o.__apiName}/${encodeURIComponent(String(o.__primaryKey))}`);

	const keys = useRef({ selected, setStatus, visibleKeys, rowKeys, focusKey, objs, type, copyRows, sheetUnavailable });
	keys.current = { selected, setStatus, visibleKeys, rowKeys, focusKey, objs, type, copyRows, sheetUnavailable };
	useEffect(() => {
		const listen = (event: KeyboardEvent) => {
			if (event.isComposing || event.keyCode === 229) return;
			if (keys.current.sheetUnavailable || document.querySelector('.bp6-overlay-open [role="menu"], .bp6-overlay-open [role="dialog"]')) return;
			const target = event.target as HTMLElement | null;
			if (target?.closest("input, textarea, select, [contenteditable=true], [role=menu], [role=tablist], .bp6-overlay")) return;
			if (target?.closest("button, a, [role=button]") && !target.closest(".gx-sh-table tbody")) return;
			if (event.altKey) return;
			const { selected: current, setStatus: apply, visibleKeys: all, rowKeys: every, focusKey: at, objs: list, copyRows: copy } = keys.current;
			if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "a") {
				event.preventDefault();
				getSelection()?.removeAllRanges();
				setChecked(new Set(every));
				return;
			}
			if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "c" && current.length) {
				if (getSelection()?.toString()) return;
				event.preventDefault();
				copy(current);
				return;
			}
			if (event.metaKey || event.ctrlKey) return;
			if (event.key === "Escape") {
				setChecked(new Set());
				anchor.current = undefined;
				return;
			}
			const origin = target?.closest<HTMLElement>(".gx-sh-table tbody tr[data-pk]")?.dataset.pk ?? at;
			if (["ArrowDown", "ArrowUp", "Home", "End", "PageDown", "PageUp"].includes(event.key)) {
				const body = document.querySelector<HTMLElement>(".gx-sh-table tbody tr[data-pk]");
				const pane = body?.closest<HTMLElement>(".gx-sh-wrap");
				const page = body && pane ? Math.floor(pane.clientHeight / Math.max(1, body.offsetHeight)) - 1 : 10;
				const next = navTarget(all, origin, event.key, page);
				if (!next) return;
				event.preventDefault();
				if (event.shiftKey) {
					if (origin !== at || !anchor.current || !all.includes(anchor.current)) anchor.current = origin && all.includes(origin) ? origin : next;
					setChecked(new Set(rangeBetween(all, anchor.current, next)));
				} else {
					setChecked(new Set([next]));
					anchor.current = next;
				}
				setFocusKey(next);
				const row = document.querySelector<HTMLElement>(`.gx-sh-table tbody tr[data-pk="${CSS.escape(next)}"]`);
				row?.focus({ preventScroll: true });
				row?.scrollIntoView({ block: "nearest" });
				return;
			}
			if ((event.key === " " || event.key === "Enter") && origin && all.includes(origin) && !target?.closest("button, a")) {
				event.preventDefault();
				if (event.key === " ") {
					setChecked((s) => {
						const next = new Set(s);
						next.has(origin) ? next.delete(origin) : next.add(origin);
						return next;
					});
					anchor.current = origin;
					setFocusKey(origin);
					return;
				}
				const o = list?.find((x) => String(x.__primaryKey) === origin);
				if (o) openObject(o);
				return;
			}
			const name = statusShortcut(event.key, statuses.map((s) => s.name));
			if (readOnly || !name || !current.length) return;
			event.preventDefault();
			apply(current.map((o) => String(o.__primaryKey)), name);
		};
		addEventListener("keydown", listen);
		return () => removeEventListener("keydown", listen);
	}, []);


	const pressedButton = useRef<{ target: Element; key: string }>();

	return (
		<div
			className="gx-sh"
			onBlurCapture={(event) => {
				if (pressedButton.current?.target === event.target) pressedButton.current = undefined;
			}}
			onKeyDownCapture={(event) => {
				const composing = event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
				if (composing) pressedButton.current = undefined;
				if (event.key !== "Enter" && event.key !== " ") return;
				const button = event.target instanceof Element ? event.target.closest("button") : null;
				if (composing) {
					if (button || (event.target instanceof Element && event.target.closest('[role="menuitem"]'))) event.stopPropagation();
					return;
				}
				if (!event.repeat) pressedButton.current = button ? { target: button, key: event.key } : undefined;
			}}
			onKeyUpCapture={(event) => {
				if (event.key !== "Enter" && event.key !== " ") return;
				const button = event.target instanceof Element ? event.target.closest("button") : null;
				if (!button) {
					pressedButton.current = undefined;
					return;
				}
				const pressed = pressedButton.current;
				pressedButton.current = undefined;
				if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || pressed?.target !== button || pressed.key !== event.key) {
					event.preventDefault();
					event.stopPropagation();
					if (button instanceof HTMLElement && document.activeElement === button) {
						button.blur();
						button.focus({ preventScroll: true });
					}
				}
			}}
		>
			<div className="gx-sh-frame">
				<div className="gx-sh-head">
					{type && <IconFor name={visualOf(type.apiName, type).icon} color={visualOf(type.apiName, type).color} size={20} />}
					<span className="gx-sh-title-text">{type?.pluralDisplayName ?? type?.displayName ?? "Sheets"}</span>
					<span className="gx-toolbar-spacer" />
					{!readOnly && type && <Button variant="minimal" size="small" icon="add" text="New sheet" onClick={() => void newSheet()} />}
					{!sheetUnavailable && saving && <Spinner size={14} aria-label="Saving sheet" />}
					{!sheetUnavailable && saveError && (
						<span className="gx-sh-error" role="alert">
							{saveError}
						</span>
					)}
					{!sheetUnavailable && message && !saveError && <span className="gx-muted" role="status">{message}</span>}
					<span className="gx-sh-count">
						{rows.length} {rows.length === 1 ? "row" : "rows"}
					</span>
				</div>
				<div className="gx-sh-tabs">
					<Tabs id="sheet-status" selectedTabId={statusTab} onChange={(id) => setStatusTab(String(id))}>
						<Tab id="all" title="All" tagContent={availableObjs.length} tagProps={{ minimal: true }} />
						{statuses.map((s) => (
							<Tab key={s.name} id={s.name} title={s.name} tagContent={counts[s.name] ?? 0} tagProps={{ minimal: true }} />
						))}
					</Tabs>
					<span className="gx-toolbar-spacer" />
					<Button
						variant="minimal"
						size="small"
						icon="filter-remove"
						text="Clear filters"
						disabled={sheetUnavailable || (!Object.values(filters).some(Boolean) && !sort.key)}
						onClick={(event) => {
							if (event.currentTarget === document.activeElement) {
								const target = document.querySelector<HTMLElement>('.gx-sh-filters input[aria-label="Filter status"]') ?? document.querySelector<HTMLElement>('.gx-sh-tabs [role="tab"][aria-selected="true"]');
								target?.focus();
							}
							setFilters({});
							setSort({ key: "", dir: 1 });
						}}
					/>
				</div>
				<div className="gx-sh-body">
					<aside className="gx-sh-side" aria-label="Object types">
						<div className="gx-sh-side-head">
							<span>Object types</span>
							<span className="gx-toolbar-spacer" />
							<span className="gx-sh-side-n">{types?.length ?? ""}</span>
						</div>
						<div className="gx-sh-types">
							{!types && !typesFailed && <Spinner size={16} className="gx-pad" />}
							{types && !types.length && <div className="gx-sh-side-empty">No object types</div>}
							{(types ?? []).map((t) => {
								const v = visualOf(t.apiName, t);
								return (
									<Button variant="minimal" key={t.apiName} className={`gx-sh-type${t.apiName === typeName ? " gx-active" : ""}`} aria-current={t.apiName === typeName ? "true" : undefined} title={t.pluralDisplayName ?? t.displayName} onClick={() => pickType(t.apiName)}>
										<IconFor name={v.icon} color={v.color} />
										<span className="gx-sh-type-label">{t.pluralDisplayName ?? t.displayName}</span>
									</Button>
								);
							})}
						</div>
					</aside>
					<section className="gx-sh-main">
					{sheetLoading && <NonIdealState icon={<Spinner size={30} />} title="Loading sheet" />}
					{sheetError && (
						<NonIdealState
							icon="issue"
							title="Could not load sheet"
							description="The saved sheet did not load."
							action={
								<Button
									icon="refresh"
									text="Retry"
									onClick={() => {
										retryFocus.current = true;
										setSheetFailed("");
										reloadSheet();
									}}
								/>
							}
						/>
					)}
					{!sheetLoading && !sheetError && typesFailed && <NonIdealState icon="error" title="Could not load object types" description="The object type list did not load." action={<Button icon="refresh" text="Try again" onClick={retryTypes} />} />}
					{!sheetLoading && !sheetError && !typesFailed && view === "no-types" && <NonIdealState icon="cube" title="No object types" description="Add an object type to the ontology to triage its objects here." />}
					{!sheetLoading && !sheetError && !typesFailed && view === "loading" && <NonIdealState icon={<Spinner size={30} />} title="Loading objects" />}
					{!sheetLoading && !sheetError && !typesFailed && view === "error" && (
						<NonIdealState
							icon="error"
							title="Could not load objects"
							description={`The ${type?.displayName ?? "object"} list did not load.`}
							action={<Button icon="refresh" text="Try again" onClick={retryObjects} />}
						/>
					)}
					{!sheetLoading && !sheetError && !typesFailed && view === "empty" && <NonIdealState icon="th" title="No objects" description="This object type has no objects yet." />}
					{!sheetLoading && !sheetError && !typesFailed && view === "no-status" && (
						<NonIdealState
							icon="tick-circle"
							title={`No ${statusTab.toLowerCase()} rows`}
							description={readOnly ? undefined : "Set a status on selected rows to move them here."}
							action={<Button icon="filter-remove" text="Show all rows" onClick={clearView} />}
						/>
					)}
					{!sheetLoading && !sheetError && !typesFailed && (view === "rows" || view === "no-match") && (
						<div className="gx-table-wrap gx-sh-wrap">
							<HTMLTable compact interactive role="grid" aria-multiselectable className="gx-table gx-sh-table">
								<thead>
									<tr>
										<th className="gx-check">
											<Checkbox
												aria-label="Select all"
												checked={rows.length > 0 && selected.length === rows.length}
												indeterminate={selected.length > 0 && selected.length < rows.length}
												onChange={toggleAll}
											/>
										</th>
										{header("__status", "Status")}
										{header("__title", "Title")}
										{columns.map((c) => header(c, labelOf(c)))}
									</tr>
									<tr className="gx-sh-filters">
										<th />
										{["__status", "__title", ...columns].map((c) => (
											<th key={c}>
												<InputGroup className={filters[c]?.trim() ? "gx-sh-filtered" : undefined} small placeholder="Filter" aria-label={`Filter ${c === "__status" ? "status" : c === "__title" ? "title" : humanize(c)}`} value={filters[c] ?? ""} onValueChange={(v) => setFilters((f) => ({ ...f, [c]: v }))} />
											</th>
										))}
									</tr>
								</thead>
								<tbody>
									{view === "no-match" && (
										<tr className="gx-sh-nomatch">
											<td colSpan={columns.length + 3}>
												<NonIdealState
													icon="search"
													title="No rows match"
													description="Change or clear the filters to see more rows."
													action={<Button icon="filter-remove" text="Clear filters" onClick={clearView} />}
												/>
											</td>
										</tr>
									)}
									{rows.slice(0, limit).map((o) => {
										const pk = String(o.__primaryKey);
										const current = statusOf(o);
										return (
											<tr
												key={pk}
												data-pk={pk}
												className={[checked.has(pk) ? "gx-sh-checked" : "", focusKey === pk ? "gx-sh-focus" : ""].filter(Boolean).join(" ") || undefined}
												aria-selected={checked.has(pk)}
												tabIndex={-1}
												onContextMenu={(event) => openMenu(event, pk)}
												onDoubleClick={(event) => {
													if ((event.target as HTMLElement).closest("button, input, label, a")) return;
													openObject(o);
												}}
												onClick={(event) => {
													if ((event.target as HTMLElement).closest("button, input, label, a")) return;
													if (event.shiftKey || event.metaKey || event.ctrlKey) return pick(pk, event.shiftKey);
													if (getSelection()?.toString()) return;
													anchor.current = pk;
													setFocusKey(pk);
													setChecked((s) => (s.size === 1 && s.has(pk) ? new Set() : new Set([pk])));
												}}
											>
												<td className="gx-check">
													<Checkbox
														aria-label={`Select ${titleOf(o, type)}`}
														checked={checked.has(pk)}
														onChange={() => undefined}
														onClick={(event) => pick(pk, event.shiftKey)}
													/>
												</td>
												<td>
													{readOnly ? (
														<span className="gx-sh-status gx-sh-status-static">
															<span className={`gx-sh-dot gx-sh-${current.toLowerCase()}`} />
															{current}
														</span>
													) : <Popover enforceFocus={false} shouldReturnFocusOnClose={!statusFocus.current} content={statusMenu([pk], current)} placement="bottom-start" onOpened={statusOpened} onOpening={(node) => node.removeAttribute("inert")} onClosing={(node) => node.setAttribute("inert", "")} onClose={statusClose} onClosed={statusClosed}>
														<Button size="small" variant="minimal" className="gx-sh-status" icon={<span className={`gx-sh-dot gx-sh-${current.toLowerCase()}`} />} text={current} endIcon="caret-down" />
													</Popover>}
												</td>
												<td>
													<Button size="small" variant="minimal" className="gx-sh-title" title={titleOf(o, type)} onClick={() => openObject(o)}>
														<span className="gx-sh-title-label">{titleOf(o, type)}</span>
													</Button>
												</td>
												{columns.map((c) => (
													<td key={c} title={formatValue(o[c])}>
														{formatValue(o[c])}
													</td>
												))}
											</tr>
										);
									})}
								</tbody>
							</HTMLTable>
							{rows.length > limit && (
								<div className="gx-sh-more">
									<Button
										variant="minimal"
										text={`Show ${Math.min(PAGE, rows.length - limit)} more of ${rows.length - limit}`}
										onClick={(event) => {
											const next = rowKeys[limit];
											if (rows.length <= limit + PAGE && event.currentTarget === document.activeElement) {
												requestAnimationFrame(() => {
													if (document.activeElement !== document.body) return;
													const row = document.querySelector<HTMLElement>(`.gx-sh-table tbody tr[data-pk="${CSS.escape(next)}"]`);
													if (!row) return;
													row.focus();
													setFocusKey(next);
												});
											}
											setLimit((l) => l + PAGE);
										}}
									/>
								</div>
							)}
						</div>
					)}
					</section>
				</div>
				<ContextMenuPopover
					isOpen={!sheetUnavailable && !!menu}
					modifiers={{ preventOverflow: { options: { altAxis: true, padding: 16 } } }}
					isDarkTheme
					targetOffset={menu}
					onClose={() => {
						if (document.activeElement?.closest(".gx-sh-context-menu")) menuRow.current?.focus({ preventScroll: true });
						setMenu(undefined);
					}}
					onOpened={(node) => node.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')?.focus()}
					content={
						<Menu className="gx-sh-context-menu" onKeyDown={navigateMenu}>
							<MenuDivider title={<span className="gx-sh-context-title" title={menuObjs.length === 1 ? titleOf(menuObjs[0], type) : undefined}>{menuObjs.length === 1 ? titleOf(menuObjs[0], type) : `${menuObjs.length} selected rows`}</span>} />
							{statusItems(menu?.pks ?? [], menuObjs.length && menuObjs.every((o) => statusOf(o) === statusOf(menuObjs[0])) ? statusOf(menuObjs[0]) : undefined)}
							<MenuDivider />
							{menuObjs.length === 1 && <MenuItem icon="document-open" text="Open in dossier" onClick={() => openObject(menuObjs[0])} />}
							<MenuItem icon="graph" text="Send to graph" onClick={() => sendTo("graph", menuObjs)} />
							<MenuItem icon="globe-network" text="Send to map" onClick={() => sendTo("gaia", menuObjs)} />
							<MenuDivider />
							<MenuItem icon="clipboard" text="Copy" label="Ctrl+C" onClick={() => copyRows(menuObjs)} />
							<MenuItem icon="export" text="Export to CSV">
								<MenuItem text={menuObjs.length === 1 ? "This row" : `${menuObjs.length} selected rows`} onClick={() => exportCsv(menuObjs)} />
								<MenuItem text={`All ${rows.length} rows`} onClick={() => exportCsv(rows)} />
							</MenuItem>
						</Menu>
					}
				/>
				<div className="gx-sh-foot">
					{!readOnly && <Tooltip content="Select rows to set their status" disabled={selected.length > 0} placement="top-start" compact>
						<Popover
							enforceFocus={false}
							shouldReturnFocusOnClose={!statusFocus.current}
							onOpening={(node) => node.removeAttribute("inert")}
							onClosing={(node) => node.setAttribute("inert", "")}
							onClose={statusClose}
							onClosed={statusClosed}
							onOpened={statusOpened}
							content={statusMenu(
								selected.map((o) => String(o.__primaryKey)),
								selected.length && selected.every((o) => statusOf(o) === statusOf(selected[0])) ? statusOf(selected[0]) : undefined,
							)}
							placement="top-start"
							modifiers={{ preventOverflow: { options: { altAxis: true, tether: false, padding: 8 } } }}
							disabled={!selected.length}
						>
							<Button text="Set status" endIcon="caret-down" disabled={!selected.length} />
						</Popover>
					</Tooltip>}
					<span className="gx-sh-foot-text">{readOnly && !selected.length ? `${rows.length} ${rows.length === 1 ? "row" : "rows"}` : selectionSummary({ visible: selected.length, hidden, rows: rows.length })}</span>
					<span className="gx-toolbar-spacer" />
					{!sheetUnavailable && sheet?.updatedBy && (
						<span className="gx-sh-foot-text gx-sh-editor">
							<PersonAvatar person={editor} fallback={sheet.updatedBy} size={16} />
							Last triaged by {editor?.displayName ?? "unknown user"} on {new Date(sheet.updatedAt).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
						</span>
					)}
					<Button variant="minimal" text="Clear selection" disabled={sheetUnavailable || !checked.size} onClick={(event) => {
						if (event.currentTarget === document.activeElement) {
							const target = document.querySelector<HTMLElement>('.gx-sh-table thead input[aria-label="Select all"]') ?? document.querySelector<HTMLElement>('.gx-sh-tabs [role="tab"][aria-selected="true"]');
							target?.focus();
						}
						setChecked(new Set());
					}} />
					{!readOnly && (
						<>
							<Button icon="graph" text="Send to graph" disabled={!selected.length} onClick={() => sendTo("graph", selected)} />
							<Button intent="primary" icon="globe-network" text="Send to map" disabled={!selected.length} onClick={() => sendTo("gaia", selected)} />
						</>
					)}
				</div>
			</div>
		</div>
	);
};
