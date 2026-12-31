import { Button, ButtonGroup, Card, Divider, InputGroup, Menu, MenuDivider, MenuItem, NonIdealState, Popover, Spinner, Tab, Tabs, Tag } from "@blueprintjs/core";
import { ExplorerTooltip } from "./explorer-tooltip";
import { TypePreview } from "./explorer-preview";
import { type Suggestion, suggestionsFor } from "./explorer-typeahead";
import { type ExplorerSyntaxQuery, findSyntaxHighlight, matchesExplorerSyntax, parseExplorerSyntax } from "./explorer-search-syntax";
import { replaceExplorerRoute } from "./explorer-route";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type Obj, type ObjectType, prefs, propertiesOf, type Saved, saved, titleOf } from "./api";
import { HitSearchAround } from "./explorer-hit-links";
import { searchExplorerHome } from "./explorer-home-search";
import { badgeInk } from "./badge-ink";
import { formatValue, IconFor, navigate, visualOf } from "./ui";

type TabId = "overview" | "objects" | "types";
type Hit = { obj: Obj; type: ObjectType };
type SearchResult = { query: string; scope: string; attempt: number; hits: Hit[] | null };

const groupsOf = (types: ObjectType[]) => {
	const geo = types.filter((t) => "lat" in t.properties && "lon" in t.properties);
	const inv = types.filter((t) => t.apiName.startsWith("inv_"));
	const rest = types.filter((t) => !geo.includes(t) && !inv.includes(t));
	return [
		{ id: "investigations", name: "Investigations", types: inv },
		{ id: "geospatial", name: "Geospatial", types: geo },
		{ id: "other", name: "Other", types: rest },
	].filter((g) => g.types.length);
};

const compact = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(2)}k` : String(n));

const Mark = ({ text, needle, parsed }: { text: string; needle?: string; parsed?: ExplorerSyntaxQuery }) => {
	const span = parsed ? findSyntaxHighlight(text, parsed) : needle ? (() => {
		const at = text.toLowerCase().indexOf(needle);
		return at < 0 ? undefined : [at, at + needle.length] as [number, number];
	})() : undefined;
	if (!span) return <>{text}</>;
	return (
		<>
			{text.slice(0, span[0])}
			<mark className="gx-oe-mark">{text.slice(span[0], span[1])}</mark>
			{text.slice(span[1])}
		</>
	);
};

const TypeIcon = ({ type, size = 30 }: { type?: ObjectType; size?: number }) => {
	const v = visualOf(type?.apiName, type);
	return (
		<span className="gx-oe-icon" style={{ background: v.color, color: badgeInk(v.color), width: size, height: size }}>
			<IconFor name={v.icon} size={size > 24 ? 16 : 12} />
		</span>
	);
};

export const ExplorerHome = ({ ready = true, types, counts, initialQuery }: { ready?: boolean; types: ObjectType[]; counts: Record<string, number>; initialQuery: string }) => {
	const [query, setQuery] = useState(initialQuery);
	const [submitted, setSubmitted] = useState(initialQuery);
	useEffect(() => {
		const sync = () => {
			const next = new URLSearchParams(location.search).get("q") ?? "";
			setQuery(next);
			setSubmitted(next);
			setSearchResult((previous) => previous?.query === next.trim() ? previous : undefined);
			setGroup("all");
			setTab("overview");
		};
		addEventListener("popstate", sync);
		return () => removeEventListener("popstate", sync);
	}, []);
	const [tab, setTab] = useState<TabId>("overview");
	const [group, setGroup] = useState("all");
	const [scope, setScope] = useState("all");
	const [searchResult, setSearchResult] = useState<SearchResult>();
	const [searchAttempt, setSearchAttempt] = useState(0);
	const [explorations, setExplorations] = useState<Saved[] | null>();
	useEffect(() => {
		let live = true;
		saved
			.list("explorations")
			.then((items) => {
				if (live) setExplorations(items);
			})
			.catch(() => {
				if (live) setExplorations(null);
			});
		return () => {
			live = false;
		};
	}, []);
	const [favorites, setFavorites] = useState<string[]>();
	const [favoriteBusy, setFavoriteBusy] = useState(false);
	const [favoriteError, setFavoriteError] = useState(false);
	const [failedFavoriteAttempt, setFailedFavoriteAttempt] = useState<number>();
	const [favoriteRetry, setFavoriteRetry] = useState(0);
	const favoriteLoadError = failedFavoriteAttempt === favoriteRetry;
	const favoriteLock = useRef(false);
	const searchInput = useRef<HTMLInputElement>(null);
	useEffect(() => {
		let current = true;
		fetch("/gotham/api/users/me/prefs", { credentials: "same-origin", cache: "no-store" })
			.then((response) => {
				if (!response.ok) throw new Error(String(response.status));
				return response.json() as Promise<{ favorites?: string[] }>;
			})
			.then((value) => {
				if (current) setFavorites(value.favorites ?? []);
			})
			.catch(() => {
				if (current) setFailedFavoriteAttempt(favoriteRetry);
			});
		return () => {
			current = false;
		};
	}, [favoriteRetry]);
	const listed = useMemo(() => types.filter((t) => counts[t.apiName]), [types, counts]);
	const groups = useMemo(() => groupsOf(listed), [listed]);
	const scoped = groups.find((g) => g.id === scope);
	const activeScope = scoped?.id ?? "all";
	const shown = scoped ? scoped.types : listed;
	const searchTypes = scoped ? scoped.types : types;
	const trimmedQuery = submitted.trim();
	const needle = trimmedQuery.toLowerCase();
	const parsedQuery = useMemo(() => parseExplorerSyntax(trimmedQuery), [trimmedQuery]);
	const savedHits = useMemo(() => (explorations ?? []).filter((item) => !parsedQuery.empty && matchesExplorerSyntax([String(item.title ?? "")], parsedQuery)).slice(0, 10), [explorations, parsedQuery]);
	const result = searchResult?.query === trimmedQuery && searchResult.scope === activeScope && searchResult.attempt === searchAttempt ? searchResult : undefined;
	const loadingHits = trimmedQuery.length >= 2 && !result;
	const failedSearch = result?.hits === null;
	const hits = result?.hits ?? [];

	useEffect(() => {
		if (!ready || trimmedQuery.length < 2) return;
		let current = true;
		const controller = new AbortController();
		searchExplorerHome(trimmedQuery, controller.signal, searchTypes)
			.catch(() => null)
			.then((found) => {
				if (!current) return;
				setSearchResult({ query: trimmedQuery, scope: activeScope, attempt: searchAttempt, hits: found });
			});
		return () => {
			current = false;
			controller.abort();
		};
	}, [activeScope, trimmedQuery, ready, searchAttempt, searchTypes]);

	const typeHits = trimmedQuery
		? shown.filter((t) => matchesExplorerSyntax([t.displayName, t.pluralDisplayName ?? "", t.description ?? "", ...Object.entries(t.properties).flatMap(([key, def]) => [key, def.displayName ?? ""])], parsedQuery))
		: shown;
	const scopedHits = loadingHits ? [] : scoped ? hits.filter((h) => scoped.types.some((t) => t.apiName === h.type.apiName)) : hits;
	const hitCounts = useMemo(() => {
		const map = new Map<string, number>();
		for (const hit of scopedHits) map.set(hit.type.apiName, (map.get(hit.type.apiName) ?? 0) + 1);
		return map;
	}, [scopedHits]);
	const compareHitTypeNames = (a: string, b: string) => Number(Boolean(favorites?.includes(b))) - Number(Boolean(favorites?.includes(a))) || (hitCounts.get(a) ?? 0) - (hitCounts.get(b) ?? 0);
	const hitTypes = [...new Set(scopedHits.map((h) => h.type.apiName))].sort(compareHitTypeNames).map((name) => shown.find((t) => t.apiName === name)).filter((t): t is ObjectType => !!t);
	const searching = needle.length >= 2;
	const explore = (t: ObjectType) => navigate(`/workspace/objectExplorer?type=${t.apiName}`);
	const open = (o: Obj) => navigate(`/workspace/dossier?object=${o.__apiName}/${encodeURIComponent(String(o.__primaryKey))}`);

	const [previewing, setPreviewing] = useState<string>();
	const previewTrigger = useRef<HTMLButtonElement | null>(null);
	const previewEscape = useRef(false);
	const scopeTrigger = useRef<HTMLButtonElement>(null);
	const scopeFocusTarget = useRef<HTMLElement>();
	const scopeFocusAtClose = useRef<Element | null>();
	const scopeClosing = useRef(false);
	const chooseScope = (id: string) => {
		if (scopeClosing.current) return;
		setScope(id);
		if (id !== activeScope) setSearchResult(undefined);
		setGroup("all");
		setTab("overview");
		setCursor(0);
	};
	const [focused, setFocused] = useState(false);
	const [dismissed, setDismissed] = useState(false);
	const [cursor, setCursor] = useState(0);
	const suggestions = useMemo(() => suggestionsFor(query, shown), [query, shown]);
	const showSuggestions = focused && !dismissed && suggestions.length > 0 && query.trim() !== submitted.trim();
	const suggestionList = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		if (!showSuggestions) return;
		const fit = () => {
			const list = suggestionList.current;
			const field = searchInput.current?.getBoundingClientRect();
			if (!list || !field) return;
			const below = Math.max(0, window.innerHeight - field.bottom - 12);
			const above = Math.max(0, field.top - 12);
			const placeAbove = below < 42 && above > below;
			list.style.top = placeAbove ? "auto" : "calc(100% + 4px)";
			list.style.bottom = placeAbove ? "calc(100% + 4px)" : "auto";
			list.style.maxHeight = `${Math.min(300, placeAbove ? above : below)}px`;
		};
		const fitActive = () => {
			fit();
			suggestionList.current?.children[cursor]?.scrollIntoView({ block: "nearest" });
		};
		fitActive();
		const scroller = suggestionList.current?.closest(".gx-oe");
		addEventListener("resize", fitActive);
		scroller?.addEventListener("scroll", fit, { passive: true });
		return () => {
			removeEventListener("resize", fitActive);
			scroller?.removeEventListener("scroll", fit);
		};
	}, [showSuggestions, cursor]);
	const submit = (value: string) => {
		if (value.trim() !== trimmedQuery) setSearchResult(undefined);
		setQuery(value);
		setSubmitted(value);
		setGroup("all");
		setTab("overview");
		replaceExplorerRoute(value ? `/workspace/objectExplorer?q=${encodeURIComponent(value)}` : "/workspace/objectExplorer");
	};
	const retrySearch = () => {
		searchInput.current?.focus();
		setSearchAttempt((attempt) => attempt + 1);
	};
	const pick = (item: Suggestion) => {
		if (item.kind === "search") return submit(item.label);
		if (item.kind === "type") return explore(item.type);
		submit(item.label);
	};

	const card = (t: ObjectType, section = "all") => {
		const fav = favorites?.includes(t.apiName) ?? false;
		const key = `${section}:${t.apiName}`;
		const count = counts[t.apiName] ?? 0;
		return (
			<Card key={key} interactive compact className="gx-oe-card">
				<button type="button" className="gx-oe-card-main" onClick={() => explore(t)}>
					<TypeIcon type={t} />
					<span className="gx-oe-card-text">
						<span className="gx-oe-card-title">
							<span className="gx-oe-ellipsis" title={t.pluralDisplayName ?? t.displayName}>
								<Mark text={t.pluralDisplayName ?? t.displayName} needle={needle} parsed={searching ? parsedQuery : undefined} />
							</span>
							<Tag round minimal className="gx-oe-count" title={count >= 1000 ? `${count.toLocaleString()} objects` : undefined}>
								{compact(count)}
							</Tag>
						</span>
						{t.description && <span className="gx-oe-card-desc" title={t.description}>{t.description}</span>}
					</span>
				</button>
				<span className="gx-oe-card-actions">
					<Popover
						placement="right"
						modifiers={{ flip: { options: { fallbackPlacements: ["left", "bottom", "top"] } }, preventOverflow: { options: { altAxis: true, tether: false, padding: 8 } } }}
						isOpen={previewing === key}
						portalClassName="gx-oe-preview-portal"
						onOpening={(node) => {
							previewEscape.current = false;
							const portal = node.closest<HTMLElement>(".gx-oe-preview-portal");
							if (portal) portal.inert = false;
						}}
						onClosing={(node) => {
							if (!previewEscape.current) return;
							const portal = node.closest<HTMLElement>(".gx-oe-preview-portal");
							if (portal) portal.inert = true;
						}}
						onClosed={() => {
							previewEscape.current = false;
						}}
						autoFocus
						onInteraction={(next) => {
							if (!next) setPreviewing(undefined);
						}}
						content={<div onKeyDownCapture={(event) => {
							if (event.key !== "Escape") return;
							if (event.nativeEvent.isComposing || event.keyCode === 229) {
								event.stopPropagation();
								return;
							}
							previewEscape.current = true;
							previewTrigger.current?.focus();
							setPreviewing(undefined);
						}}><TypePreview open={previewing === key} type={t} count={counts[t.apiName] ?? 0} types={types} onExplore={() => explore(t)} /></div>}
					>
						<ExplorerTooltip compact placement="top" content="Preview object type">
							<Button
								variant="minimal"
								className="gx-oe-preview"
								icon="eye-open"
								aria-label="Preview object type"
								onClick={(e) => {
									e.stopPropagation();
									if (previewEscape.current && previewing === undefined) return;
									previewTrigger.current = e.currentTarget;
									setPreviewing((current) => (current === key ? undefined : key));
								}}
							/>
						</ExplorerTooltip>
					</Popover>
					<ExplorerTooltip compact placement="top" content={fav ? "Remove from favorites" : "Add to favorites"}>
						<Button
							variant="minimal"
							className={`gx-oe-star${fav ? " gx-on" : ""}`}
							icon={fav ? "star" : "star-empty"}
							aria-label={fav ? "Remove from favorites" : "Add to favorites"}
							aria-pressed={fav}
							aria-disabled={!favorites || favoriteBusy}
							onClick={async (e) => {
								e.stopPropagation();
								if (!favorites || favoriteLock.current) return;
								favoriteLock.current = true;
								const next = fav ? favorites.filter((f) => f !== t.apiName) : [...favorites, t.apiName];
								if (fav && section === "Favorites" && document.activeElement === e.currentTarget) searchInput.current?.focus();
								setFavorites(next);
								setFavoriteBusy(true);
								setFavoriteError(false);
								try {
									await prefs.update({ favorites: next });
								} catch {
									setFavorites(favorites);
									setFavoriteError(true);
								} finally {
									favoriteLock.current = false;
									setFavoriteBusy(false);
								}
							}}
						/>
					</ExplorerTooltip>
				</span>
			</Card>
		);
	};

	const groupBlock = (name: string, list: ObjectType[]) =>
		list.length > 0 && (
			<section key={name} className="gx-oe-group">
				<header className="gx-oe-group-head">
					<span className="gx-oe-heading">{name}</span>
					<Tag round minimal className="gx-oe-count">
						{list.length}
					</Tag>
					<span className="gx-toolbar-spacer" />
					<ButtonGroup variant="minimal">
						<Button className="gx-oe-seg" active icon="properties" text="List" aria-pressed />
						<Button className="gx-oe-seg" icon="graph" text="Graph" onClick={() => navigate("/workspace/graph")} />
					</ButtonGroup>
				</header>
				<div className="gx-oe-grid">{list.map((t) => card(t, name))}</div>
			</section>
		);

	const divider = (label: string) => (
		<div className="gx-oe-divider">
			<Divider />
			<Tag round minimal>
				{label}
			</Tag>
			<Divider />
		</div>
	);

	const favTypes = shown.filter((t) => favorites?.includes(t.apiName));
	const navItems = searching
		? [
				{ id: "all", name: "All results", count: scopedHits.length + typeHits.length },
				...hitTypes.map((t) => ({ id: t.apiName, name: t.pluralDisplayName ?? t.displayName, count: scopedHits.filter((h) => h.type.apiName === t.apiName).length })),
			]
		: [{ id: "all", name: "All", count: 0 }, { id: "favorites", name: "Favorites", count: favTypes.length }, ...groups.map((g) => ({ id: g.id, name: g.name, count: g.types.length }))];

	const visibleGroups = group === "all" ? groups : groups.filter((g) => g.id === group);
	const visibleHits = loadingHits ? [] : group === "all" ? scopedHits : scopedHits.filter((h) => h.type.apiName === group);

	return (
		<div className="gx-oe">
			<header className="gx-oe-top">
				<div className="gx-oe-top-inner">
					{!searching && (
						<>
							<h1 className="gx-oe-title">Explore your data</h1>
							<p className="gx-oe-sub">Select an object type from the list below to explore it, or search across every object.</p>
						</>
					)}
					<form
						className="gx-oe-search"
						onSubmit={(e) => {
							e.preventDefault();
							const chosen = showSuggestions ? suggestions[cursor] : undefined;
							if (chosen) return pick(chosen);
							submit(query);
						}}
					>
						<InputGroup
							inputRef={searchInput}
							large
							fill
							className="gx-oe-input"
							value={query}
							onValueChange={(value) => {
								setQuery(value);
								setCursor(0);
								setDismissed(false);
							}}
							onFocus={() => setFocused(true)}
							onBlur={() => setFocused(false)}
							onKeyDown={(e) => {
								if (e.nativeEvent.isComposing || e.keyCode === 229) {
									if (e.key === "Enter") e.preventDefault();
									return;
								}
								if (!showSuggestions) return;
								if (e.key === "ArrowDown") {
									e.preventDefault();
									setCursor((c) => Math.min(suggestions.length - 1, c + 1));
								}
								if (e.key === "ArrowUp") {
									e.preventDefault();
									setCursor((c) => Math.max(0, c - 1));
								}
								if (e.key === "Escape") setDismissed(true);
							}}
							placeholder="Search object types and properties..."
							title="Search object types and properties..."
							aria-label="Search objects"
							aria-expanded={showSuggestions}
							aria-controls="gx-oe-suggest"
							aria-activedescendant={showSuggestions ? `gx-oe-suggest-${cursor}` : undefined}
							autoComplete="off"
							leftElement={
								<span className="gx-oe-left">
									<Popover
										minimal
										placement="bottom-start"
										modifiers={{ preventOverflow: { options: { altAxis: true, tether: false, padding: 6 } } }}
										onOpening={() => { scopeClosing.current = false; }}
										onClose={(event) => {
											if (scopeClosing.current) return;
											scopeClosing.current = true;
											const source = event.nativeEvent ?? event;
											const selectedItem = source.target instanceof Element && source.target.closest(".gx-oe-scope-menu");
											const escapeClose = source instanceof KeyboardEvent && source.key === "Escape";
											if (escapeClose) scopeTrigger.current?.focus();
											scopeFocusTarget.current = selectedItem || escapeClose ? scopeTrigger.current ?? undefined : source.target instanceof HTMLElement ? source.target : undefined;
											scopeFocusAtClose.current = document.activeElement;
										}}
										onClosing={(node) => {
											const portal = node.closest<HTMLElement>(".bp6-portal");
											if (portal) portal.inert = true;
										}}
										onClosed={(node) => {
											scopeClosing.current = false;
											const portal = node.closest<HTMLElement>(".bp6-portal");
											if (portal) portal.inert = false;
											if (document.activeElement === document.body || document.activeElement === scopeTrigger.current || document.activeElement === scopeFocusAtClose.current) scopeFocusTarget.current?.focus();
											scopeFocusTarget.current = undefined;
											scopeFocusAtClose.current = undefined;
										}}
										content={
											<Menu className="gx-oe-scope-menu" onKeyDownCapture={(event) => {
												if (event.key === "Escape" && (event.nativeEvent.isComposing || event.keyCode === 229)) {
													event.stopPropagation();
													return;
												}
												if (scopeClosing.current && event.key === "Tab") scopeTrigger.current?.focus();
											}}>
												<MenuItem text="All" active={scope === "all"} onClick={() => chooseScope("all")} />
												{groups.map((g) => (
													<MenuItem key={g.id} text={g.name} label={String(g.types.length)} active={scope === g.id} onClick={() => chooseScope(g.id)} />
												))}
											</Menu>
										}
									>
										<Button ref={scopeTrigger} variant="minimal" className="gx-oe-scope" endIcon="caret-down" text={scoped?.name ?? "All"} aria-label="Search scope" onKeyDownCapture={(event) => { if (scopeClosing.current && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); event.stopPropagation(); } }} onClickCapture={(event) => { if (scopeClosing.current && event.detail === 0) { event.preventDefault(); event.stopPropagation(); } }} />
									</Popover>
									<IconFor name="search" size={16} />
								</span>
							}
							rightElement={
								query ? (
									<Button
										variant="minimal"
										className="gx-oe-clear"
										text="Clear"
										onClick={() => {
											searchInput.current?.focus();
											setSearchResult(undefined);
											setQuery("");
											setSubmitted("");
											setGroup("all");
											setTab("overview");
											replaceExplorerRoute("/workspace/objectExplorer");
										}}
									/>
								) : undefined
							}
						/>
						{showSuggestions && (
							<div ref={suggestionList} id="gx-oe-suggest" className="gx-oe-suggest" style={{ overflowY: "auto" }} role="listbox" aria-label="Search suggestions" onMouseDown={(e) => e.preventDefault()}>
								{suggestions.map((item, i) => (
									<button key={item.key} id={`gx-oe-suggest-${i}`} type="button" role="option" aria-selected={i === cursor} className={`gx-oe-suggest-row${i === cursor ? " gx-on" : ""}`} onMouseEnter={() => setCursor(i)} onClick={() => pick(item)}>
											{item.kind === "search" && (
												<>
													<IconFor name="search" size={14} />
													<span title={`Search for ${item.label}`}>
														Search for <b>{item.label}</b>
													</span>
												</>
											)}
											{item.kind === "type" && (
												<>
													<TypeIcon type={item.type} size={20} />
													<span title={item.label}>{item.label}</span>
													<span className="gx-oe-suggest-kind">Object type</span>
												</>
											)}
											{item.kind === "property" && (
												<>
													<IconFor name="properties" size={14} />
													<span title={item.label}>{item.label}</span>
													<span className="gx-oe-suggest-kind" title={`Property of ${item.type.pluralDisplayName ?? item.type.displayName}`}>Property of {item.type.pluralDisplayName ?? item.type.displayName}</span>
												</>
											)}
									</button>
								))}
							</div>
						)}
					</form>
					<Tabs id="gx-oe-tabs" className="gx-oe-tabs" selectedTabId={tab} onChange={(id) => setTab(id as TabId)}>
						{(
							[
								["overview", searching ? "All" : "Overview", searching ? scopedHits.length + typeHits.length : undefined],
								["objects", "Objects", searching ? scopedHits.length : undefined],
								["types", "Object types", searching ? typeHits.length : undefined],
							] as const
						).map(([id, label, n]) => (
							<Tab key={id} id={id} className="gx-oe-tab" title={label} tagContent={n} tagProps={{ round: true, minimal: true, className: "gx-oe-count" }} />
						))}
					</Tabs>
				</div>
			</header>
			<div className="gx-oe-body">
				<aside className="gx-oe-nav" aria-label="Groups">
					<Menu className="gx-oe-menu">
						{navItems.map((item, i) => (
							<div key={item.id}>
								{i === 1 && <MenuDivider title={searching ? "Object type filters" : undefined} />}
								{!searching && i === 2 && <MenuDivider title="Object type groups" />}
								<MenuItem
									className="gx-oe-nav-row"
									active={group === item.id}
									aria-current={group === item.id ? "true" : undefined}
									text={item.name}
									label={i > 0 || searching ? String(item.count) : undefined}
									onClick={() => {
										setGroup(item.id);
										if (searching) setTab(item.id === "all" ? "overview" : "objects");
									}}
								/>
							</div>
						))}
					</Menu>
				</aside>
				<main className="gx-oe-main">
					{favoriteLoadError && <p className="gx-file-error" role="alert">Could not load favorites. <Button size="small" variant="minimal" text="Try again" onClick={() => { searchInput.current?.focus(); setFavoriteRetry((n) => n + 1); }} /></p>}
					{favoriteError && <p className="gx-file-error" role="alert">Could not save favorites. Try again.</p>}
					{!ready && (
						<div className="gx-oe-loading" aria-busy="true" aria-live="polite">
							<Spinner size={28} />
							<span className="gx-oe-loading-text">Loading object types</span>
						</div>
					)}
					{ready && !searching && !listed.length && (
						<NonIdealState className="gx-oe-empty" icon="cube" title="No object types yet" description="Load objects into the ontology to explore them here." />
					)}
					{ready && !searching && listed.length > 0 && (
						<>
							{tab !== "objects" && group === "favorites" && !favorites && !favoriteLoadError && <output>Loading favorites</output>}
							{tab !== "objects" && group === "favorites" && favorites && (favTypes.length ? groupBlock("Favorites", favTypes) : <NonIdealState className="gx-oe-empty" icon="star-empty" title="No favorite object types" description="Use the star on an object type to add it to favorites." />)}
							{tab !== "objects" && group === "all" && favTypes.length > 0 && groupBlock("Favorites", favTypes)}
							{tab !== "objects" && group !== "favorites" && (
								<>
									{divider("Object types")}
									{visibleGroups.map((g) => groupBlock(g.name, g.types))}
								</>
							)}
							{tab === "objects" && <NonIdealState className="gx-oe-empty" icon="search" title="Search to list matching objects" />}
						</>
					)}
					{ready && searching && tab !== "types" && (
						<section className="gx-oe-section">
							{divider("Objects")}
							{loadingHits && (
								<div className="gx-oe-loading" aria-busy="true" aria-live="polite">
									<Spinner size={24} />
									<span className="gx-oe-loading-text">Searching objects</span>
								</div>
							)}
							{failedSearch && (
								<NonIdealState className="gx-oe-empty" icon="error" title="Could not search objects" action={<Button text="Try again" onClick={retrySearch} />} />
							)}
							{!failedSearch && !loadingHits && !visibleHits.length && <NonIdealState className="gx-oe-empty" icon="search" title={`No objects match "${submitted}"`} />}
							{[...new Set(visibleHits.map((h) => h.type.apiName))].sort(compareHitTypeNames).map((name) => {
								const list = visibleHits.filter((h) => h.type.apiName === name);
								const t = list[0].type;
								return (
									<div key={name} className="gx-oe-hitgroup">
										<header className="gx-oe-group-head">
											<TypeIcon type={t} size={18} />
											<Button variant="minimal" className="gx-oe-heading" title={t.pluralDisplayName ?? t.displayName} aria-label={`Show all ${t.pluralDisplayName ?? t.displayName} results`} text={t.pluralDisplayName ?? t.displayName} onClick={() => { setGroup(name); setTab("objects"); }} />
											<Tag round minimal className="gx-oe-count">
												{list.length}
											</Tag>
											<span className="gx-toolbar-spacer" />
											<Button
												variant="minimal"
												className="gx-oe-link"
												title={`Explore all ${counts[name] ?? list.length} ${t.pluralDisplayName ?? t.displayName}`}
												endIcon="arrow-top-right"
												text={`Explore all ${counts[name] ?? list.length} ${t.pluralDisplayName ?? t.displayName}`}
												onClick={() => explore(t)}
											/>
										</header>
										{t.description && <p className="gx-oe-desc">{t.description}</p>}
										<div className="gx-oe-list">
											{list.slice(0, tab === "objects" && group !== "all" ? undefined : tab === "objects" ? 50 : 5).map(({ obj }) => {
												const matched = propertiesOf(obj)
													.filter(([, v]) => Boolean(findSyntaxHighlight(formatValue(v), parsedQuery)))
													.slice(0, 3);
												return (
													<div key={String(obj.__primaryKey)} className="gx-oe-hit-row">
														<Button variant="minimal" className="gx-oe-hit" onClick={() => open(obj)}>
															<TypeIcon type={t} size={26} />
															<span className="gx-oe-card-text">
																<span className="gx-oe-hit-title" title={titleOf(obj, t)}>
																	<Mark text={titleOf(obj, t)} parsed={parsedQuery} />
																</span>
																<span className="gx-oe-hit-props">
																	{matched.map(([k, v], i) => (
																		<span key={k}>
																			{i > 0 && <span className="gx-oe-bullet"> • </span>}
																			<b>{t.properties[k]?.displayName ?? k}:</b> <Mark text={formatValue(v)} parsed={parsedQuery} />
																		</span>
																	))}
																</span>
															</span>
														</Button>
														<HitSearchAround obj={obj} type={t} types={types} />
													</div>
												);
											})}
										</div>
									</div>
								);
							})}
						</section>
					)}
					{ready && searching && tab !== "objects" && (
						<section className="gx-oe-section">
							{divider("Object types")}
							{!typeHits.length && <NonIdealState className="gx-oe-empty" icon="search" title={`No object types match "${submitted}"`} description="Search another term or widen the scope to all object types." />}
							<div className="gx-oe-grid">{typeHits.map((t) => card(t, "search"))}</div>
						</section>
					)}
					{ready && searching && tab === "overview" && savedHits.length > 0 && (
						<section className="gx-oe-section" aria-label="Saved explorations">
							{divider("Explorations")}
							<div className="gx-oe-list">
								{savedHits.map((item) => (
									<div key={item.id} className="gx-oe-hit-row">
										<Button variant="minimal" className="gx-oe-hit gx-oe-saved-hit" icon={item.mode === "list" ? "th-list" : "search-around"} onClick={() => navigate(`/workspace/objectExplorer?exploration=${encodeURIComponent(item.id)}`)}>
											<span className="gx-oe-card-text">
												<span className="gx-oe-hit-title" title={String(item.title ?? "Untitled exploration")}>
													<Mark text={String(item.title ?? "Untitled exploration")} parsed={parsedQuery} />
												</span>
												<span className="gx-oe-hit-props">{`${item.mode === "list" ? "List" : "Exploration"} of ${types.find((t) => t.apiName === item.objectType)?.pluralDisplayName ?? String(item.objectType ?? "objects")}`}</span>
											</span>
										</Button>
									</div>
								))}
							</div>
						</section>
					)}
				</main>
			</div>
		</div>
	);
};
