import { Button, ButtonGroup, ContextMenuPopover, HTMLTable, InputGroup, Menu, MenuDivider, MenuItem, NonIdealState, Popover, ProgressBar, Spinner, Tag } from "@blueprintjs/core";
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { listObjects, type Obj, pointOf, type Saved, saved } from "./api";
import { useArtifactFile } from "./files";
import { listCatalogObjects, loadCatalog } from "./logx-catalog";
import { isLate, orderDate, shipmentDate } from "./logx-dates";
import { activateRow, cardNeighbor } from "./logx-keyboard";
import { mapStoreLabel } from "./logx-labels";
import { orderDossierHref } from "./logx-links";
import { lowStockShipmentIds } from "./logx-filters";
import { scopedStoreCount } from "./logx-kpi";
import { closestMapHit } from "./logx-map-hit";
import { boardIsOpening } from "./logx-open";
import { storePoint } from "./logx-point";
import { visibleSelection } from "./logx-selection";
import { logxStages, type LogxStage, shipmentStage } from "./logx-stage";
import { stageWriter } from "./logx-stage-writer";
import { nextStockSort, pendingStockCounts, type StockSort, type StockSortKey, sortStock } from "./logx-stock";
import { MapView, type View } from "./map-view";
import { IconFor, navigate, sendTo, useArtifactTitle, useCommands } from "./ui";
import { readOnly } from "./public-mode";
import "./logx.css";

const stages = logxStages;
type Stage = LogxStage;
type Shipment = { orderId: string; storeId: string; stage: Stage; eta: string; deliveredAt?: string };
type Override = { stage: Stage; deliveredAt?: string };

const stageColors: Record<Stage, string> = { Ordered: "#8F99A8", Packed: "#FBB360", "In transit": "#4C90F0", Delivered: "#72CA9B" };

const seed = (text: string) => {
	let h = 2166136261;
	for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
	return (h >>> 0) / 4294967296;
};

const tiles = ["https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}"];
const focusSelectedMenuItem = (node: HTMLElement, trigger: HTMLButtonElement | null) => {
	const active = document.activeElement;
	if (node.closest("[inert]") || (active !== trigger && active !== document.body && !node.closest(".bp6-portal")?.contains(active))) return;
	const item = node.querySelector<HTMLElement>("[role=menuitemradio][aria-checked=true]:not([aria-disabled=true])") ?? node.querySelector<HTMLElement>("[role=menuitemradio]:not([aria-disabled=true])");
	item?.focus();
};
const focusableClickTarget = (target: EventTarget | null | undefined) => (target instanceof Element ? target.closest<HTMLElement>("button, input, textarea, select, a[href], [tabindex]") ?? undefined : undefined);
const filterPresses = new WeakMap<HTMLUListElement, { item: HTMLElement; key: string }>();
const activateFilterOption = (event: KeyboardEvent<HTMLUListElement>) => {
	if (event.nativeEvent.isComposing || event.keyCode === 229) {
		filterPresses.delete(event.currentTarget);
		event.stopPropagation();
		return;
	}
	if (!["Enter", " "].includes(event.key) || !(event.target instanceof HTMLElement)) return;
	const item = event.target.closest<HTMLElement>("[role=menuitemradio]:not([aria-disabled=true])");
	if (!item) return;
	event.preventDefault();
	event.stopPropagation();
	if (event.type === "keydown") {
		if (!event.repeat) filterPresses.set(event.currentTarget, { item, key: event.key });
		return;
	}
	const press = filterPresses.get(event.currentTarget);
	filterPresses.delete(event.currentTarget);
	if (press?.item === item && press.key === event.key) item.click();
};
const navigateFilterMenu = (event: KeyboardEvent<HTMLUListElement>) => {
	if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
	filterPresses.delete(event.currentTarget);
	const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("[role=menuitemradio]:not([aria-disabled=true])"));
	if (!items.length) return;
	event.preventDefault();
	const current = items.indexOf(document.activeElement as HTMLElement);
	const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (current + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
	items[next].focus();
	items[next].scrollIntoView({ block: "nearest" });
};
const preserveContextComposition = (event: KeyboardEvent<HTMLElement>) => {
	if (event.nativeEvent.isComposing || event.keyCode === 229) event.stopPropagation();
};
const navigateContextMenu = (event: KeyboardEvent<HTMLUListElement>) => {
	if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
	if (event.target instanceof Element && event.target.closest(".bp6-menu") !== event.currentTarget) return;
	const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(":scope > li > [role=menuitem]:not([aria-disabled=true])"));
	const current = Math.max(0, items.indexOf(document.activeElement as HTMLElement));
	const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (current + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
	event.preventDefault();
	items[next]?.focus();
};

const StockHeader = ({ sortKey, label, sort, onSort }: { sortKey: StockSortKey; label: string; sort?: StockSort; onSort: (next?: StockSort) => void }) => {
	const active = sort?.key === sortKey;
	return (
		<th aria-sort={active ? (sort.descending ? "descending" : "ascending") : "none"}>
			<button type="button" className="gx-lx-sort" onClick={() => onSort(nextStockSort(sort, sortKey))}>
				{label}
				{active && <IconFor name={sort.descending ? "caret-down" : "caret-up"} size={12} />}
			</button>
		</th>
	);
};

export const LogX = () => {
	const [stores, setStores] = useState<Obj[]>();
	const [loadError, setLoadError] = useState(false);
	const [loadAttempt, setLoadAttempt] = useState(0);
	const [products, setProducts] = useState<Obj[]>([]);
	const [orders, setOrders] = useState<Obj[]>([]);
	const [plan, setPlan] = useState<Saved>();
	const [boardError, setBoardError] = useState(false);
	const [draftStages, setDraftStages] = useState<Record<string, Override>>({});
	const writer = useRef<ReturnType<typeof stageWriter<Saved>>>(undefined);
	if (!writer.current) {
		writer.current = stageWriter<Saved>(
			(stages) => saved.create("shipments", { title: "LogX board", stages }),
			(id, stages) => saved.update("shipments", id, { stages }),
			(next) => {
				const requested = new URLSearchParams(location.search).get("plan");
				if (requested && requested !== next.id) return;
				setPlan((current) => ({ ...next, title: current?.title ?? next.title }));
				setMessage(`Saved ${new Date(next.updatedAt).toLocaleTimeString()}`);
			},
			() => setMessage("Could not save"),
			() => setMessage("Saving…"),
		);
	}
	const [dragging, setDragging] = useState<string>();
	const [dropTarget, setDropTarget] = useState<Stage>();
	const [message, setMessage] = useState("");
	const [tab, setTab] = useState("pipeline");
	const [storeFilter, setStoreFilter] = useState<string>();
	const [category, setCategory] = useState<string>();
	const [storeMenuOpen, setStoreMenuOpen] = useState(false);
	const [categoryMenuOpen, setCategoryMenuOpen] = useState(false);
	const [lowOnly, setLowOnly] = useState(false);
	const [query, setQuery] = useState("");
	const searchInput = useRef<HTMLInputElement>(null);
	const retryButton = useRef<HTMLButtonElement>(null);
	const focusAfterRetry = useRef(false);
	const storeButton = useRef<HTMLButtonElement>(null);
	const categoryButton = useRef<HTMLButtonElement>(null);
	const outsideFilterTarget = useRef<HTMLElement>();
	const [selected, setSelected] = useState<string>();
	const [contextMenu, setContextMenu] = useState<{ left: number; top: number; orderId: string }>();
	const stageMenu = useRef<HTMLLIElement>(null);
	const enterStageMenu = useRef(false);
	const focusFirstStage = () => {
		const parent = stageMenu.current?.querySelector<HTMLElement>('[role="menuitem"]');
		if (!parent || parent !== document.activeElement) return false;
		const first = stageMenu.current?.querySelector<HTMLElement>(':scope [role="menu"] [role="menuitem"]:not([aria-disabled=true])');
		if (!first || first.closest("[inert]")) return false;
		first.focus();
		return true;
	};
	const cardRefs = useRef(new Map<string, HTMLButtonElement>());
	const viewRefs = useRef(new Map<string, HTMLButtonElement>());
	const [view, setView] = useState<View>({ lon: 5, lat: 47, zoom: 3.6 });
	const resetViewButton = useRef<HTMLButtonElement>(null);
	const zoomInDisabled = view.zoom >= 18 - 1e-4;
	const zoomOutDisabled = view.zoom <= 1.5 + 1e-4;
	const zoomMap = (step: 1 | -1, button: HTMLButtonElement) => {
		const zoom = step > 0 ? Math.min(18, view.zoom + step) : Math.max(1.5, view.zoom + step);
		const atLimit = step > 0 ? zoom >= 18 - 1e-4 : zoom <= 1.5 + 1e-4;
		if (atLimit && document.activeElement === button) resetViewButton.current?.focus();
		setView({ ...view, zoom });
	};

	useEffect(() => {
		if (!storeMenuOpen && !categoryMenuOpen) return;
		const dismiss = (event: globalThis.KeyboardEvent) => {
			if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
			event.preventDefault();
			setStoreMenuOpen(false);
			setCategoryMenuOpen(false);
			const active = document.activeElement;
			if (!active || active === document.body || active.closest(".bp6-overlay")) (categoryMenuOpen ? categoryButton.current : storeButton.current)?.focus();
		};
		document.addEventListener("keydown", dismiss);
		return () => document.removeEventListener("keydown", dismiss);
	}, [storeMenuOpen, categoryMenuOpen]);

	useEffect(() => {
		let active = true;
		const controller = new AbortController();
		setLoadError(false);
		loadCatalog(
			() => listCatalogObjects("stores", fetch, controller.signal),
			() => listCatalogObjects("products", fetch, controller.signal),
			() => listCatalogObjects("orders", fetch, controller.signal),
			() => active,
			(s, p, o) => {
				setStores(s);
				setProducts(p);
				setOrders(o);
			},
			() => setLoadError(true),
		);
		return () => {
			active = false;
			controller.abort();
		};
	}, [loadAttempt]);

	useEffect(() => {
		if ((!stores && !loadError) || !focusAfterRetry.current) return;
		focusAfterRetry.current = false;
		if (document.activeElement === document.body) (loadError ? retryButton.current : searchInput.current ?? storeButton.current)?.focus();
	}, [loadError, stores]);

	useArtifactTitle(plan ? String(plan.title) : "LogX");
	useEffect(() => {
		const reset = () => {
			setBoardError(false);
			const requested = new URLSearchParams(location.search).get("plan");
			if (requested && requested === plan?.id) return;
			const focusedCard = [...cardRefs.current].find(([, card]) => card === document.activeElement)?.[0] ?? (document.activeElement?.closest('[role="menu"]') ? contextMenu?.orderId : undefined);
			setContextMenu(undefined);
			enterStageMenu.current = false;
			setDragging(undefined);
			setDropTarget(undefined);
			writer.current?.open();
			setPlan(undefined);
			setDraftStages({});
			setMessage("");
			if (focusedCard) requestAnimationFrame(() => {
				if (document.activeElement !== document.body) return;
				(cardRefs.current.get(focusedCard) ?? searchInput.current ?? storeButton.current)?.focus();
			});
		};
		addEventListener("popstate", reset);
		return () => removeEventListener("popstate", reset);
	}, [plan?.id, contextMenu?.orderId]);
	const overrides = draftStages;
	const canWrite = () => {
		if (!boardIsOpening(location.search, plan?.id)) return true;
		setMessage("Open the linked board before saving changes");
		return false;
	};
	useCommands({ save: () => {
		if (canWrite()) writer.current?.save();
	} });
	const artifact = useArtifactFile(
		"shipments",
		plan?.id,
		(item) => {
			if (new URLSearchParams(location.search).get("plan") !== item.id) return;
			const focusedCard = [...cardRefs.current].find(([, card]) => card === document.activeElement)?.[0] ?? (document.activeElement?.closest('[role="menu"]') ? contextMenu?.orderId : undefined);
			setContextMenu(undefined);
			enterStageMenu.current = false;
			setDragging(undefined);
			setDropTarget(undefined);
			writer.current?.open(item);
			setDraftStages((item?.stages ?? {}) as Record<string, Override>);
			setPlan(item);
			setBoardError(false);
			setMessage("");
			if (focusedCard) requestAnimationFrame(() => {
				if (document.activeElement !== document.body) return;
				(cardRefs.current.get(focusedCard) ?? searchInput.current ?? storeButton.current)?.focus();
			});
		},
		(title) => setPlan((p) => p && { ...p, title }),
		() => { setMessage(""); setBoardError(true); },
	);

	const storeName = (id: string) => String(stores?.find((s) => s.__primaryKey === id || String(s.__primaryKey) === id)?.city ?? id);
	const productOf = (id: unknown) => products.find((p) => String(p.__primaryKey) === String(id));

	const shipments = useMemo(
		() =>
			orders
				.filter((o) => o.status !== "cancelled")
				.map((o): Shipment => {
					const orderId = String(o.__primaryKey);
					const record = overrides[orderId];
					const storeId = String(stores?.[Math.floor(seed(`store${orderId}`) * (stores?.length ?? 1))]?.__primaryKey ?? "");
					const eta = orderDate(o.ordered_at, 5);
					const stage = shipmentStage(record?.stage, o.status);
					const deliveredAt = record?.deliveredAt ?? (stage === "Delivered" ? orderDate(o.ordered_at, 2 + Math.floor(seed(orderId) * 5)) || undefined : undefined);
					return { orderId, storeId, stage, eta, deliveredAt };
				}),
		[orders, overrides, stores],
	);

	const stock = useMemo(
		() => {
			const pending = pendingStockCounts(shipments, orders);
			return (stores ?? []).flatMap((s) =>
				products.map((p) => {
					const level = Math.floor(seed(`${s.__primaryKey}:${p.__primaryKey}`) * 60);
					const reorder = 8 + Math.floor(seed(`r${p.__primaryKey}`) * 8);
					return { store: s, product: p, level: Math.max(0, level - pending(s.__primaryKey, p.__primaryKey)), reorder };
				}),
			);
		},
		[stores, products, shipments, orders],
	);

	const selectFilter = (change: () => void, close: () => void, trigger: HTMLButtonElement | null, portal: string) => {
		change();
		close();
		document.querySelector(portal)?.setAttribute("inert", "");
		trigger?.focus();
	};
	const matchStore = (id: string) => !storeFilter || id === storeFilter;
	const needle = query.trim().toLowerCase();
	const [stockSort, setStockSort] = useState<StockSort>();
	const visibleStock = stock.filter(
		(row) =>
			matchStore(String(row.store.__primaryKey)) &&
			(!category || row.product.category === category) &&
			(!lowOnly || row.level < row.reorder) &&
			(!needle || `${row.store.city} ${row.product.name} ${row.product.sku}`.toLowerCase().includes(needle)),
	);
	const lowShipmentIds = lowOnly ? lowStockShipmentIds(shipments, orders, stock) : undefined;
	const visibleShipments = shipments.filter((sh) => {
		const order = orders.find((o) => String(o.__primaryKey) === sh.orderId);
		const product = productOf(order?.product_id);
		return matchStore(sh.storeId) && (!lowShipmentIds || lowShipmentIds.has(sh.orderId)) && (!category || product?.category === category) && (!needle || `${sh.orderId} ${storeName(sh.storeId)} ${product?.name}`.toLowerCase().includes(needle));
	});

	const delivered = visibleShipments.filter((s) => s.stage === "Delivered" && Number.isFinite(Date.parse(s.deliveredAt ?? "")) && Number.isFinite(Date.parse(s.eta)));
	const onTime = delivered.length ? Math.round((delivered.filter((s) => !isLate(s.eta, s.stage, s.deliveredAt)).length / delivered.length) * 100) : 0;
	const open = visibleShipments.filter((s) => s.stage !== "Delivered").length;
	const lowCount = visibleStock.filter((row) => row.level < row.reorder).length;
	const categories = [...new Set(products.map((p) => p.category).filter((value): value is string => typeof value === "string" && value.trim().length > 0))];
	const filtering = Boolean(storeFilter || category || lowOnly || needle);

	const move = (sh: Shipment, stage: Stage) => {
		if (readOnly) return;
		if (sh.stage === stage || !canWrite()) return;
		writer.current?.change(sh.orderId, stage === "Delivered" ? { stage, deliveredAt: new Date().toISOString() } : { stage });
		setDraftStages(writer.current?.stages() as Record<string, Override>);
	};

	const focusStore = (s: Obj) => {
		const point = storePoint(s);
		setStoreFilter(String(s.__primaryKey));
		if (point) setView({ lon: point[0], lat: point[1], zoom: 6 });
		setTab("map");
	};

	if (loadError) return <NonIdealState className="gx-lx-error" icon="error" title="Could not load shipments" description="Check your connection and try again." action={<Button ref={retryButton} text="Try again" onClick={(event) => {
		focusAfterRetry.current = document.activeElement === event.currentTarget;
		setLoadAttempt((attempt) => attempt + 1);
	}} />} />;
	if (!stores) return <output className="gx-lx-loading" aria-label="Loading shipments"><Spinner size={24} /></output>;

	const visibleStoreIds = new Set([...visibleStock.map((row) => String(row.store.__primaryKey)), ...visibleShipments.map((sh) => sh.storeId)]);
	const mapStores = filtering ? stores.filter((s) => visibleStoreIds.has(String(s.__primaryKey))) : stores;
	const selectedShipment = visibleSelection(visibleShipments, selected);
	const selectedOrder = orders.find((o) => String(o.__primaryKey) === selected);
	const menuShipment = contextMenu && visibleShipments.find((sh) => sh.orderId === contextMenu.orderId);
	const menuOrder = contextMenu && orders.find((o) => String(o.__primaryKey) === contextMenu.orderId);
	const closeDetails = () => {
		if (!selectedShipment) return;
		const card = cardRefs.current.get(selectedShipment.orderId);
		setSelected(undefined);
		(card ?? viewRefs.current.get(tab))?.focus();
	};

	return (
		<div className="gx-lx gx-wb">
			<div className="gx-wb-toolbar">
				{!readOnly && <InputGroup inputRef={searchInput} className="gx-wb-search" leftIcon="search" placeholder="Search shipments..." aria-label="Search shipments" value={query} onValueChange={setQuery} />}
				<span className="gx-wb-label">Store</span>
				<Popover
					isOpen={storeMenuOpen}
					onInteraction={(open) => setStoreMenuOpen(open)}
					canEscapeKeyClose={false}
					portalClassName="gx-lx-store-filter-portal"
					onOpening={() => document.querySelector(".gx-lx-store-filter-portal")?.removeAttribute("inert")}
					onClosing={() => document.querySelector(".gx-lx-store-filter-portal")?.setAttribute("inert", "")}
					autoFocus={false}
					onOpened={(node) => focusSelectedMenuItem(node, storeButton.current)}
					enforceFocus={false}
					shouldReturnFocusOnClose={false}
					onClose={(event) => {
						outsideFilterTarget.current = (event?.nativeEvent ?? event) instanceof MouseEvent ? focusableClickTarget(event?.target) : undefined;
					}}
					onClosed={(node) => {
						const target = outsideFilterTarget.current;
						outsideFilterTarget.current = undefined;
						if (target?.isConnected && !target.closest(".bp6-popover") && !storeButton.current?.contains(target)) return target.focus();
						if (!document.activeElement || document.activeElement === document.body || node.contains(document.activeElement)) storeButton.current?.focus();
					}}
					minimal
					placement="bottom-start"
					content={
						<Menu className="gx-lx-filter-menu" onBlurCapture={(event) => filterPresses.delete(event.currentTarget)} onKeyDownCapture={activateFilterOption} onKeyUpCapture={activateFilterOption} onKeyDown={(event) => {
							if ((event.key === "Escape" && !event.nativeEvent.isComposing && event.keyCode !== 229) || event.key === "Tab") {
								if (event.key === "Escape") event.preventDefault();
								event.stopPropagation();
								setStoreMenuOpen(false);
								storeButton.current?.focus();
								event.currentTarget.closest(".bp6-portal")?.setAttribute("inert", "");
								return;
							}
							navigateFilterMenu(event);
						}}>
							<MenuItem role="menuitemradio" aria-checked={!storeFilter} text="All stores" active={!storeFilter} onClick={() => selectFilter(() => setStoreFilter(undefined), () => setStoreMenuOpen(false), storeButton.current, ".gx-lx-store-filter-portal")} />
							<MenuDivider />
							{stores.length === 0 && <MenuItem disabled text="No stores available" />}
							{stores.map((s) => (
								<MenuItem role="menuitemradio" aria-checked={storeFilter === String(s.__primaryKey)} key={String(s.__primaryKey)} text={`${s.city} #${s.__primaryKey}`} active={storeFilter === String(s.__primaryKey)} onClick={() => selectFilter(() => setStoreFilter(String(s.__primaryKey)), () => setStoreMenuOpen(false), storeButton.current, ".gx-lx-store-filter-portal")} />
							))}
						</Menu>
					}
				>
					<Button ref={storeButton} variant="minimal" className="gx-wb-drop">
						{storeFilter ? storeName(storeFilter) : "All stores"}
						<IconFor name="caret-down" size={16} />
					</Button>
				</Popover>
				<span className="gx-wb-sep" />
				<span className="gx-wb-label">Category</span>
				<Popover
					isOpen={categoryMenuOpen}
					onInteraction={(open) => setCategoryMenuOpen(open)}
					canEscapeKeyClose={false}
					portalClassName="gx-lx-category-filter-portal"
					onOpening={() => document.querySelector(".gx-lx-category-filter-portal")?.removeAttribute("inert")}
					onClosing={() => document.querySelector(".gx-lx-category-filter-portal")?.setAttribute("inert", "")}
					autoFocus={false}
					onOpened={(node) => focusSelectedMenuItem(node, categoryButton.current)}
					enforceFocus={false}
					shouldReturnFocusOnClose={false}
					onClose={(event) => {
						outsideFilterTarget.current = (event?.nativeEvent ?? event) instanceof MouseEvent ? focusableClickTarget(event?.target) : undefined;
					}}
					onClosed={(node) => {
						const target = outsideFilterTarget.current;
						outsideFilterTarget.current = undefined;
						if (target?.isConnected && !target.closest(".bp6-popover") && !categoryButton.current?.contains(target)) return target.focus();
						if (!document.activeElement || document.activeElement === document.body || node.contains(document.activeElement)) categoryButton.current?.focus();
					}}
					minimal
					placement="bottom-start"
					content={
						<Menu className="gx-lx-filter-menu" onBlurCapture={(event) => filterPresses.delete(event.currentTarget)} onKeyDownCapture={activateFilterOption} onKeyUpCapture={activateFilterOption} onKeyDown={(event) => {
							if ((event.key === "Escape" && !event.nativeEvent.isComposing && event.keyCode !== 229) || event.key === "Tab") {
								if (event.key === "Escape") event.preventDefault();
								event.stopPropagation();
								setCategoryMenuOpen(false);
								categoryButton.current?.focus();
								event.currentTarget.closest(".bp6-portal")?.setAttribute("inert", "");
								return;
							}
							navigateFilterMenu(event);
						}}>
							<MenuItem role="menuitemradio" aria-checked={!category} text="All categories" active={!category} onClick={() => selectFilter(() => setCategory(undefined), () => setCategoryMenuOpen(false), categoryButton.current, ".gx-lx-category-filter-portal")} />
							<MenuDivider />
							{categories.length === 0 && <MenuItem disabled text="No categories available" />}
							{categories.map((c) => (
								<MenuItem role="menuitemradio" aria-checked={category === c} key={c} text={c} active={category === c} onClick={() => selectFilter(() => setCategory(c), () => setCategoryMenuOpen(false), categoryButton.current, ".gx-lx-category-filter-portal")} />
							))}
						</Menu>
					}
				>
					<Button ref={categoryButton} variant="minimal" className="gx-wb-drop">
						{category ?? "All categories"}
						<IconFor name="caret-down" size={16} />
					</Button>
				</Popover>
				{(storeFilter || category || lowOnly || query) && (
					<Button
						variant="minimal"
						className="gx-wb-tool"
						aria-label="Clear filters"
						title="Clear filters"
						onClick={() => {
							setStoreFilter(undefined);
							setCategory(undefined);
							setLowOnly(false);
							setQuery("");
							(searchInput.current ?? storeButton.current)?.focus();
						}}
					>
						<IconFor name="filter-remove" size={16} />
					</Button>
				)}
				<span className="gx-toolbar-spacer" />
				{boardError && <><output className="gx-lx-saved">Could not open board</output><Button variant="minimal" text="Retry opening board" onClick={(event) => { if (event.currentTarget === document.activeElement) (searchInput.current ?? storeButton.current)?.focus(); setBoardError(false); artifact.reload(); }} /></>}
				{message && <output className="gx-lx-saved">{message}</output>}
				<span className="gx-wb-label">View</span>
				<ButtonGroup className="gx-wb-view">
					{(["pipeline", "stock", "map"] as const).map((mode) => (
						<Button
							key={mode}
							ref={(element) => {
								if (element) viewRefs.current.set(mode, element);
								else viewRefs.current.delete(mode);
							}}
							icon={mode === "pipeline" ? "column-layout" : mode === "stock" ? "th" : "map"}
							intent={tab === mode ? "primary" : "none"}
							aria-label={mode === "pipeline" ? "Board view" : mode === "stock" ? "Stock levels" : "Map view"}
							title={mode === "pipeline" ? "Board view" : mode === "stock" ? "Stock levels" : "Map view"}
							aria-pressed={tab === mode}
							onClick={() => setTab(mode)}
						/>
					))}
				</ButtonGroup>
				<span className="gx-wb-sep" />
				<Button variant="minimal" className={`gx-wb-btn gx-bordered${lowOnly ? " gx-on" : ""}`} aria-pressed={lowOnly} onClick={() => setLowOnly(!lowOnly)}>
					<IconFor name="warning-sign" size={16} />
					Low stock
				</Button>
			</div>
			<div className="gx-lx-kpis">
				<span className="gx-lx-kpi">
					On-time delivery <strong>{onTime}%</strong>
				</span>
				<span className="gx-lx-kpi">
					Open orders <strong>{open}</strong>
				</span>
				<span className="gx-lx-kpi">
					In transit <strong>{visibleShipments.filter((s) => s.stage === "In transit").length}</strong>
				</span>
				<span className="gx-lx-kpi">
					Low stock lines <strong className={lowCount ? "gx-lx-warn" : ""}>{lowCount}</strong>
				</span>
				<span className="gx-lx-kpi">
					Stores <strong>{scopedStoreCount(filtering, stores.length, visibleStock.map((row) => String(row.store.__primaryKey)), visibleShipments.map((sh) => sh.storeId))}</strong>
				</span>
			</div>
			{contextMenu && menuShipment && menuOrder && (
				<ContextMenuPopover
					isOpen
					isDarkTheme
					shouldReturnFocusOnClose={false}
					autoFocus={false}
					onOpened={(node) => {
						const active = document.activeElement;
						const card = cardRefs.current.get(contextMenu.orderId);
						if (active && active !== document.body && active !== card && (!active.closest(".bp6-overlay") || active.closest('[role="menuitem"]'))) return;
						node.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled=true])')?.focus();
					}}
					targetOffset={contextMenu}
					onClose={() => {
						const active = document.activeElement;
						enterStageMenu.current = false;
						setContextMenu(undefined);
						if (!active || active === document.body || active.closest(".bp6-overlay")) cardRefs.current.get(menuShipment.orderId)?.focus();
					}}
					content={
						<Menu onKeyDownCapture={preserveContextComposition} onKeyUpCapture={preserveContextComposition} onBlurCapture={() => { enterStageMenu.current = false; }} onKeyDown={(event) => {
							if (event.key !== "ArrowRight" || event.target !== stageMenu.current?.querySelector('[role="menuitem"]')) return navigateContextMenu(event);
							event.preventDefault();
							enterStageMenu.current = !focusFirstStage();
						}}>
							<MenuItem ref={stageMenu} icon="column-layout" text="Move to" popoverProps={{ onOpening: () => {
								stageMenu.current?.querySelector<HTMLElement>("[inert]")?.removeAttribute("inert");
								if (enterStageMenu.current) focusFirstStage();
								enterStageMenu.current = false;
							} }} submenuProps={{ onKeyDown: navigateContextMenu, onKeyDownCapture: (event) => {
								if (event.key !== "Escape") return;
								stageMenu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
								event.currentTarget.inert = true;
							} }}>
								{stages.map((stage) => (
									<MenuItem key={stage} text={stage} disabled={stage === menuShipment.stage} onClick={() => {
										move(menuShipment, stage);
										requestAnimationFrame(() => {
											if (document.activeElement !== document.body) return;
											(cardRefs.current.get(menuShipment.orderId) ?? searchInput.current)?.focus();
										});
									}} />
								))}
							</MenuItem>
							<MenuItem icon="document" text="Open dossier" onClick={() => navigate(orderDossierHref(menuShipment.orderId))} />
							<MenuItem icon="graph" text="Add to graph" onClick={() => sendTo("graph", [menuOrder])} />
						</Menu>
					}
				/>
			)}
			<div
				className="gx-wb-body"
				onKeyDown={(event) => {
					if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229 || !selectedShipment) return;
					if (event.target instanceof Element && event.target.closest("input, [role=menu], [role=dialog]")) return;
					event.preventDefault();
					if (contextMenu) {
						setContextMenu(undefined);
						cardRefs.current.get(contextMenu.orderId)?.focus();
						return;
					}
					closeDetails();
				}}
			>
				<div className="gx-lx-main">
					{tab === "pipeline" && visibleShipments.length === 0 && (
						<NonIdealState
							icon="truck"
							title={shipments.length ? "No shipments match" : "No shipments"}
							description={shipments.length ? "Change or clear your filters to see shipments." : undefined}
						/>
					)}
					{tab === "pipeline" && visibleShipments.length > 0 && (
						<div className="gx-wb-columns">
							{stages.map((stage) => {
								const items = visibleShipments.filter((s) => s.stage === stage);
								const groups = [...new Set(items.map((sh) => storeName(sh.storeId)))].sort();
								return (
									<fieldset
										key={stage}
										aria-label={stage}
										className={`gx-wb-col${dropTarget === stage ? " gx-drop" : ""}`}
										onDragOver={(e) => {
											if (!dragging) return;
											e.preventDefault();
											setDropTarget(stage);
										}}
										onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDropTarget(undefined)}
										onDrop={(e) => {
											e.preventDefault();
											if (readOnly) return;
											const sh = shipments.find((x) => x.orderId === dragging);
											if (sh) move(sh, stage);
											setDragging(undefined);
											setDropTarget(undefined);
										}}
									>
										<header className="gx-wb-col-head">
											<span className="gx-wb-diamond" style={{ background: stageColors[stage], width: 10, height: 10 }} />
											<span className="gx-wb-col-title">{stage}</span>
											<Tag round minimal className="gx-wb-tag">{items.length}</Tag>
										</header>
										<div className="gx-wb-col-scroll">
											{groups.map((g) => {
												const group = items.filter((sh) => storeName(sh.storeId) === g);
												return (
													<div key={g} className="gx-wb-group">
														<div className="gx-wb-group-head gx-lx-group-head">
															<IconFor name="shop" size={14} />
															<span className="gx-wb-group-label">{g}</span>
															<Tag round minimal className="gx-wb-tag">{group.length}</Tag>
														</div>
														<div className="gx-wb-cards">
															{group.map((sh) => {
																const order = orders.find((o) => String(o.__primaryKey) === sh.orderId);
																const late = isLate(sh.eta, sh.stage, sh.deliveredAt);
																const unknown = !sh.eta || (sh.stage === "Delivered" && !Number.isFinite(Date.parse(sh.deliveredAt ?? "")));
																return (
																	<Button
																		key={sh.orderId}
																		variant="minimal"
																		className={`gx-wb-card gx-lx-card${selected === sh.orderId ? " gx-on" : ""}${dragging === sh.orderId ? " gx-dragging" : ""}`}
																		style={{ borderLeftColor: stageColors[sh.stage] }}
																		aria-pressed={selected === sh.orderId}
																		ref={(element) => {
																			if (element) cardRefs.current.set(sh.orderId, element);
																			else cardRefs.current.delete(sh.orderId);
																		}}
																		draggable={!readOnly}
																		onDragStart={(e) => {
																			e.dataTransfer.effectAllowed = "move";
																			e.dataTransfer.setData("text/plain", sh.orderId);
																			setDragging(sh.orderId);
																		}}
																		onDragEnd={() => {
																			setDragging(undefined);
																			setDropTarget(undefined);
																		}}
																		onClick={() => setSelected(sh.orderId)}
																		onKeyDownCapture={preserveContextComposition}
																		onKeyUpCapture={preserveContextComposition}
																		onDoubleClick={() => navigate(orderDossierHref(sh.orderId))}
																		onKeyDown={(event) => {
																			if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return;
																			const next = cardNeighbor(event.currentTarget, event.key);
																			if (!next) return;
																			event.preventDefault();
																			next.focus();
																			next.scrollIntoView({ block: "nearest", inline: "nearest" });
																		}}
																		onContextMenu={readOnly ? undefined : (e) => {
																			e.preventDefault();
																			setSelected(sh.orderId);
																			setContextMenu({ left: e.clientX, top: e.clientY, orderId: sh.orderId });
																		}}
																	>
																		<span className="gx-wb-cardicon" style={{ width: 30, height: 30, color: "#C87619" }}>
																			<IconFor name="box" size={14} />
																		</span>
																		<span className="gx-wb-card-body">
																			<span className="gx-wb-card-title">
																				<span className="gx-wb-id">#{sh.orderId}</span>
																				<span className="gx-wb-slash">/</span>
																				<span className="gx-wb-name">{String(productOf(order?.product_id)?.name ?? "Order")}</span>
																			</span>
																			<span className="gx-lx-card-sub">
																				Qty {String(order?.quantity ?? 1)}, due {shipmentDate(sh.eta, true)}
																			</span>
																		</span>
																		<span className={`gx-lx-flag${unknown ? " gx-lx-unknown" : late ? " gx-lx-late" : ""}`}>{unknown ? "Due unknown" : late ? "Late" : "On time"}</span>
																	</Button>
																);
															})}
														</div>
													</div>
												);
											})}
										</div>
									</fieldset>
								);
							})}
						</div>
					)}
					{tab === "stock" && (
						<div className="gx-lx-table">
							{visibleStock.length === 0 ? (
								<NonIdealState
									icon="box"
									title={stock.length ? "No stock lines match" : "No stock lines"}
									description={stock.length ? "Change or clear your filters to see stock lines." : undefined}
								/>
							) : (
								<HTMLTable compact striped interactive>
									<thead>
										<tr>
											<StockHeader sortKey="store" label="Store" sort={stockSort} onSort={setStockSort} />
											<StockHeader sortKey="product" label="Product" sort={stockSort} onSort={setStockSort} />
											<StockHeader sortKey="category" label="Category" sort={stockSort} onSort={setStockSort} />
											<StockHeader sortKey="level" label="On hand" sort={stockSort} onSort={setStockSort} />
											<StockHeader sortKey="reorder" label="Reorder at" sort={stockSort} onSort={setStockSort} />
											<StockHeader sortKey="status" label="Status" sort={stockSort} onSort={setStockSort} />
										</tr>
									</thead>
									<tbody>
										{sortStock(visibleStock, stockSort).map((row) => (
											<tr key={`${row.store.__primaryKey}:${row.product.__primaryKey}`} tabIndex={0} aria-label={`${String(row.product.name)} at ${String(row.store.city)}`} onClick={() => focusStore(row.store)} onKeyDown={(event) => {
											if (event.nativeEvent.isComposing || event.keyCode === 229) return;
											if (!activateRow(event.key, () => focusStore(row.store))) return;
											event.preventDefault();
											requestAnimationFrame(() => viewRefs.current.get("map")?.focus());
										}}>
												<td>{String(row.store.city)}</td>
												<td>{String(row.product.name)}</td>
												<td>{typeof row.product.category === "string" && row.product.category.trim() ? row.product.category : "Unknown"}</td>
												<td className="gx-lx-num">
													{row.level}
													<ProgressBar aria-hidden animate={false} value={Math.min(1, row.level / 60)} stripes={false} intent={row.level < row.reorder ? "danger" : "primary"} />
												</td>
												<td className="gx-lx-num">{row.reorder}</td>
												<td>{row.level < row.reorder ? <Tag intent="danger" minimal>Low stock</Tag> : <Tag minimal intent="success">OK</Tag>}</td>
											</tr>
										))}
									</tbody>
								</HTMLTable>
							)}
						</div>
					)}
					{tab === "map" && (
						<div className="gx-lx-map">
							<MapView
								view={view}
								onView={setView}
tiles={tiles}
								globe={false}
								attribution="Esri, HERE, Garmin, © OpenStreetMap contributors"
								onClick={(lonLat, p) => {
									const [cx, cy] = p.project(...lonLat);
									const hits = [
										...mapStores.flatMap((s) => {
											const point = storePoint(s);
											if (!point) return [];
											const [x, y] = p.project(...point);
											return [{ kind: "store" as const, id: String(s.__primaryKey), x, y, radius: 12 }];
										}),
										...visibleShipments.flatMap((sh) => {
											const store = stores.find((s) => String(s.__primaryKey) === sh.storeId);
											const point = store && storePoint(store);
											if (sh.stage !== "In transit" || !point) return [];
											const [x, y] = p.project(...point);
											const angle = seed(`a${sh.orderId}`) * Math.PI * 2;
											const dist = 40 + seed(`d${sh.orderId}`) * 60;
											return [{ kind: "transit" as const, id: sh.orderId, x: x + Math.cos(angle) * dist, y: y + Math.sin(angle) * dist, radius: 10 }];
										}),
									];
									const hit = closestMapHit(hits, cx, cy);
									if (!hit) return;
									if (hit.kind === "store") return setStoreFilter(storeFilter === hit.id ? undefined : hit.id);
									setSelected(hit.id);
								}}
								overlay={() => (
									<div className="gx-lx-map-controls">
										<Button icon="plus" aria-label="Zoom in" title="Zoom in" disabled={zoomInDisabled} onClick={(event) => zoomMap(1, event.currentTarget)} />
										<Button icon="minus" aria-label="Zoom out" title="Zoom out" disabled={zoomOutDisabled} onClick={(event) => zoomMap(-1, event.currentTarget)} />
										<Button ref={resetViewButton} icon="home" aria-label="Reset view" title="Reset view" onClick={() => setView({ lon: 5, lat: 47, zoom: 3.6 })} />
									</div>
								)}
							>
								{(p) => (
									<>
										{visibleShipments
											.filter((s) => s.stage === "In transit")
											.map((sh) => {
												const store = stores.find((s) => String(s.__primaryKey) === sh.storeId);
												const point = store && storePoint(store);
												if (!point) return null;
												const [x, y] = p.project(...point);
												const angle = seed(`a${sh.orderId}`) * Math.PI * 2;
												const dist = 40 + seed(`d${sh.orderId}`) * 60;
												const tx = x + Math.cos(angle) * dist;
												const ty = y + Math.sin(angle) * dist;
												return (
													<g key={sh.orderId} className={`gx-lx-transit${selected === sh.orderId ? " gx-lx-transit-on" : ""}`}>
														<line x1={x} y1={y} x2={tx} y2={ty} />
														<circle cx={tx} cy={ty} r={selected === sh.orderId ? 7 : 5} />
													</g>
												);
											})}
										{mapStores.map((s) => {
												const point = storePoint(s);
												if (!point) return null;
												const [x, y] = p.project(...point);
												const low = stock.filter((row) => row.store === s && row.level < row.reorder).length;
												return (
													<g key={String(s.__primaryKey)} className="gx-lx-store" transform={`translate(${x},${y})`}>
														<circle r={9} className={low > 3 ? "gx-lx-store-low" : ""} />
														<text y={-14} aria-label={String(s.city)}>
															<title>{String(s.city)}</title>
															{mapStoreLabel(s.city)}
														</text>
													</g>
												);
											})}
									</>
								)}
							</MapView>
							<div className="gx-lx-legend">
								<span><i className="gx-lx-dot-store" />Store</span>
								<span><i className="gx-lx-dot-low" />Store with low stock</span>
								<span><i className="gx-lx-dot-transit" />In transit</span>
							</div>
						</div>
					)}
				</div>
				<div className="gx-lx-side">
					<div className="gx-lx-side-head">Details</div>
					{selectedShipment && selectedOrder ? (
						<div className="gx-lx-detail">
							<div className="gx-lx-detail-title">
								<IconFor name="shopping-cart" color="#C87619" />
								Order #{selectedShipment.orderId}
								<span className="gx-lx-spacer" />
								<Button variant="minimal" icon="cross" aria-label="Close details" title="Close details" onClick={closeDetails} />
							</div>
							<dl>
								<dt>Product</dt>
								<dd>{String(productOf(selectedOrder.product_id)?.name ?? "")}</dd>
								<dt>Quantity</dt>
								<dd>{String(selectedOrder.quantity)}</dd>
								<dt>Store</dt>
								<dd>{storeName(selectedShipment.storeId)}</dd>
								<dt>Ordered</dt>
								<dd>{shipmentDate(String(selectedOrder.ordered_at))}</dd>
								<dt>Due</dt>
								<dd>{shipmentDate(selectedShipment.eta)}</dd>
								<dt>Stage</dt>
								<dd>{selectedShipment.stage}</dd>
							</dl>
							<div className="gx-lx-steps" onKeyDownCapture={preserveContextComposition} onKeyUpCapture={preserveContextComposition}>
								{stages.map((stage, i) => (
									<Button key={stage} size="small" disabled={readOnly} text={stage} aria-current={stage === selectedShipment.stage ? "step" : undefined} intent={stage === selectedShipment.stage ? "primary" : "none"} active={stages.indexOf(selectedShipment.stage) > i} onClick={(event) => {
									const control = event.currentTarget;
									const wasFocused = document.activeElement === control;
									move(selectedShipment, stage);
									if (wasFocused && lowOnly) requestAnimationFrame(() => {
										if (!control.isConnected && document.activeElement === document.body) searchInput.current?.focus();
									});
								}} />
								))}
							</div>
							{!readOnly && <div className="gx-lx-actions">
								<Button icon="document" text="Open dossier" onClick={() => navigate(orderDossierHref(selectedShipment.orderId))} />
								<Button icon="graph" text="Add to graph" onClick={() => sendTo("graph", [selectedOrder])} />
							</div>}
						</div>
					) : (
						<NonIdealState icon="truck" description="Select an order to see its shipment." />
					)}
					<div className="gx-lx-side-head">Stores</div>
					<div className="gx-lx-stores">
						{stores.map((s) => {
							const low = stock.filter((row) => row.store === s && row.level < row.reorder).length;
							return (
								<Button variant="minimal" key={String(s.__primaryKey)} className={`gx-plain gx-lx-store-row${storeFilter === String(s.__primaryKey) ? " gx-lx-store-row-active" : ""}`} aria-pressed={storeFilter === String(s.__primaryKey)} onClick={() => (storeFilter === String(s.__primaryKey) ? setStoreFilter(undefined) : focusStore(s))}>
									<IconFor name="shop" color="#72CA9B" />
									<span className="gx-lx-store-name">{String(s.city)}</span>
									<small className="gx-lx-store-id">#{String(s.__primaryKey)}</small>
									<span className="gx-lx-spacer" />
									{low > 0 && <Tag minimal intent="danger">{low} low</Tag>}
								</Button>
							);
						})}
					</div>
				</div>
			</div>
		</div>
	);
};
