import { Button, Card, ContextMenuPopover, Dialog, DialogBody, DialogFooter, Elevation, FormGroup, HTMLSelect, InputGroup, Menu, MenuDivider, MenuItem, NumericInput, RangeSlider, Spinner, Switch } from "@blueprintjs/core";
import type { IconName } from "@blueprintjs/icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Saved, saved } from "./api";
import { fileKinds } from "../../server/lib/gotham-kinds";
import { useArtifactFile } from "./files";
import { AddLayerMenu, type LiveSource, useLiveData, useSources } from "./live";
import { createGlobe, ecef, type Globe } from "./sat-globe";
import { BoundedInput } from "./bounded-input";
import { editableTarget, nextSpeed, passBars, plannerIds, sensorTypes, timeCommand } from "./sat-planner";
import { IconFor, useArtifactTitle, useCommands } from "./ui";
import "./satellites.css";
import { readOnly } from "./public-mode";
import { assetBase } from "./public-mode";

type Elements = (string | number)[];
type Sat = { id: number; name: string; type: string; country: string; launched?: number; orbit: string; perigee: number; apogee: number; period: number; sensor?: string; resolution?: number; operator?: string; e: Elements };
type Catalog = { refreshedAt: string | null; count: number; satellites: Sat[] };
type Section = "type" | "sensor" | "resolution" | "country" | "orbit";
type Panel = "filters" | "passes" | "layers";
type Filters = Record<Section, string[]> & { launched?: [number, number] };
type Pass = { id: number; start: number; end: number; peak: number; elevation: number; distance: number };
type Planner = { lat?: number; lon?: number; km: number; hours: number; minElevation: number; sensors: string[]; picking: boolean; running: boolean; passes?: Pass[]; total?: number; failed?: boolean };

const ISS = 25544;
const MIN_SIM_TIME = Date.parse("1957-10-04T00:00:00Z");
const MAX_SIM_TIME = Date.parse("2100-01-01T00:00:00Z");
const typeColors: Record<string, string> = {
	Starlink: "#E76A6E",
	OneWeb: "#4C90F0",
	"Space stations": "#FFFFFF",
	"Earth imaging": "#72CA9B",
	Weather: "#68C1EE",
	Navigation: "#FBB360",
	Science: "#BDADFF",
	Other: "#F5D547",
};
const orbitLabels: Record<string, string> = {
	LEO: "LEO (Low earth orbit)",
	SSO: "SSO (Sun-synchronous orbit)",
	MEO: "MEO (Medium earth orbit)",
	GEO: "GEO (Geosynchronous orbit)",
	HEO: "HEO (Highly elliptical orbit)",
};
const sections: [Section, string][] = [
	["type", "Object Type"],
	["sensor", "Sensor Type"],
	["resolution", "Resolution"],
	["country", "Country"],
];
const speeds = [1, 10, 60, 300, 600];
const windows = [1, 6, 24];
const emptyFilters = (): Filters => ({ type: [], sensor: [], resolution: [], country: [], orbit: [] });

const facetValue = (s: Sat, section: Section) => {
	if (section === "type") return s.type;
	if (section === "sensor") return s.sensor ?? "None";
	if (section === "resolution") return s.resolution === undefined ? undefined : `${s.resolution}m`;
	if (section === "country") return s.country;
	return s.orbit;
};

const matches = (s: Sat, f: Filters, skip?: Section | "launched") => {
	for (const section of ["type", "sensor", "resolution", "country", "orbit"] as Section[]) {
		if (section === skip || !f[section].length) continue;
		const v = facetValue(s, section);
		if (!v || !f[section].includes(v)) return false;
	}
	if (skip !== "launched" && f.launched && s.launched !== undefined && (s.launched < f.launched[0] || s.launched > f.launched[1])) return false;
	return true;
};

const rgb = (hex: string) => [Number.parseInt(hex.slice(1, 3), 16) / 255, Number.parseInt(hex.slice(3, 5), 16) / 255, Number.parseInt(hex.slice(5, 7), 16) / 255];

const hasPosition = (altitude: number) => Number.isFinite(altitude) && altitude > 0;
const utc = (t: number) => new Date(t).toISOString().slice(11, 16);

const tleElements = (o: Record<string, string | number>): Elements => [o.EPOCH, o.MEAN_MOTION, o.ECCENTRICITY, o.INCLINATION, o.RA_OF_ASC_NODE, o.ARG_OF_PERICENTER, o.MEAN_ANOMALY, o.BSTAR ?? 0, o.MEAN_MOTION_DOT ?? 0, o.MEAN_MOTION_DDOT ?? 0];

const rawNumber = (t: string) => {
	const n = Number(t.trim());
	return !t.trim() || Number.isNaN(n) ? undefined : n;
};

const CoordInput = ({ label, value, limit, onChange }: { label: string; value: number | undefined; limit: number; onChange: (value: number | undefined) => void }) => {
	const [text, setText] = useState(value === undefined ? "" : String(value));
	useEffect(() => {
		if (rawNumber(text) === value) return;
		setText(value === undefined ? "" : String(value));
	}, [value, text]);
	return (
		<NumericInput
			aria-label={label}
			fill
			buttonPosition="none"
			value={text}
			onValueChange={(_, t) => {
				setText(t);
				const n = rawNumber(t);
				onChange(n === undefined ? undefined : Math.max(-limit, Math.min(limit, n)));
			}}
		/>
	);
};

const FacetSection = ({ title, rows, selected, onToggle, format, colors }: { title: string; rows: [string, number][]; selected: string[]; onToggle: (v: string) => void; format?: (v: string) => string; colors?: Record<string, string> }) => {
	const [more, setMore] = useState(false);
	const [searching, setSearching] = useState(false);
	const [query, setQuery] = useState("");
	const searchButton = useRef<HTMLButtonElement>(null);
	const closeSearch = () => {
		setSearching(false);
		setQuery("");
	};
	const needle = query.trim().toLowerCase();
	const filtered = rows.filter(([v]) => !needle || (format?.(v) ?? v).toLowerCase().includes(needle));
	const visibleRows = (options: [string, number][], selection: string[]) => {
		const prioritized = options.toSorted(([a], [b]) => Number(selection.includes(b)) - Number(selection.includes(a)));
		return more ? prioritized : prioritized.slice(0, Math.max(5, selection.length));
	};
	const shown = visibleRows(filtered, selected);
	const max = Math.max(1, ...rows.map(([, n]) => n));
	return (
		<section className="gx-sat-section">
			<header>
				<h3>{title}</h3>
				<Button
					ref={searchButton}
					variant="minimal"
					className="gx-sat-search"
					aria-label={`Search ${title}`}
					aria-expanded={searching}
					onClick={() => {
						if (searching) return closeSearch();
						setSearching(true);
					}}
				>
					<IconFor name="search" size={18} />
				</Button>
			</header>
			{searching && (
				<InputGroup
					small
					autoFocus
					value={query}
					onValueChange={setQuery}
					onKeyDown={(event) => {
						if (event.key !== "Escape" || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
						closeSearch();
						searchButton.current?.focus();
					}}
					placeholder={`Filter ${title.toLowerCase()}`}
					aria-label={`Filter ${title}`}
					className="gx-sat-filter"
				/>
			)}
			{searching && needle && !filtered.length && <output>No matching options.</output>}
			{shown.map(([v, n]) => (
				<Button
					variant="minimal"
					fill
					alignText="start"
					key={v}
					active={selected.includes(v)}
					aria-pressed={selected.includes(v)}
					className={`gx-sat-row${selected.includes(v) ? " gx-on" : ""}${selected.length && !selected.includes(v) ? " gx-off" : ""}`}
					onClick={(event) => {
						if (selected.includes(v) && document.activeElement === event.currentTarget) {
							const nextSelection = selected.filter((value) => value !== v);
							const nextRows = n === 0 ? filtered.filter(([value]) => value !== v) : filtered;
							if (!visibleRows(nextRows, nextSelection).some(([value]) => value === v)) searchButton.current?.focus();
						}
						onToggle(v);
					}}
				>
					<span className="gx-sat-label" title={format?.(v) ?? v}>
						{colors && <i style={{ background: typeColors[v] ?? colors[v] ?? "#8F99A8" }} />}
						<span className="gx-sat-label-text">{format?.(v) ?? v}</span>
					</span>
					<span className="gx-sat-count">{n.toLocaleString("en-US")}</span>
					<span className="gx-sat-bar">
						<span data-empty={n === 0 || undefined} style={{ width: `${(n / max) * 100}%`, minWidth: n === 0 ? 0 : undefined }} />
					</span>
				</Button>
			))}
			{filtered.length > 5 && (
				<Button variant="minimal" small className="gx-sat-more" aria-expanded={more} text={more ? "Show less" : "Show more…"} onClick={() => setMore(!more)} />
			)}
		</section>
	);
};

export const Satellites = () => {
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const filtersScrollRef = useRef<HTMLDivElement>(null);
	const catalogCountRef = useRef<HTMLDivElement>(null);
	const railRefs = useRef<Partial<Record<Panel, HTMLButtonElement | null>>>({});
	const addLayerButton = useRef<HTMLButtonElement>(null);
	const loadedRef = useRef(false);
	const passReq = useRef(0);
	const globeRef = useRef<Globe>();
	const workerRef = useRef<Worker>();
	const [catalog, setCatalog] = useState<Catalog>();
	const [failure, setFailure] = useState("");
	const [catalogAttempt, setCatalogAttempt] = useState(0);
	const catalogRetryButton = useRef<HTMLButtonElement>(null);
	const restoreCatalogFocus = useRef(false);
	const [filters, setFilters] = useState<Filters>(emptyFilters);
	const [panel, setPanel] = useState<Panel | undefined>("filters");
	useEffect(() => {
		if (!restoreCatalogFocus.current) return;
		const cancelRestore = () => {
			restoreCatalogFocus.current = false;
		};
		if (panel !== "filters") return cancelRestore();
		if (catalog) {
			cancelRestore();
			if (document.activeElement === document.body) catalogCountRef.current?.focus();
			return;
		}
		if (failure) {
			cancelRestore();
			if (document.activeElement === document.body) catalogRetryButton.current?.focus();
			return;
		}
		document.addEventListener("pointerdown", cancelRestore, true);
		document.addEventListener("focusin", cancelRestore);
		return () => {
			document.removeEventListener("pointerdown", cancelRestore, true);
			document.removeEventListener("focusin", cancelRestore);
		};
	}, [catalog, failure, panel]);
	const [selected, setSelected] = useState<number>();
	const [selectedPass, setSelectedPass] = useState<{ id: number; start: number }>();
	const passOn = (id: number, start: number) => selected === id && selectedPass?.id === id && selectedPass.start === start;
	const [following, setFollowing] = useState<number>();
	const followRef = useRef<number>();
	const [feature, setFeature] = useState<{ name: string; props: Record<string, unknown>; source: string; icon?: string; color?: string }>();
	const [paramsOpen, setParamsOpen] = useState(false);
	const savingRef = useRef(false);
	const saveButtonRef = useRef<HTMLButtonElement>(null);
	const restoreSaveFocus = useRef(false);
	const [saving, setSaving] = useState(false);
	const [saveFailure, setSaveFailure] = useState("");
	const timeInput = useRef<HTMLInputElement>(null);
	const closeParameters = () => {
		setSaveFailure("");
		setParamsOpen(false);
	};
	useEffect(() => {
		if (!saving) return;
		const cancelRestore = () => { restoreSaveFocus.current = false; };
		document.addEventListener("pointerdown", cancelRestore, true);
		return () => document.removeEventListener("pointerdown", cancelRestore, true);
	}, [saving]);
	useEffect(() => {
		if (saving || !saveFailure || !restoreSaveFocus.current) return;
		restoreSaveFocus.current = false;
		const active = document.activeElement;
		if (active === document.body || active?.classList.contains("bp6-overlay-start-focus-trap")) saveButtonRef.current?.focus();
	}, [saving, saveFailure]);
	const [showIss, setShowIss] = useState(true);
	const [pointSize, setPointSize] = useState(4.5);
	const [pointSizeDraft, setPointSizeDraft] = useState<string>();
	const sizeRef = useRef(pointSize);
	sizeRef.current = pointSize;
	const [windowHours, setWindowHours] = useState(6);
	const sim = useRef({ base: Date.now(), real: performance.now(), speed: 1, playing: true });
	const simNow = useCallback(() => (sim.current.playing ? sim.current.base + (performance.now() - sim.current.real) * sim.current.speed : sim.current.base), []);
	const [clock, setClock] = useState(() => ({ time: Date.now(), speed: 1, playing: true }));
	useEffect(() => {
		const input = timeInput.current;
		if (input && document.activeElement !== input) input.value = new Date(clock.time).toISOString().slice(0, 16);
	}, [clock.time, paramsOpen]);
	const [planner, setPlanner] = useState<Planner>({ km: 500, hours: 12, minElevation: 10, sensors: [], picking: false, running: false });
	const [globeMenu, setGlobeMenu] = useState<{ left: number; top: number; ground?: [number, number]; sat?: number }>();
	const plannerRef = useRef(planner);
	plannerRef.current = planner;
	const findPassesButton = useRef<HTMLButtonElement>(null);
	const pickButton = useRef<HTMLButtonElement>(null);
	const restorePassFocus = useRef(false);
	useEffect(() => {
		if (!planner.running) return;
		const cancelRestore = () => {
			restorePassFocus.current = false;
		};
		document.addEventListener("pointerdown", cancelRestore, true);
		return () => document.removeEventListener("pointerdown", cancelRestore, true);
	}, [planner.running]);
	useEffect(() => {
		if (planner.running || !restorePassFocus.current) return;
		restorePassFocus.current = false;
		if (document.activeElement === document.body) findPassesButton.current?.focus();
	}, [planner.running]);
	useEffect(() => {
		if (!globeMenu) return;
		const close = () => setGlobeMenu(undefined);
		addEventListener("resize", close);
		return () => removeEventListener("resize", close);
	}, [globeMenu]);
	useEffect(() => {
		if (panel === "passes") return;
		setPlanner((p) => (p.picking ? { ...p, picking: false } : p));
	}, [panel]);
	const [file, setFile] = useState<Saved>();
	const [title, setTitle] = useState("Untitled simulation");
	const [layerIds, setLayerIds] = useState<string[]>([]);
	const [layerRetry, setLayerRetry] = useState(0);
	const layerRetryButton = useRef<HTMLButtonElement>(null);
	const restoreLayerRetryFocus = useRef(false);
	const { sources, reload } = useSources();
	const [area, setArea] = useState({ lat: 20, lon: -30, km: 1500 });
	const activeSources = useMemo(() => sources.filter((s) => layerIds.includes(s.id)), [sources, layerIds]);
	useEffect(() => {
		if (feature && !activeSources.some((s) => s.name === feature.source)) setFeature(undefined);
	}, [feature, activeSources]);
	const live = useLiveData(activeSources, area, layerRetry);
	const layerLoading = activeSources.some((s) => live[s.id]?.loading);
	const layerFailed = activeSources.some((s) => live[s.id]?.error);
	useEffect(() => {
		if (!layerLoading) return;
		const cancelRestore = () => { restoreLayerRetryFocus.current = false; };
		document.addEventListener("pointerdown", cancelRestore, true);
		return () => document.removeEventListener("pointerdown", cancelRestore, true);
	}, [layerLoading]);
	useEffect(() => {
		if (layerLoading || !restoreLayerRetryFocus.current) return;
		restoreLayerRetryFocus.current = false;
		if (document.activeElement === document.body) (layerFailed ? layerRetryButton.current : addLayerButton.current)?.focus();
	}, [layerLoading, layerFailed]);
	useArtifactTitle(title);

	useEffect(() => {
		const request = new AbortController();
		fetch("/gotham/api/satellites", { credentials: "same-origin", signal: request.signal, cache: catalogAttempt ? "reload" : "default" })
			.then(async (r) => {
				if (!r.ok) throw new Error(`The catalog failed to load (${r.status}).`);
				const result = await r.json();
				if (!request.signal.aborted) setCatalog(result);
			})
			.catch(() => {
				if (!request.signal.aborted) setFailure("Could not load the satellite catalog.");
			});
		return () => request.abort();
	}, [catalogAttempt]);

	const extra = useMemo(() => {
		const out: Sat[] = [];
		for (const s of activeSources) {
			if (s.builtin || s.kind !== "tle") continue;
			for (const o of live[s.id]?.orbits ?? []) out.push({ id: Number(o.NORAD_CAT_ID), name: String(o.OBJECT_NAME), type: s.name, country: "Unknown", orbit: "LEO", perigee: 0, apogee: 0, period: 1440 / Number(o.MEAN_MOTION), e: tleElements(o) });
		}
		return out;
	}, [activeSources, live]);

	const sats = useMemo(() => {
		const known = new Set(catalog?.satellites.map((s) => s.id));
		return [...(catalog?.satellites ?? []), ...extra.filter((s) => !known.has(s.id))];
	}, [catalog, extra]);
	const indexOf = useMemo(() => new Map(sats.map((s, i) => [s.id, i])), [sats]);
	const indexOfRef = useRef(indexOf);
	indexOfRef.current = indexOf;
	const extraColors = useMemo(() => Object.fromEntries(activeSources.map((s) => [s.name, s.color])), [activeSources]);

	const years = useMemo(() => {
		const all = sats.map((s) => s.launched).filter((y): y is number => y !== undefined);
		return all.length ? ([Math.min(...all), Math.max(...all)] as [number, number]) : ([1957, new Date().getUTCFullYear()] as [number, number]);
	}, [sats]);

	const counts = useMemo(() => {
		const out = {} as Record<Section, [string, number][]>;
		for (const section of ["type", "sensor", "resolution", "country", "orbit"] as Section[]) {
			const tally = new Map<string, number>();
			for (const s of sats) {
				if (!matches(s, filters, section)) continue;
				const v = facetValue(s, section);
				if (v) tally.set(v, (tally.get(v) ?? 0) + 1);
			}
			for (const v of filters[section]) if (!tally.has(v)) tally.set(v, 0);
			out[section] = [...tally].sort((a, b) => b[1] - a[1]);
		}
		return out;
	}, [sats, filters]);
	const anyFilter = sections.some(([section]) => filters[section].length > 0) || filters.orbit.length > 0 || filters.launched !== undefined;
	const visible = useMemo(() => sats.map((s) => matches(s, filters)), [sats, filters]);
	const visibleCount = visible.filter(Boolean).length;
	useEffect(() => {
		if (selected === undefined) return;
		const at = indexOf.get(selected);
		if (at !== undefined && visible[at]) return;
		setSelected(undefined);
	}, [selected, visible, indexOf]);
	const passCatalogRef = useRef({ sats, visible });
	useEffect(() => {
		if (passCatalogRef.current.sats === sats && passCatalogRef.current.visible === visible) return;
		passCatalogRef.current = { sats, visible };
		passReq.current++;
		setPlanner((p) => p.running || p.passes || p.failed ? { ...p, running: false, failed: false, passes: undefined, total: undefined } : p);
	}, [sats, visible]);
	useEffect(() => {
		if (visibleCount === 0) filtersScrollRef.current?.scrollTo({ top: 0 });
	}, [visibleCount]);

	useEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas) return;
		const globe = createGlobe(canvas);
		globeRef.current = globe;
		globe.loadTexture((z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`);
		const worker = new Worker(`${assetBase}/satellites-worker.js`);
		workerRef.current = worker;
		let frame = 0;
		let pending = false;
		const loop = () => {
			const followAt = followRef.current === undefined ? undefined : indexOfRef.current.get(followRef.current);
			if (followAt !== undefined && hasPosition(globe.satAltitude(followAt, simNow()))) {
				const at = globe.satLatLon(followAt, simNow());
				globe.camera.lat = Math.max(-85, Math.min(85, at[0]));
				globe.camera.lon = at[1];
			}
			globe.render(simNow(), sizeRef.current);
			if (!pending && loadedRef.current) {
				pending = true;
				worker.postMessage({ type: "tick", time: simNow() });
			}
			frame = requestAnimationFrame(loop);
		};
		worker.onmessage = (event) => {
			const msg = event.data;
			if (msg.type === "loaded") {
				globe.setSatellites(msg.count);
				loadedRef.current = true;
				colorsRef.current();
				tracksRef.current();
			}
			if (msg.type === "state") {
				globe.setState(msg.pos, msg.vel, msg.time);
				pending = false;
			}
			if (msg.type === "track") {
				const color: [number, number, number, number] = msg.key === "iss" ? [0.98, 0.82, 0.28, 0.95] : [0.3, 0.6, 1, 0.95];
				globe.setLine(`${msg.key}-orbit`, msg.orbit, [color[0], color[1], color[2], 0.55], true, true);
				globe.setLine(`${msg.key}-ground`, msg.ground, color, false, false);
			}
			if (msg.type === "passes" && msg.req === passReq.current) setPlanner((p) => ({ ...p, running: false, failed: false, passes: msg.passes, total: msg.total }));
			if (msg.type === "passes-error" && msg.req === passReq.current) setPlanner((p) => ({ ...p, running: false, failed: true, passes: undefined, total: undefined }));
		};
		worker.onerror = (event) => {
			event.preventDefault();
			setPlanner((p) => (p.running ? { ...p, running: false, failed: true, passes: undefined, total: undefined } : p));
		};
		frame = requestAnimationFrame(loop);
		const ticker = setInterval(() => setClock({ time: simNow(), speed: sim.current.speed, playing: sim.current.playing }), 250);
		return () => {
			cancelAnimationFrame(frame);
			clearInterval(ticker);
			worker.terminate();
			globe.dispose();
		};
	}, [simNow]);


	useEffect(() => {
		if (!workerRef.current || (!sats.length && !loadedRef.current)) return;
		loadedRef.current = false;
		workerRef.current.postMessage({ type: "load", sats: sats.map((s) => ({ id: s.id, name: s.name, e: s.e })) });
	}, [sats]);

	const colors = useMemo(() => {
		const out = new Float32Array(sats.length * 4);
		sats.forEach((s, i) => {
			const [r, g, b] = rgb(typeColors[s.type] ?? extraColors[s.type] ?? "#8F99A8");
			out.set([r, g, b, !visible[i] ? 0 : s.id === selected ? 3 : s.id === ISS && showIss ? 2.4 : 1], i * 4);
		});
		return out;
	}, [sats, visible, selected, showIss, extraColors]);
	const colorsRef = useRef(() => {});
	colorsRef.current = () => {
		if (loadedRef.current) globeRef.current?.setColors(colors);
	};
	useEffect(() => {
		if (loadedRef.current) globeRef.current?.setColors(colors);
	}, [colors]);

	const tracksRef = useRef(() => {});
	useEffect(() => {
		if (following !== undefined && following !== selected) {
			followRef.current = undefined;
			setFollowing(undefined);
		}
	}, [following, selected]);

	useEffect(() => {
		const request = () => {
			const worker = workerRef.current;
			const globe = globeRef.current;
			if (!worker || !globe || !loadedRef.current) return;
			const time = simNow();
			if (showIss && indexOf.has(ISS)) worker.postMessage({ type: "track", id: ISS, time, key: "iss" });
			else {
				globe.setLine("iss-orbit", undefined);
				globe.setLine("iss-ground", undefined);
			}
			if (selected !== undefined && selected !== ISS) worker.postMessage({ type: "track", id: selected, time, key: "selected" });
			else {
				globe.setLine("selected-orbit", undefined);
				globe.setLine("selected-ground", undefined);
			}
		};
		tracksRef.current = request;
		request();
		const timer = setInterval(request, 2000);
		return () => clearInterval(timer);
	}, [selected, showIss, indexOf, simNow]);

	useEffect(() => {
		const globe = globeRef.current;
		if (!globe) return;
		const positions: number[] = [];
		const colors: number[] = [];
		let lineCount = 0;
		const rings: { id: string; data: Float32Array; color: number[] }[] = [];
		for (const s of activeSources) {
			const [r, g, b] = rgb(s.color);
			for (const f of live[s.id]?.features ?? []) {
				const alt = (f.alt ?? 0) / 1000;
				const geom = f.geometry;
				if (geom.type === "Point") {
					const [lon, lat] = geom.coordinates as [number, number];
					positions.push(...ecef(lat, lon, alt + 1));
					colors.push(r, g, b, 0.9);
					continue;
				}
				const paths = geom.type === "LineString" || geom.type === "MultiPoint" ? [geom.coordinates] : geom.type === "Polygon" || geom.type === "MultiLineString" ? (geom.coordinates as unknown[]) : geom.type === "MultiPolygon" ? (geom.coordinates as unknown[][]).flat() : [];
				for (const path of paths as [number, number][][]) {
					if (lineCount >= 400) break;
					rings.push({ id: `live-${lineCount++}`, data: new Float32Array(path.flatMap(([lon, lat]) => ecef(lat, lon, 8))), color: [r, g, b, 0.9] });
				}
			}
		}
		if (planner.lat !== undefined && planner.lon !== undefined) {
			positions.push(...ecef(planner.lat, planner.lon, 5));
			colors.push(0.98, 0.7, 0.38, 2.6);
			const ring: number[] = [];
			const d = planner.km / 6371;
			const lat1 = (planner.lat * Math.PI) / 180;
			const lon1 = (planner.lon * Math.PI) / 180;
			for (let k = 0; k <= 72; k++) {
				const bearing = (k / 72) * 2 * Math.PI;
				const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(bearing));
				const lon2 = lon1 + Math.atan2(Math.sin(bearing) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
				ring.push(...ecef((lat2 * 180) / Math.PI, (lon2 * 180) / Math.PI, 4));
			}
			rings.push({ id: "planner", data: new Float32Array(ring), color: [0.98, 0.7, 0.38, 1] });
		}
		for (let k = 0; k < 400; k++) globe.setLine(`live-${k}`, undefined);
		globe.setLine("planner", undefined);
		for (const ring of rings) globe.setLine(ring.id, ring.data, ring.color as [number, number, number, number]);
		globe.setSurface(new Float32Array(positions), new Float32Array(colors));
		surfaceRef.current = activeSources.flatMap((s) => (live[s.id]?.features ?? []).filter((f) => f.geometry.type === "Point").map((f) => ({ name: f.name ?? f.id, props: f.props ?? {}, source: s.name, icon: s.icon, color: s.color })));
	}, [activeSources, live, planner.lat, planner.lon, planner.km]);
	const surfaceRef = useRef<{ name: string; props: Record<string, unknown>; source: string; icon?: string; color?: string }[]>([]);

	const setTime = (time: number, patch: Partial<typeof sim.current> = {}) => {
		sim.current = { ...sim.current, ...patch, base: time, real: performance.now() };
		setClock({ time, speed: sim.current.speed, playing: sim.current.playing });
		tracksRef.current();
	};

	const drag = useRef<{ id: number; x: number; y: number; moved: boolean }>();
	const updateCameraArea = (camera: Globe["camera"]) => setArea({ lat: camera.lat, lon: ((((camera.lon + 180) % 360) + 360) % 360) - 180, km: Math.min(3000, 800 * camera.dist) });
	const onPointerDown = (e: React.PointerEvent) => {
		if (e.button !== 0 || !e.isPrimary) return;
		drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
		(e.target as HTMLElement).setPointerCapture(e.pointerId);
	};
	const onPointerMove = (e: React.PointerEvent) => {
		const d = drag.current;
		const globe = globeRef.current;
		if (!d || d.id !== e.pointerId || !globe) return;
		if (e.pointerType === "mouse" && (e.buttons & 1) === 0) {
			drag.current = undefined;
			if (d.moved) updateCameraArea(globe.camera);
			return;
		}
		const dx = e.clientX - d.x;
		const dy = e.clientY - d.y;
		if (!d.moved && Math.hypot(dx, dy) < 4) return;
		d.moved = true;
		followRef.current = undefined;
		setFollowing(undefined);
		const k = (0.25 * (globe.camera.dist - 1)) / 2.6;
		globe.camera.lon -= dx * k;
		globe.camera.lat = Math.max(-85, Math.min(85, globe.camera.lat + dy * k));
		d.x = e.clientX;
		d.y = e.clientY;
	};
	const onPointerUp = (e: React.PointerEvent) => {
		const d = drag.current;
		if (!d || d.id !== e.pointerId) return;
		drag.current = undefined;
		const globe = globeRef.current;
		if (!globe || e.button !== 0) return;
		if (d.moved) {
			updateCameraArea(globe.camera);
			return;
		}
		const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const x = e.clientX - rect.left;
		const y = e.clientY - rect.top;
		if (plannerRef.current.picking) {
			const hit = globe.ground(x, y);
			if (hit) updatePlanner({ lat: Math.round(hit[0] * 1000) / 1000, lon: Math.round(hit[1] * 1000) / 1000, picking: false });
			return;
		}
		const picked = globe.pick(x, y, simNow());
		if (!picked) {
			setSelected(undefined);
			setFeature(undefined);
			return;
		}
		if (picked.surface) {
			setSelected(undefined);
			setFeature(surfaceRef.current[picked.index]);
			return;
		}
		setFeature(undefined);
		setSelectedPass(undefined);
		setSelected(sats[picked.index]?.id);
	};
	const onContextMenu = (e: React.MouseEvent) => {
		e.preventDefault();
		const globe = globeRef.current;
		if (!globe) return;
		const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const x = e.clientX - rect.left;
		const y = e.clientY - rect.top;
		const picked = globe.pick(x, y, simNow());
		const hit = globe.ground(x, y);
		setGlobeMenu({ left: e.clientX, top: e.clientY, ground: hit ? [Math.round(hit[0] * 1000) / 1000, Math.round(hit[1] * 1000) / 1000] : undefined, sat: picked && !picked.surface ? sats[picked.index]?.id : undefined });
	};
	const centerOn = (id: number | undefined) => {
		const globe = globeRef.current;
		const at = id === undefined ? undefined : indexOf.get(id);
		if (!globe || at === undefined || !hasPosition(globe.satAltitude(at, simNow()))) return;
		const ll = globe.satLatLon(at, simNow());
		globe.camera.lat = Math.max(-85, Math.min(85, ll[0]));
		globe.camera.lon = ll[1];
		globe.camera.dist = Math.min(globe.camera.dist, 2.4);
	};
	const follow = (id: number | undefined) => {
		const known = id !== undefined && indexOf.has(id);
		followRef.current = known ? id : undefined;
		setFollowing(known ? id : undefined);
	};
	const onDoubleClick = (e: React.MouseEvent) => {
		const globe = globeRef.current;
		if (!globe) return;
		followRef.current = undefined;
		setFollowing(undefined);
		const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const hit = globe.ground(e.clientX - rect.left, e.clientY - rect.top);
		if (!hit) return;
		globe.camera.lat = Math.max(-85, Math.min(85, hit[0]));
		globe.camera.lon = hit[1];
		globe.camera.dist = Math.max(1.25, globe.camera.dist * 0.7);
		setArea({ lat: hit[0], lon: hit[1], km: Math.min(3000, 800 * globe.camera.dist) });
	};
	const wheelTimer = useRef<ReturnType<typeof setTimeout>>();
	useEffect(() => () => clearTimeout(wheelTimer.current), []);
	const onWheel = (e: React.WheelEvent) => {
		const globe = globeRef.current;
		if (!globe) return;
		globe.camera.dist = Math.max(1.25, Math.min(40, 1 + (globe.camera.dist - 1) * Math.exp(e.deltaY * 0.0012)));
		clearTimeout(wheelTimer.current);
		wheelTimer.current = setTimeout(() => {
			const camera = globeRef.current?.camera;
			if (!camera) return;
			setArea({ lat: camera.lat, lon: ((((camera.lon + 180) % 360) + 360) % 360) - 180, km: Math.min(3000, 800 * camera.dist) });
		}, 300);
	};

	const toggle = (section: Section, value: string) =>
		setFilters((f) => ({ ...f, [section]: f[section].includes(value) ? f[section].filter((v) => v !== value) : [...f[section], value] }));

	const inflightPass = useRef<number>();
	useEffect(() => {
		if (!planner.running) inflightPass.current = undefined;
	}, [planner.running]);
	const updatePlanner = (change: Partial<Planner>) => {
		passReq.current++;
		setPlanner((p) => ({ ...p, ...change, running: false, failed: false, passes: undefined, total: undefined }));
	};
	const runPasses = (point?: { lat: number; lon: number }) => {
		const p = { ...plannerRef.current, ...point };
		if (p.lat === undefined || p.lon === undefined || !workerRef.current) return;
		if (!point && inflightPass.current === passReq.current) return;
		const ids = plannerIds(sats, visible, p.sensors);
		const start = simNow();
		passReq.current++;
		inflightPass.current = passReq.current;
		setPlanner((x) => ({ ...x, ...point, picking: false, running: true, failed: false, passes: undefined }));
		workerRef.current.postMessage({ type: "passes", req: passReq.current, lat: p.lat, lon: p.lon, km: p.km, start, end: start + p.hours * 3_600_000, minElevation: p.minElevation, ids });
	};

	const stepTime = (key: string, shift: boolean) => {
		const command = timeCommand(key, shift);
		if (!command) return false;
		if (command.kind === "play") setTime(simNow(), { playing: !sim.current.playing });
		if (command.kind === "live") setTime(Date.now(), { speed: 1, playing: true });
		if (command.kind === "step") setTime(simNow() + command.ms, { playing: false });
		if (command.kind === "speed") setTime(simNow(), { speed: nextSpeed(speeds, sim.current.speed, command.step) });
		if (command.kind === "edge") setTime(command.edge === "start" ? windowStartRef.current : windowStartRef.current + windowHoursRef.current * 3_600_000, { playing: false });
		return true;
	};
	const stepRef = useRef(stepTime);
	stepRef.current = stepTime;
	const shortcutsSuspended = useRef(false);
	shortcutsSuspended.current = !!globeMenu || paramsOpen;
	useEffect(() => {
		const listen = (event: KeyboardEvent) => {
			if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.metaKey || event.ctrlKey || event.altKey) return;
			if (event.key === "Escape" && plannerRef.current.picking && !(event.target as HTMLElement | null)?.closest?.('[role="dialog"]')) {
				setPlanner((p) => ({ ...p, picking: false }));
				if (document.activeElement === document.body) pickButton.current?.focus();
				return;
			}
			if (shortcutsSuspended.current) return;
			if ((event.target as HTMLElement | null)?.closest?.(".bp6-overlay")) return;
			if (event.repeat && timeCommand(event.key, event.shiftKey)?.kind === "play") {
				if (!editableTarget(event.target)) event.preventDefault();
				return;
			}
			if (!editableTarget(event.target) && stepRef.current(event.key, event.shiftKey)) event.preventDefault();
		};
		addEventListener("keydown", listen);
		return () => removeEventListener("keydown", listen);
	}, []);

	const snapshot = () => ({ title, filters, time: simNow(), speed: sim.current.speed, layers: layerIds, iss: showIss, pointSize, windowHours, camera: globeRef.current ? { ...globeRef.current.camera } : undefined, planner: { lat: planner.lat, lon: planner.lon, km: planner.km, hours: planner.hours, minElevation: planner.minElevation, sensors: planner.sensors } });
	const save = async () => {
		if (readOnly || savingRef.current) return false;
		savingRef.current = true;
		restoreSaveFocus.current = document.activeElement === saveButtonRef.current;
		setSaving(true);
		setSaveFailure("");
		try {
			const body = snapshot();
			const next = file ? await saved.update("simulations", file.id, body) : await saved.create("simulations", body);
			setFile(next);
			setTitle(String(next.title ?? title));
			return true;
		} catch {
			setSaveFailure("Could not save the simulation.");
			setParamsOpen(true);
			return false;
		} finally {
			savingRef.current = false;
			setSaving(false);
		}
	};
	const apply = (item: Saved) => {
		setFile(item);
		setTitle(String(item.title ?? "Untitled simulation"));
		const f = item.filters as Filters | undefined;
		if (f) setFilters({ ...emptyFilters(), ...f });
		if (Array.isArray(item.layers)) setLayerIds(item.layers.map(String));
		if (typeof item.iss === "boolean") setShowIss(item.iss);
		if (typeof item.pointSize === "number") setPointSize(item.pointSize);
		if (windows.includes(Number(item.windowHours))) setWindowHours(Number(item.windowHours));
		const cam = item.camera as Globe["camera"] | undefined;
		if (cam && globeRef.current) {
			followRef.current = undefined;
			setFollowing(undefined);
			Object.assign(globeRef.current.camera, cam);
			updateCameraArea(globeRef.current.camera);
		}
		const p = item.planner as Partial<Planner> | undefined;
		if (p) updatePlanner({ ...p, lat: p.lat, lon: p.lon, sensors: Array.isArray(p.sensors) ? p.sensors.map(String) : [], picking: false });
		if (typeof item.time === "number") setTime(item.time, { speed: Number(item.speed) || 1, playing: false });
	};
	useArtifactFile("simulations", file?.id, apply, (name) => setTitle(name));
	useEffect(() => {
		const detach = () => {
			if (new URLSearchParams(location.search).get(fileKinds.simulations.param)) return;
			setFile(undefined);
			setTitle(fileKinds.simulations.untitled);
		};
		addEventListener("popstate", detach);
		return () => removeEventListener("popstate", detach);
	}, []);
	useCommands({ save: () => void save() });

	const findPassesLabel = planner.failed ? "Retry finding passes" : "Find imaging passes";
	const showSatelliteLabel = globeMenu?.sat === undefined ? undefined : `Show ${sats[indexOf.get(globeMenu.sat) ?? -1]?.name ?? globeMenu.sat}`;
	const sel = selected !== undefined ? sats[indexOf.get(selected) ?? -1] : undefined;
	const selIndex = selected !== undefined ? indexOf.get(selected) : undefined;
	const rawAltitude = selIndex !== undefined && globeRef.current ? globeRef.current.satAltitude(selIndex, clock.time) : undefined;
	const positioned = rawAltitude !== undefined && hasPosition(rawAltitude);
	const altitude = positioned ? rawAltitude : undefined;
	const subPoint = positioned && selIndex !== undefined && globeRef.current ? globeRef.current.satLatLon(selIndex, clock.time) : undefined;

	const windowHoursRef = useRef(windowHours);
	windowHoursRef.current = windowHours;
	const windowMs = windowHours * 3_600_000;
	const tickMs = windowHours === 1 ? 600_000 : windowHours === 6 ? 1_800_000 : 7_200_000;
	const windowStart = Math.floor((clock.time - windowMs / 2) / tickMs) * tickMs;
	const ticks = Array.from({ length: Math.ceil(windowMs / tickMs) + 1 }, (_, i) => windowStart + i * tickMs).filter((t) => t > windowStart && t < windowStart + windowMs);
	const rulerRef = useRef<HTMLDivElement>(null);
	const afterCardClose = (id?: number, name?: string) => {
		if (document.activeElement !== document.body) return;
		const prefix = name ? `Collection window for ${name} at ` : undefined;
		const bars = Array.from(rulerRef.current?.querySelectorAll<HTMLElement>(".gx-sat-tl-pass") ?? []);
		const bar = (id === undefined ? undefined : bars.find((b) => b.dataset.sat === String(id)))
			?? (prefix ? bars.find((b) => !b.dataset.sat && b.getAttribute("aria-label")?.startsWith(prefix)) : undefined);
		(bar ?? rulerRef.current)?.focus();
	};
	const scrub = useRef<{ id: number; start: number }>();
	const windowStartRef = useRef(windowStart);
	windowStartRef.current = windowStart;
	const date = new Date(clock.time);
	const bars = useMemo(() => passBars(planner.passes ?? [], windowStart, windowMs), [planner.passes, windowStart, windowMs]);

	const closePanel = () => {
		if (panel) railRefs.current[panel]?.focus();
		setPanel(undefined);
	};
	const railItems: [Panel, IconName, string][] = [
		["filters", "filter", "Sensor capabilities"],
		["passes", "path-search", "Pass planner"],
		["layers", "layers", "Layers"],
	].filter(([id]) => !readOnly || id !== "passes") as [typeof panel, IconName, string][];

	return (
		<div className="gx-sat">
			<nav className="gx-sat-rail" aria-label="Satellite panels">
				{railItems.map(([id, icon, label]) => (
					<Button
						key={id}
						ref={(element) => {
							railRefs.current[id] = element;
						}}
						variant="minimal"
						className={`gx-sat-rail-btn${panel === id ? " gx-active" : ""}`}
						aria-label={label}
						aria-pressed={panel === id}
						title={label}
						onClick={() => setPanel(panel === id ? undefined : id)}
					>
						<IconFor name={icon} size={18} />
					</Button>
				))}
				{!readOnly && <Button variant="minimal" className="gx-sat-rail-btn" aria-label="Simulation parameters" aria-expanded={paramsOpen} title="Simulation parameters" onClick={() => setParamsOpen(true)}>
					<IconFor name="settings" size={18} />
				</Button>}
				<span className="gx-sat-rail-fill" />
			</nav>
			<div className="gx-sat-body">
				<div className="gx-sat-top">
					{panel === "filters" && (
						<aside className="gx-sat-panel" aria-label="Sensor capabilities">
							<header className="gx-sat-head">
								<IconFor name="filter" size={16} />
								<span>Sensor Capabilities</span>
								<Button variant="minimal" className="gx-sat-collapse" aria-label="Close panel" onClick={closePanel}>
									<IconFor name="chevron-left" size={16} />
								</Button>
							</header>
							<div ref={filtersScrollRef} className="gx-sat-scroll">
								{catalog && (
									<div ref={catalogCountRef} tabIndex={-1} className="gx-sat-total">
										<IconFor name="satellite" size={16} />
										{visibleCount.toLocaleString("en-US")} Total Satellites
									</div>
								)}
								{!catalog && !failure && (
									<output className="gx-sat-total">
										<Spinner size={16} aria-hidden="true" /> Loading catalog…
									</output>
								)}
								{failure && (
									<>
										<p role="alert">{failure}</p>
										<Button
											text="Retry"
											ref={catalogRetryButton}
											onClick={(event) => {
												restoreCatalogFocus.current = document.activeElement === event.currentTarget;
												setFailure("");
												setCatalogAttempt((attempt) => attempt + 1);
											}}
										/>
									</>
								)}
								{catalog && !sats.length && <output>No satellites in the catalog.</output>}
								{catalog && sats.length > 0 && visibleCount === 0 && (
									<>
										<output>No satellites match the filters.</output>
										<Button text="Clear filters" onClick={(event) => {
											if (document.activeElement === event.currentTarget) catalogCountRef.current?.focus();
											setFilters(emptyFilters());
										}} />
									</>
								)}
								{catalog && sats.length > 0 &&
									sections.map(([section, label]) => (
										<FacetSection key={section} title={label} rows={counts[section]} selected={filters[section]} colors={section === "type" ? extraColors : undefined} onToggle={(v) => toggle(section, v)} />
									))}
								{catalog && sats.some((sat) => sat.launched !== undefined) && (
									<section className="gx-sat-section">
										<header>
											<h3>Launched</h3>
										</header>
										<div className="gx-sat-slider">
											{years[0] !== years[1] && <RangeSlider min={years[0]} max={years[1]} stepSize={1} labelRenderer={false} value={filters.launched ?? years} onChange={(v) => setFilters((f) => ({ ...f, launched: v as [number, number] }))} />}
											<div className="gx-sat-years">
												<span>{years[0] === years[1] ? years[0] : (filters.launched ?? years)[0]}</span>
												{years[0] !== years[1] && <span>{(filters.launched ?? years)[1]}</span>}
											</div>
										</div>
									</section>
								)}
								{catalog && sats.length > 0 && <FacetSection title="Orbit" rows={counts.orbit} selected={filters.orbit} onToggle={(v) => toggle("orbit", v)} format={(v) => orbitLabels[v] ?? v} />}
							</div>
							{!readOnly && <Button intent="primary" className="gx-sat-params" endIcon="arrow-right" text="Open Simulation Parameters" onClick={() => setParamsOpen(true)} />}
						</aside>
					)}
					{panel === "passes" && !readOnly && (
						<aside className="gx-sat-panel" aria-label="Pass planner">
							<header className="gx-sat-head">
								<IconFor name="path-search" size={16} />
								<span>Pass Planner</span>
								<Button variant="minimal" className="gx-sat-collapse" aria-label="Close panel" onClick={closePanel}>
									<IconFor name="chevron-left" size={16} />
								</Button>
							</header>
							<div className="gx-sat-scroll gx-sat-form">
								<Button ref={pickButton} icon="locate" text={planner.picking ? "Click a point on the globe" : planner.lat === undefined ? "Pick a point on the globe" : "Pick another point"} active={planner.picking} aria-pressed={planner.picking} onClick={() => setPlanner((p) => ({ ...p, picking: !p.picking }))} fill />
								<div className="gx-sat-pair">
									<FormGroup label="Latitude">
										<CoordInput label="Latitude" value={planner.lat} limit={90} onChange={(lat) => updatePlanner({ lat })} />
									</FormGroup>
									<FormGroup label="Longitude">
										<CoordInput label="Longitude" value={planner.lon} limit={180} onChange={(lon) => updatePlanner({ lon })} />
									</FormGroup>
								</div>
								<FormGroup label="Area radius (km)">
									<BoundedInput label="Area radius (km)" value={planner.km} min={10} max={3000} fallback={500} onChange={(km) => updatePlanner({ km })} />
								</FormGroup>
								<FormGroup label="Sensor types required" helperText={planner.sensors.length ? undefined : "Any imaging sensor"}>
									<fieldset className="gx-sat-sensors" aria-label="Sensor types required" style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
										{sensorTypes.map((t) => (
											<Button key={t} small text={t} active={planner.sensors.includes(t)} aria-pressed={planner.sensors.includes(t)} onClick={() => updatePlanner({ sensors: planner.sensors.includes(t) ? planner.sensors.filter((x) => x !== t) : [...planner.sensors, t] })} />
										))}
									</fieldset>
								</FormGroup>
								<div className="gx-sat-pair">
									<FormGroup label="Window (hours)">
										<BoundedInput label="Window (hours)" value={planner.hours} min={1} max={72} fallback={12} onChange={(hours) => updatePlanner({ hours })} />
									</FormGroup>
									<FormGroup label="Minimum elevation (°)">
										<BoundedInput label="Minimum elevation (°)" value={planner.minElevation} min={0} max={89} fallback={10} onChange={(minElevation) => updatePlanner({ minElevation })} />
									</FormGroup>
								</div>
								<Button
									intent="primary"
									ref={findPassesButton}
									text={findPassesLabel}
									aria-label={findPassesLabel}
									loading={planner.running}
									disabled={planner.lat === undefined || planner.lon === undefined}
									onClick={(event) => {
										restorePassFocus.current = document.activeElement === event.currentTarget;
										runPasses();
									}}
									fill
								/>
								{planner.running && <output className="gx-sat-note">Calculating collection windows…</output>}
								{planner.failed && (
									<p className="gx-sat-note" role="alert">
										Could not compute collection windows.
									</p>
								)}
								{planner.passes && (
									<Menu className="gx-sat-passes" aria-label="Collection windows">
										<li role="none" className="gx-sat-passes-head">
											<output>{planner.total ? `Next collection windows: ${planner.total.toLocaleString("en-US")}` : "No collection windows in this window"}</output>
										</li>
										{planner.passes.map((p) => {
											const s = sats[indexOf.get(p.id) ?? -1];
											return (
												<MenuItem
													key={`${p.id}-${p.start}`}
													className="gx-sat-pass"
													active={passOn(p.id, p.start)}
													aria-current={passOn(p.id, p.start) || undefined}
													multiline
													text={
														<>
															<span className="gx-sat-pass-name" title={s?.name ?? String(p.id)}>{s?.name ?? p.id}</span>
															<span className="gx-sat-pass-meta">
																{s?.sensor}{s?.resolution !== undefined && ` ${s.resolution} m`}
															</span>
															<span className="gx-sat-pass-time">
																{new Date(p.start).toISOString().slice(5, 10)} {utc(p.start)}–{utc(p.end)}Z
															</span>
														</>
													}
													label={`${p.elevation.toFixed(0)}°`}
													onClick={() => {
														setFeature(undefined);
														setSelected(p.id);
														setSelectedPass({ id: p.id, start: p.start });
														setTime(p.peak, { playing: false });
													}}
												/>
											);
										})}
									</Menu>
								)}
							</div>
						</aside>
					)}
					{panel === "layers" && (
						<aside className="gx-sat-panel" aria-label="Layers">
							<header className="gx-sat-head">
								<IconFor name="layers" size={16} />
								<span>Layers</span>
								<Button variant="minimal" className="gx-sat-collapse" aria-label="Close panel" onClick={closePanel}>
									<IconFor name="chevron-left" size={16} />
								</Button>
							</header>
							<div className="gx-sat-scroll gx-sat-form">
								<Switch checked={showIss} label="ISS live track" onChange={(e) => setShowIss(e.currentTarget.checked)} />
								{activeSources.map((s) => {
									const d = live[s.id];
									return (
										<div key={s.id} className="gx-sat-layer">
											<i style={{ background: s.color }} />
											<span className="gx-sat-label" title={s.name}><span className="gx-sat-label-text">{s.name}</span></span>
											<span className="gx-sat-count">{!d || (d.loading && !d.fetchedAt) ? "…" : d.error && !d.features?.length && !d.orbits?.length ? "failed" : (d.features?.length ?? d.orbits?.length ?? 0).toLocaleString("en-US")}</span>
											<Button variant="minimal" small icon="cross" aria-label={`Remove ${s.name}`} onClick={(event) => {
												if (document.activeElement === event.currentTarget) addLayerButton.current?.focus();
												setLayerIds((ids) => ids.filter((x) => x !== s.id));
											}} />
										</div>
									);
								})}
								{!activeSources.length && <p className="gx-sat-note">No additional layers.</p>}
								{layerFailed && (
									<>
										<p className="gx-sat-note" role="alert">{activeSources.map((s) => live[s.id]?.error && `${s.name}: ${live[s.id]?.error}`).filter(Boolean).join(". ")}</p>
										<Button small icon="refresh" text="Retry layers" ref={layerRetryButton} disabled={layerLoading} onClick={(event) => {
											restoreLayerRetryFocus.current = document.activeElement === event.currentTarget;
											setLayerRetry((value) => value + 1);
										}} />
									</>
								)}
								<AddLayerMenu
									canCreate={!readOnly}
									menuClassName="gx-sat-add-menu"
									dialogClassName="gx-sat-source"
									returnFocusOnClose
									sources={sources}
									active={layerIds}
									filter={(s: LiveSource) => s.kind !== "orbits"}
									onToggle={(s) => setLayerIds((ids) => (ids.includes(s.id) ? ids.filter((x) => x !== s.id) : [...ids, s.id]))}
									onCreated={(id) => {
										reload();
										setLayerIds((ids) => [...ids, id]);
									}}
									button={<Button ref={addLayerButton} icon="add" text="Add layer" fill />}
								/>
							</div>
						</aside>
					)}
					<section className={`gx-sat-stage${planner.picking ? " gx-picking" : ""}`}>
						<canvas ref={canvasRef} className="gx-sat-canvas" onContextMenu={onContextMenu} onDoubleClick={onDoubleClick} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={(e) => { if (drag.current?.id === e.pointerId) drag.current = undefined; }} onWheel={onWheel} aria-label="Satellite globe" />
						{sel && (
							<Card compact elevation={Elevation.TWO} className="gx-sat-card" role="region" aria-label={sel.name}>
								<header>
									<IconFor name="satellite" size={16} color={typeColors[sel.type] ?? extraColors[sel.type] ?? "#8F99A8"} />
									<h2 title={sel.name}>{sel.name}</h2>
									<Button
										variant="minimal"
										small
										icon="cross"
										aria-label="Close details"
										onClick={(event) => {
											const keyboard = document.activeElement === event.currentTarget;
											const { id, name } = sel;
											setSelected(undefined);
											if (keyboard) requestAnimationFrame(() => afterCardClose(id, name));
										}}
									/>
								</header>
								<dl>
									<dt>NORAD id</dt>
									<dd>{sel.id}</dd>
									<dt>Type</dt>
									<dd>{sel.type}</dd>
									<dt>Operator</dt>
									<dd>{sel.operator ?? sel.country}</dd>
									<dt>Country</dt>
									<dd>{sel.country}</dd>
									{sel.launched && (
										<>
											<dt>Launched</dt>
											<dd>{sel.launched}</dd>
										</>
									)}
									<dt>Orbit</dt>
									<dd>{orbitLabels[sel.orbit] ?? sel.orbit}</dd>
									<dt>Altitude</dt>
									<dd>{altitude === undefined ? "…" : `${Math.round(altitude).toLocaleString("en-US")} km`}</dd>
									{subPoint && (
										<>
											<dt>Over</dt>
											<dd>
												{subPoint[0].toFixed(2)}°, {subPoint[1].toFixed(2)}°
											</dd>
										</>
									)}
									<dt>Perigee, apogee</dt>
									<dd>
										{sel.perigee.toLocaleString("en-US")} km, {sel.apogee.toLocaleString("en-US")} km
									</dd>
									<dt>Period</dt>
									<dd>{sel.period} min</dd>
									{sel.sensor && (
										<>
											<dt>Sensor</dt>
											<dd>
												{sel.sensor}{sel.resolution !== undefined && `, ${sel.resolution} m`}
											</dd>
										</>
									)}
								</dl>
								<footer className="gx-sat-card-actions">
									<Button small icon="locate" text="Center on globe" disabled={!positioned} onClick={() => centerOn(sel.id)} />
									<Button small icon="following" disabled={!positioned && following !== sel.id} active={following === sel.id} text={following === sel.id ? "Stop following" : "Follow"} onClick={() => follow(following === sel.id ? undefined : sel.id)} />
								</footer>
							</Card>
						)}
						{feature && (
							<Card compact elevation={Elevation.TWO} className="gx-sat-card" role="region" aria-label={feature.name}>
								<header>
									<IconFor name={(feature.icon || "airplane") as IconName} size={16} color={feature.color} />
									<h2 title={feature.name}>{feature.name}</h2>
									<Button
										variant="minimal"
										small
										icon="cross"
										aria-label="Close details"
										onClick={(event) => {
											const keyboard = document.activeElement === event.currentTarget;
											setFeature(undefined);
											if (keyboard) requestAnimationFrame(() => afterCardClose());
										}}
									/>
								</header>
								<dl>
									<dt>Source</dt>
									<dd>{feature.source}</dd>
									{Object.entries(feature.props)
										.slice(0, 12)
										.map(([k, v]) => (
											<div key={k} className="gx-sat-kv">
												<dt>{k}</dt>
												<dd>{String(v ?? "")}</dd>
											</div>
										))}
								</dl>
								{!Object.keys(feature.props).length && <p className="gx-sat-note">This object has no properties.</p>}
							</Card>
						)}
						<div className="gx-sat-tools">
							<AddLayerMenu
								canCreate={!readOnly}
								menuClassName="gx-sat-add-menu"
								dialogClassName="gx-sat-source"
								returnFocusOnClose
								sources={sources}
								active={layerIds}
								filter={(s: LiveSource) => s.kind !== "orbits"}
								onToggle={(s) => setLayerIds((ids) => (ids.includes(s.id) ? ids.filter((x) => x !== s.id) : [...ids, s.id]))}
								onCreated={(id) => {
									reload();
									setLayerIds((ids) => [...ids, id]);
								}}
								button={<Button icon="layers" aria-label="Add layer" title="Add layer" />}
							/>
						</div>
						<ContextMenuPopover
							isOpen={!!globeMenu}
							isDarkTheme
							popoverClassName="gx-sat-context-menu"
							targetOffset={globeMenu}
							onClose={() => setGlobeMenu(undefined)}
							content={
								<Menu
									className="gx-sat-menu"
									onKeyDown={(event) => {
										if (event.key !== "Tab") return;
										const items = [...event.currentTarget.querySelectorAll<HTMLElement>('a.bp6-menu-item:not(.bp6-disabled), button.bp6-menu-item:not(.bp6-disabled)')];
										const edge = event.shiftKey ? items[0] : items[items.length - 1];
										if (edge && event.target === edge) setGlobeMenu(undefined);
									}}
								>
									{globeMenu?.sat !== undefined && (
										<>
											<MenuItem
												icon="satellite"
												text={showSatelliteLabel}
												htmlTitle={showSatelliteLabel}
												onClick={() => {
													setFeature(undefined);
													setSelectedPass(undefined);
													setSelected(globeMenu.sat);
													setGlobeMenu(undefined);
												}}
											/>
											<MenuDivider />
										</>
									)}
									{!readOnly && (
										<>
											<MenuItem
												icon="locate"
												text="Plan passes over this point"
												disabled={!globeMenu?.ground}
												onClick={() => {
													const ground = globeMenu?.ground;
													setGlobeMenu(undefined);
													if (!ground) return;
													setPanel("passes");
													runPasses({ lat: ground[0], lon: ground[1] });
												}}
											/>
											<MenuItem
												icon="map-marker"
												text="Set as planner point"
												disabled={!globeMenu?.ground}
												onClick={() => {
													const ground = globeMenu?.ground;
													setGlobeMenu(undefined);
													if (!ground) return;
													setPanel("passes");
													updatePlanner({ lat: ground[0], lon: ground[1], picking: false });
												}}
											/>
											<MenuDivider />
										</>
									)}
									{selected !== undefined && (
										<MenuItem
											icon="locate"
											text="Center on selected satellite"
											onClick={() => {
												setGlobeMenu(undefined);
												centerOn(selected);
											}}
										/>
									)}
									<MenuItem
										icon={clock.playing ? "pause" : "play"}
										text={clock.playing ? "Pause simulation" : "Play simulation"}
										label="Space"
										aria-keyshortcuts="Space"
										onClick={() => {
											setGlobeMenu(undefined);
											setTime(simNow(), { playing: !sim.current.playing });
										}}
									/>
									<MenuItem
										icon="step-forward"
										text="Go live"
										label="L"
										aria-keyshortcuts="L"
										onClick={() => {
											setGlobeMenu(undefined);
											setTime(Date.now(), { speed: 1, playing: true });
										}}
									/>
								</Menu>
							}
						/>
					</section>
				</div>
				<footer className="gx-sat-timeline">
					<div className="gx-sat-tl-row">
						<Button variant="minimal" className="gx-sat-tl-window" onClick={() => setWindowHours(windows[(windows.indexOf(windowHours) + 1) % windows.length])} aria-label={`Change timeline window, ${windowHours}h`}>
							<IconFor name="arrows-horizontal" size={14} />
							{windowHours}h
						</Button>
						<span className="gx-sat-tl-spacer" />
						<span className="gx-sat-tl-time">
							<b>{date.toLocaleString("en-US", { month: "short", timeZone: "UTC" }).toUpperCase()}</b> {String(date.getUTCDate()).padStart(2, "0")} {date.getUTCFullYear()} {date.toISOString().slice(11, 19)}
							<span className="gx-sat-tl-z">Z</span>
						</span>
						<Button variant="minimal" className="gx-sat-tl-btn" aria-label={clock.playing ? "Pause" : "Play"} aria-keyshortcuts="Space" onClick={() => setTime(simNow(), { playing: !sim.current.playing })}>
							<IconFor name={clock.playing ? "pause" : "play"} size={14} />
						</Button>
						<Button variant="minimal" className="gx-sat-tl-btn" aria-label="Change speed" aria-keyshortcuts="ArrowUp ArrowDown" onClick={() => setTime(simNow(), { speed: speeds[(speeds.indexOf(sim.current.speed) + 1) % speeds.length] })}>
							{clock.speed}x
						</Button>
						<Button variant="minimal" className="gx-sat-tl-btn" aria-keyshortcuts="L" onClick={() => setTime(Date.now(), { speed: 1, playing: true })}>
							<IconFor name="step-forward" size={14} />
							Go Live
						</Button>
						<span className="gx-sat-tl-spacer" />
					</div>
					<div
						ref={rulerRef}
						className="gx-sat-tl-ruler"
						role="slider"
						tabIndex={0}
						aria-label="Simulation time"
						aria-valuemin={windowStart}
						aria-valuemax={windowStart + windowMs}
						aria-valuenow={clock.time}
						aria-valuetext={`${date.toISOString().slice(0, 19)}Z`}
						onPointerDown={(e) => {
							if (e.button !== 0 || !e.isPrimary) return;
							const rect = e.currentTarget.getBoundingClientRect();
							if (!rect.width) return;
							e.currentTarget.focus();
							e.currentTarget.setPointerCapture(e.pointerId);
							scrub.current = { id: e.pointerId, start: windowStart };
							setTime(windowStart + Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * windowMs);
						}}
						onPointerMove={(e) => {
							const at = scrub.current;
							if (!at || at.id !== e.pointerId) return;
							if (!(e.buttons & 1)) {
								scrub.current = undefined;
								return;
							}
							const rect = e.currentTarget.getBoundingClientRect();
							if (!rect.width) return;
							setTime(at.start + Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * windowMs);
						}}
						onPointerUp={(e) => {
							if (scrub.current?.id === e.pointerId) scrub.current = undefined;
						}}
						onPointerCancel={(e) => {
							if (scrub.current?.id === e.pointerId) scrub.current = undefined;
						}}
						onKeyDown={(e) => {
							if (e.currentTarget !== e.target || e.defaultPrevented || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey) return;
							if (e.repeat && timeCommand(e.key, e.shiftKey)?.kind === "play") {
								e.preventDefault();
								return;
							}
							if (stepTime(e.key, e.shiftKey)) e.preventDefault();
						}}
					>
						{bars.map((bar) => (
							<button
								type="button"
								key={`${bar.id}-${bar.start}`}
								className={`gx-sat-tl-pass${passOn(bar.id, bar.start) ? " gx-on" : ""}`}
								data-sat={bar.id}
								style={{ left: `${bar.left}%`, width: `${bar.width}%` }}
								aria-label={`Collection window for ${sats[indexOf.get(bar.id) ?? -1]?.name ?? bar.id} at ${utc(bar.peak)}Z`}
								title={`${sats[indexOf.get(bar.id) ?? -1]?.name ?? bar.id}, peak ${utc(bar.peak)}Z`}
								aria-pressed={passOn(bar.id, bar.start)}
								onPointerDown={(e) => e.stopPropagation()}
								onClick={() => {
									setFeature(undefined);
									setSelected(bar.id);
									setSelectedPass({ id: bar.id, start: bar.start });
									setTime(bar.peak, { playing: false });
								}}
							/>
						))}
						{ticks.map((t) => (
							<span key={t} className="gx-sat-tl-tick" style={{ left: `${((t - windowStart) / windowMs) * 100}%` }}>
								{utc(t)}
							</span>
						))}
						<span className="gx-sat-tl-needle" style={{ left: `${((clock.time - windowStart) / windowMs) * 100}%` }} />
					</div>
				</footer>
			</div>
			<Dialog className="gx-sat-parameters" isOpen={paramsOpen && !readOnly} onClose={closeParameters} title="Simulation parameters" icon="settings" canEscapeKeyClose={!saving} canOutsideClickClose={!saving} isCloseButtonShown={!saving}>
				<DialogBody aria-busy={saving}>
					<FormGroup label="Name">
						<InputGroup aria-label="Name" disabled={saving} value={title} onValueChange={setTitle} />
					</FormGroup>
					<FormGroup label="Simulation time (UTC)">
						<InputGroup
							type="datetime-local"
							aria-label="Simulation time (UTC)"
							disabled={saving}
							inputRef={timeInput}
							min="1957-10-04T00:00"
							max="2100-01-01T00:00"
							onFocus={(e) => {
								e.currentTarget.removeAttribute("max");
							}}
							onBlur={(e) => {
								e.currentTarget.max = "2100-01-01T00:00";
								e.currentTarget.value = new Date(simNow()).toISOString().slice(0, 16);
							}}
							onChange={(e) => {
								const value = e.currentTarget.value;
								const t = Date.parse(`${value}${value.length === 16 ? ":00" : ""}Z`);
								if (!Number.isNaN(t) && t >= MIN_SIM_TIME && t <= MAX_SIM_TIME) setTime(t);
							}}
						/>
					</FormGroup>
					<FormGroup label="Speed">
						<HTMLSelect aria-label="Speed" fill disabled={saving} value={clock.speed} onChange={(e) => setTime(simNow(), { speed: Number(e.currentTarget.value) })} options={speeds.map((s) => ({ value: s, label: `${s}x` }))} />
					</FormGroup>
					<FormGroup label="Point size">
						<NumericInput
							aria-label="Point size"
							fill
							disabled={saving}
							min={1}
							max={10}
							stepSize={0.5}
							value={pointSizeDraft ?? pointSize}
							onFocus={() => setPointSizeDraft(String(pointSize))}
							onBlur={() => setPointSizeDraft(undefined)}
							onValueChange={(n, text) => {
								setPointSizeDraft(text);
								if (!Number.isNaN(n) && n > 0) setPointSize(Math.max(1, Math.min(10, n)));
							}}
						/>
					</FormGroup>
					<Switch disabled={saving} checked={showIss} label="ISS live track" onChange={(e) => setShowIss(e.currentTarget.checked)} />
					<p className="gx-sat-note">
						{catalog?.refreshedAt ? `Elements from CelesTrak, refreshed ${new Date(catalog.refreshedAt).toISOString().slice(0, 16).replace("T", " ")}Z.` : "Elements from CelesTrak."}
					</p>
					{saving && <output className="gx-sat-note">Saving the simulation…</output>}
					{saveFailure && <p role="alert">{saveFailure}</p>}
				</DialogBody>
				<DialogFooter
					actions={
						<>
							<Button text="Reset filters" disabled={saving || !anyFilter} onClick={(event) => {
								if (document.activeElement === event.currentTarget) saveButtonRef.current?.focus();
								setFilters(emptyFilters());
							}} />
							<Button
								intent="primary"
								icon="floppy-disk"
								ref={saveButtonRef}
								aria-label={saveFailure ? "Retry save" : file ? "Save" : "Save as file"}
								text={saveFailure ? "Retry save" : file ? "Save" : "Save as file"}
								loading={saving}
								onClick={() => {
									void save().then((saved) => {
										if (saved) setParamsOpen(false);
									});
								}}
							/>
						</>
					}
				/>
			</Dialog>
		</div>
	);
};
