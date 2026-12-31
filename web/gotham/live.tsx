import { Button, ButtonGroup, Checkbox, Dialog, DialogBody, DialogFooter, FormGroup, HTMLSelect, InputGroup, Menu, MenuDivider, MenuItem, Popover } from "@blueprintjs/core";
import type { IconName } from "@blueprintjs/icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { eciToGeodetic, gstime, json2satrec, propagate } from "satellite.js";
import { saved } from "./api";
import { BoundedInput } from "./bounded-input";
import type { Projector } from "./map-view";
import { useMe } from "./ui";

export type LiveSource = { id: string; name: string; kind: "adsb" | "tle" | "geojson" | "csv" | "orbits"; url?: string; refreshSeconds: number; color: string; icon: string; builtin: boolean; group?: string; area?: boolean; allowPrivate?: boolean };
export type Geometry = { type: string; coordinates: unknown };
export type LiveFeature = { id: string; name?: string; geometry: Geometry; alt?: number; track?: number; speed?: number; source: string; props?: Record<string, unknown> };
export type Omm = Record<string, string | number> & { OBJECT_NAME: string; NORAD_CAT_ID: number };
export type LiveData = { id: string; kind: string; features?: LiveFeature[]; orbits?: Omm[]; fetchedAt: string; error?: string; stale?: boolean; loading?: boolean };
export type Area = { lat: number; lon: number; km: number };

export const listSources = () =>
	fetch("/gotham/api/live/sources", { credentials: "same-origin" })
		.then((r) => (r.ok ? r.json() : { data: [] }))
		.then((r: { data: LiveSource[] }) => r.data);

export const sourceData = (id: string, area?: Area) => {
	const q = area ? `?lat=${area.lat.toFixed(2)}&lon=${area.lon.toFixed(2)}&km=${Math.round(area.km)}` : "";
	return fetch(`/gotham/api/live/sources/${encodeURIComponent(id)}/data${q}`, { credentials: "same-origin" }).then(async (r): Promise<LiveData> => {
		if (!r.ok) return { id, kind: "", fetchedAt: new Date().toISOString(), features: [], error: `${r.status}` };
		return r.json();
	});
};

export const useSources = () => {
	const [sources, setSources] = useState<LiveSource[]>([]);
	const reload = useCallback(() => {
		listSources()
			.then(setSources)
			.catch(() => setSources([]));
	}, []);
	useEffect(() => reload(), [reload]);
	return { sources, reload };
};

export const useLiveData = (active: LiveSource[], area: Area, retry = 0) => {
	const [data, setData] = useState<Record<string, LiveData>>({});
	const areaRef = useRef(area);
	areaRef.current = area;
	const activeRef = useRef(active);
	activeRef.current = active;
	const key = active.length ? JSON.stringify([retry, active.map((s) => s.id)]) : "";
	useEffect(() => {
		const timers = new Map<string, ReturnType<typeof setTimeout>>();
		let alive = true;
		if (!key) return;
		for (const source of activeRef.current) {
			const load = () => {
				if (!alive) return;
				setData((all) => ({ ...all, [source.id]: { ...(all[source.id] ?? { id: source.id, kind: source.kind, fetchedAt: "" }), loading: true } }));
				return sourceData(source.id, source.area ? areaRef.current : undefined)
					.then((d) => alive && setData((all) => ({ ...all, [source.id]: d.error && !d.features?.length && !d.orbits?.length && all[source.id]?.fetchedAt ? { ...all[source.id], error: d.error, stale: true, loading: false } : { ...d, loading: false } })))
					.catch(() => alive && setData((all) => ({ ...all, [source.id]: { ...(all[source.id] ?? { id: source.id, kind: source.kind, fetchedAt: new Date().toISOString() }), stale: true, loading: false, error: "Could not refresh the layer." } })))
					.finally(() => {
						if (alive) timers.set(source.id, setTimeout(load, Math.max(10, source.refreshSeconds) * 1000));
					});
			};
			load();
		}
		return () => {
			alive = false;
			for (const t of timers.values()) clearTimeout(t);
		};
	}, [key]);
	return data;
};

const kinds = [
	["adsb", "ADS-B aircraft.json"],
	["tle", "TLE or OMM"],
	["geojson", "GeoJSON"],
	["csv", "CSV with lat and lon"],
] as const;

const SourceDialog = ({ open, onClose, onCreated, className, onClosed }: { open: boolean; onClose: () => void; onCreated: (id: string) => void; className?: string; onClosed?: () => void }) => {
	const me = useMe();
	const [form, setForm] = useState({ title: "", kind: "geojson", url: "", refreshSeconds: 60, color: "#4C90F0", icon: "layer", allowPrivate: false });
	const [failure, setFailure] = useState("");
	const [busy, setBusy] = useState(false);
	const busyRef = useRef(false);
	const submitButtonRef = useRef<HTMLButtonElement>(null);
	const nameInput = useRef<HTMLInputElement>(null);
	const restoreSubmitFocus = useRef(false);
	useEffect(() => {
		if (!busy) return;
		const cancelRestore = () => { restoreSubmitFocus.current = false; };
		document.addEventListener("pointerdown", cancelRestore, true);
		return () => document.removeEventListener("pointerdown", cancelRestore, true);
	}, [busy]);
	useEffect(() => {
		if (!open) {
			setFailure("");
			restoreSubmitFocus.current = false;
			return;
		}
		if (busy || !failure || !restoreSubmitFocus.current) return;
		restoreSubmitFocus.current = false;
		const active = document.activeElement;
		if (active === document.body || active?.classList.contains("bp6-overlay-start-focus-trap")) submitButtonRef.current?.focus();
	}, [open, busy, failure]);
	const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
	const submit = async () => {
		if (busyRef.current) return;
		busyRef.current = true;
		restoreSubmitFocus.current = document.activeElement === submitButtonRef.current;
		setBusy(true);
		setFailure("");
		try {
			const created = await saved.create("sources", { ...form, title: form.title || "Untitled source" });
			onCreated(String(created.rid ?? created.id));
			onClose();
		} catch {
			setFailure("Could not add the source.");
		} finally {
			busyRef.current = false;
			setBusy(false);
		}
	};
	const submitLabel = failure ? "Retry add source" : "Add source";
	return (
		<Dialog
			className={className}
			isOpen={open}
			onClose={onClose}
			onClosed={onClosed}
			onOpened={() => {
				const active = document.activeElement;
				if (active && active !== document.body && !active.classList.contains("bp6-overlay-start-focus-trap")) return;
				nameInput.current?.focus();
			}}
			title="Add a live source" icon="feed" canEscapeKeyClose={!busy} canOutsideClickClose={!busy} isCloseButtonShown={!busy}>
			<DialogBody aria-busy={busy}>
				<FormGroup label="Name">
					<InputGroup inputRef={nameInput} aria-label="Name" disabled={busy} value={form.title} onValueChange={(title) => set({ title })} placeholder="My receiver" />
				</FormGroup>
				<FormGroup label="Kind">
					<HTMLSelect aria-label="Kind" fill disabled={busy} value={form.kind} onChange={(e) => set({ kind: e.currentTarget.value })} options={kinds.map(([value, label]) => ({ value, label }))} />
				</FormGroup>
				<FormGroup label="URL" helperText="Fetched by the server, never by your browser.">
					<InputGroup aria-label="URL" disabled={busy} value={form.url} onValueChange={(url) => set({ url })} placeholder="https://" />
				</FormGroup>
				<FormGroup label="Refresh every (seconds)">
					<BoundedInput label="Refresh every (seconds)" disabled={busy} min={10} max={86400} fallback={60} value={form.refreshSeconds} onChange={(refreshSeconds) => set({ refreshSeconds })} />
				</FormGroup>
				<FormGroup label="Color">
					<ButtonGroup>
						{["#4C90F0", "#32A467", "#EC9A3C", "#E76A6E", "#BD6BBD", "#68C1EE", "#D1980B", "#8F99A8"].map((c) => (
							<Button key={c} aria-label={c} aria-pressed={form.color.toUpperCase() === c} disabled={busy} active={form.color.toUpperCase() === c} onClick={() => set({ color: c })} icon={<span className="gx-swatch" style={{ background: c }} />} />
						))}
					</ButtonGroup>
				</FormGroup>
				<FormGroup label="Icon">
					<HTMLSelect aria-label="Icon" fill disabled={busy} value={form.icon} onChange={(e) => set({ icon: e.currentTarget.value })} options={["layer", "airplane", "satellite", "map-marker", "feed", "flag", "cell-tower", "ship"]} />
				</FormGroup>
				{me?.isAdmin && <Checkbox disabled={busy} checked={form.allowPrivate} onChange={(e) => set({ allowPrivate: e.currentTarget.checked })} label="Allow a LAN or loopback address" />}
				{busy && <output className="gx-sat-note">Adding the source…</output>}
				{failure && <p role="alert">{failure}</p>}
			</DialogBody>
			<DialogFooter actions={<Button ref={submitButtonRef} intent="primary" aria-label={submitLabel} text={submitLabel} loading={busy} disabled={!form.url} onClick={submit} />} />
		</Dialog>
	);
};

export const AddLayerMenu = ({ sources, active, onToggle, onCreated, filter, button, returnFocusOnClose, menuClassName, dialogClassName, canCreate = true }: { sources: LiveSource[]; active: string[]; onToggle: (source: LiveSource) => void; onCreated: (id: string) => void; filter?: (s: LiveSource) => boolean; button?: React.ReactNode; returnFocusOnClose?: boolean; menuClassName?: string; dialogClassName?: string; canCreate?: boolean }) => {
	const [dialog, setDialog] = useState(false);
	const popoverRef = useRef<Popover>(null);
	const outsideFocus = useRef<HTMLElement>();
	const latestFocus = useRef<HTMLElement>();
	const trackFocus = useCallback((event: FocusEvent) => {
		if (!(event.target instanceof HTMLElement) || event.target === outsideFocus.current || popoverRef.current?.targetRef.current?.contains(event.target)) return;
		latestFocus.current = event.target;
	}, []);
	useEffect(() => () => document.removeEventListener("focusin", trackFocus, true), [trackFocus]);
	const shown = sources.filter((s) => !filter || filter(s));
	const item = (s: LiveSource) => <MenuItem key={s.id} icon={s.icon as IconName} text={s.name} title={menuClassName ? s.name : undefined} roleStructure="listoption" selected={active.includes(s.id)} shouldDismissPopover={false} onClick={() => onToggle(s)} />;
	return (
		<>
			<Popover
				ref={popoverRef}
				placement="bottom-end"
				modifiers={menuClassName ? { preventOverflow: { options: { altAxis: true, padding: 8 } } } : undefined}
				shouldReturnFocusOnClose={returnFocusOnClose && !dialog}
				onClose={(event) => {
					const target = event?.target;
					outsideFocus.current = returnFocusOnClose && event?.type === "mousedown" && target instanceof Element ? target.closest<HTMLElement>('button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])') ?? undefined : undefined;
					latestFocus.current = undefined;
					if (outsideFocus.current) document.addEventListener("focusin", trackFocus, true);
				}}
				onClosed={() => {
					document.removeEventListener("focusin", trackFocus, true);
					const focus = latestFocus.current ?? outsideFocus.current;
					if (focus?.isConnected) focus.focus();
					outsideFocus.current = undefined;
					latestFocus.current = undefined;
				}}
				content={
					<Menu className={menuClassName}>
						{shown.some((s) => s.builtin) && <MenuDivider title="Built-in" />}
						{shown.filter((s) => s.builtin).map(item)}
						{!shown.length && <MenuItem disabled text="No sources available" />}
						{shown.some((s) => !s.builtin) && <MenuDivider title="Saved" />}
						{shown.filter((s) => !s.builtin).map(item)}
						{canCreate && (
							<>
								<MenuDivider />
								<MenuItem icon="add" text="Add a custom source…" onClick={() => setDialog(true)} />
							</>
						)}
					</Menu>
				}
			>
				{button ?? <Button icon="add" text="Add layer" variant="minimal" />}
			</Popover>
			<SourceDialog
				className={dialogClassName}
				open={dialog}
				onClose={() => setDialog(false)}
				onCreated={onCreated}
				onClosed={() => {
					if (!returnFocusOnClose) return;
					const restore = () => {
						const active = document.activeElement;
						if (active && active !== document.body && active.isConnected && !active.closest(".bp6-overlay")) return;
						popoverRef.current?.targetRef.current?.querySelector<HTMLElement>("button, [tabindex]")?.focus();
					};
					restore();
					requestAnimationFrame(restore);
				}}
			/>
		</>
	);
};

const ORBIT_CAP = 2000;

export const orbitPoints = (orbits: Omm[], time: number) => {
	const date = new Date(time);
	const g = gstime(date);
	const out: { id: string; name: string; lon: number; lat: number; alt: number }[] = [];
	for (const o of orbits.slice(0, ORBIT_CAP)) {
		try {
			const state = propagate(json2satrec(o as unknown as Parameters<typeof json2satrec>[0]), date);
			const p = state?.position;
			if (!p || typeof p === "boolean") continue;
			const geo = eciToGeodetic(p, g);
			out.push({ id: String(o.NORAD_CAT_ID), name: String(o.OBJECT_NAME), lon: (geo.longitude * 180) / Math.PI, lat: (geo.latitude * 180) / Math.PI, alt: geo.height });
		} catch {}
	}
	return out;
};

const pathOf = (p: Projector, coords: [number, number][], close: boolean) => {
	const pts = coords.map(([lon, lat]) => p.project(lon, lat));
	if (pts.some(([x]) => Number.isNaN(x))) return undefined;
	return `M${pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join("L")}${close ? "Z" : ""}`;
};

export type LivePick = { id: string; name: string; props: Record<string, unknown>; sourceId: string; source: string; lon: number; lat: number };
export type LiveHit = (p: Projector, lonLat: [number, number]) => LivePick | undefined;

export const LiveOverlay = ({ p, sources, data, time, hitRef }: { p: Projector; sources: LiveSource[]; data: Record<string, LiveData>; time: number; hitRef: { current?: LiveHit } }) => {
	const slot = Math.floor(time / 2000) * 2000;
	const orbits = useMemo(() => Object.fromEntries(sources.filter((s) => data[s.id]?.orbits?.length).map((s) => [s.id, orbitPoints(data[s.id]?.orbits ?? [], slot)])), [sources, data, slot]);
	const inView = (x: number, y: number) => !Number.isNaN(x) && x > -10 && y > -10 && x < p.width + 10 && y < p.height + 10;
	hitRef.current = (proj, lonLat) => {
		const [cx, cy] = proj.project(...lonLat);
		let best: LivePick | undefined;
		let bestD = 64;
		const consider = (lon: number, lat: number, pick: () => LivePick) => {
			const [x, y] = proj.project(lon, lat);
			const d = (x - cx) ** 2 + (y - cy) ** 2;
			if (!Number.isNaN(d) && d < bestD) {
				bestD = d;
				best = pick();
			}
		};
		for (const s of sources) {
			for (const f of data[s.id]?.features ?? []) {
				if (f.geometry.type !== "Point") continue;
				const [lon, lat] = f.geometry.coordinates as [number, number];
				consider(lon, lat, () => ({ id: f.id, name: f.name ?? f.id, props: f.props ?? {}, sourceId: s.id, source: s.name, lon, lat }));
			}
			for (const o of orbits[s.id] ?? []) consider(o.lon, o.lat, () => ({ id: o.id, name: o.name, props: { norad: o.id, altitude_km: Math.round(o.alt) }, sourceId: s.id, source: s.name, lon: o.lon, lat: o.lat }));
		}
		return best;
	};
	return (
		<g className="gx-live-layer">
			{sources.map((s) => (
				<g key={s.id} style={{ color: s.color }}>
					{(data[s.id]?.features ?? []).map((f) => {
						const g = f.geometry;
						if (g.type === "Point") {
							const [x, y] = p.project(...(g.coordinates as [number, number]));
							if (!inView(x, y)) return null;
							return f.track !== undefined ? <path key={f.id} d="M0,-6L4,5L0,3L-4,5Z" transform={`translate(${x},${y}) rotate(${f.track})`} className="gx-live-point" /> : <circle key={f.id} cx={x} cy={y} r={4} className="gx-live-point" />;
						}
						const lines = g.type === "LineString" ? [g.coordinates] : g.type === "Polygon" || g.type === "MultiLineString" ? (g.coordinates as unknown[]) : g.type === "MultiPolygon" ? (g.coordinates as unknown[][]).flat() : [];
						const closed = g.type === "Polygon" || g.type === "MultiPolygon";
						return (lines as [number, number][][]).map((line) => {
							const d = pathOf(p, line, closed);
							return d ? <path key={`${f.id}-${d.length}-${d.slice(1, 24)}`} d={d} className={closed ? "gx-live-area" : "gx-live-line"} /> : null;
						});
					})}
					{(orbits[s.id] ?? []).map((o) => {
						const [x, y] = p.project(o.lon, o.lat);
						return inView(x, y) ? <circle key={o.id} cx={x} cy={y} r={3} className="gx-live-point" /> : null;
					})}
				</g>
			))}
		</g>
	);
};
