import { Button, InputGroup, Spinner } from "@blueprintjs/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { prefs, type Saved, saved } from "./api";
import { IconFor, navigate, useArtifactTitle, useMe, usePeople } from "./ui";
import { homeArtifactDrag } from "./gaia-home-drag";
import "./gaia-home.css";

type Kind = "maps" | "sheets" | "decks" | "clips";
type Artifact = Saved & { kind: Kind };

const tabs: { kind: Kind; label: string }[] = [
	{ kind: "maps", label: "Maps" },
	{ kind: "sheets", label: "Sheets" },
	{ kind: "decks", label: "Slide decks" },
	{ kind: "clips", label: "Videos" },
];

const info: Record<Kind, { icon: "map" | "th" | "presentation" | "film"; type: string; param: string; path: string }> = {
	maps: { icon: "map", type: "Map", param: "map", path: "/workspace/gaiaHomeApp" },
	sheets: { icon: "th", type: "Sheet", param: "sheet", path: "/workspace/sheets" },
	decks: { icon: "presentation", type: "Slide deck", param: "deck", path: "/workspace/slidesHomeApp" },
	clips: { icon: "film", type: "Video", param: "clip", path: "/workspace/fmv-player" },
};

const titleOf = (item: Artifact) => String(item.title ?? item.name ?? "Untitled");
const hrefOf = (item: Artifact) => `${info[item.kind].path}?${info[item.kind].param}=${encodeURIComponent(item.id)}`;
const updatedLabel = (value: string) => {
	const date = new Date(value);
	return Number.isFinite(date.getTime()) ? date.toLocaleDateString() : "Unknown";
};

export const GaiaHome = () => {
	const [items, setItems] = useState<Artifact[]>();
	const [error, setError] = useState(false);
	const [tab, setTab] = useState<Kind | "all">("all");
	const [query, setQuery] = useState("");
	const [retry, setRetry] = useState(0);
	const searchInput = useRef<HTMLInputElement>(null);
	const [ownerFilter, setOwnerFilter] = useState<"all" | "mine" | "shared" | "favorites">("all");
	const [stars, setStars] = useState<string[]>([]);
	const me = useMe();
	const person = usePeople((items ?? []).map((item) => item.createdBy));
	useEffect(() => { prefs.get().then((value) => setStars(value.stars ?? [])); }, []);
	useArtifactTitle("Gaia home");
	useEffect(() => {
		let active = true;
		setItems(undefined);
		setError(false);
		Promise.all(tabs.map(({ kind }) => saved.list(kind).then((list) => list.map((item) => ({ ...item, kind })))))
			.then((lists) => {
				if (active) setItems(lists.flat().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
			})
			.catch(() => {
				if (active) setError(true);
			});
		return () => { active = false; };
	}, [retry]);
	const shown = useMemo(() => (items ?? []).filter((item) => {
		if (tab !== "all" && item.kind !== tab) return false;
		if (query.trim() && !titleOf(item).toLowerCase().includes(query.trim().toLowerCase())) return false;
		const mine = !!me && (item.createdBy === me.id || item.createdBy === me.username);
		if (ownerFilter === "mine") return mine;
		if (ownerFilter === "shared") return !mine;
		if (ownerFilter === "favorites") return stars.includes(hrefOf(item));
		return true;
	}), [items, query, tab, ownerFilter, me, stars]);
	return (
		<div className="gx-gh">
			<header className="gx-gh-head">
				<div><h1>Gaia home</h1><span>UNCLASSIFIED NOTIONAL DATA</span></div>
				<Button variant="primary" icon="add" text="New map" onClick={() => navigate("/workspace/gaiaHomeApp?new=1")} />
			</header>
			<section className="gx-gh-feature">
				<div className="gx-gh-preview"><IconFor name="map" size={20} /><span>Map preview not available</span></div>
				<div className="gx-gh-summary">
					{items ? <>
						<strong>{items.filter((item) => item.kind === "maps").length} Maps</strong>
						<span>{items.length} {items.length === 1 ? "artifact" : "artifacts"}</span>
						<span>Saved in this workspace</span>
					</> : <span>{error ? "Artifact counts unavailable" : "Loading artifact counts"}</span>}
				</div>
			</section>
			<nav className="gx-gh-tabs" aria-label="Artifact types">
				<Button variant="minimal" text="All artifacts" className={tab === "all" ? "gx-active" : ""} aria-pressed={tab === "all"} onClick={() => setTab("all")}  />
				{tabs.map(({ kind, label }) => <Button variant="minimal" key={kind} text={label} className={tab === kind ? "gx-active" : ""} aria-pressed={tab === kind} onClick={() => setTab(kind)} />)}
				<InputGroup inputRef={searchInput} leftIcon="search" value={query} onValueChange={setQuery} placeholder="Search artifacts" aria-label="Search artifacts" />
			</nav>
			<div className="gx-gh-content">
				<aside className="gx-gh-filters" aria-label="Artifact filters">
				{([ ["all", "All artifacts"], ["mine", "Created by me"], ["shared", "Shared with me"], ["favorites", "Favorites"] ] as const).map(([key, label]) =>
					<Button key={key} variant="minimal" text={label} aria-pressed={ownerFilter === key} className={ownerFilter === key ? "gx-active" : ""} onClick={() => setOwnerFilter(key)} />,
				)}
				</aside>
				<div className="gx-gh-table" role="region" aria-label="Artifacts">
				<div className="gx-gh-row gx-gh-columns"><span>Name</span><span>Type</span><span>Created by</span><span>Last updated</span><span>Actions</span></div>
				{!items && !error && <Spinner size={24} />}
				{error && <div className="gx-gh-empty" role="alert"><span>Could not load artifacts</span><Button variant="minimal" text="Retry" onClick={(event) => { if (document.activeElement === event.currentTarget) searchInput.current?.focus(); setRetry((value) => value + 1); }} /></div>}
				{items && shown.length === 0 && <div className="gx-gh-empty">No artifacts found</div>}
				{shown.map((item) => <Button variant="minimal" className="gx-gh-row" key={`${item.kind}:${item.id}`} onClick={() => navigate(hrefOf(item))} draggable onDragStart={(event) => homeArtifactDrag(event.dataTransfer, hrefOf(item), location.origin)}>
					<span className="gx-gh-name"><IconFor name={info[item.kind].icon} /><span title={titleOf(item)}>{titleOf(item)}</span></span>
					<span>{info[item.kind].type}</span><span>{person(item.createdBy)?.displayName ?? String(item.createdBy ?? "Other")}</span><span>{updatedLabel(item.updatedAt)}</span><span><IconFor name="more" /></span>
				</Button>)}
				</div>
			</div>
		</div>
	);
};
