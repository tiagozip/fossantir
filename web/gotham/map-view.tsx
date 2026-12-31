import { type GeoJSONSource, Map as MlMap, setWorkerUrl, type StyleSpecification } from "maplibre-gl";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { type EarthStatus, earthLayer } from "./earth3d/layer";
import { fitFollowCamera, type SharedCamera, wrappedLongitude } from "./gaia-follow-camera";
import { assetBase } from "./public-mode";

export type View = { lon: number; lat: number; zoom: number };
export type Projector = {
	project: (lon: number, lat: number) => [number, number];
	unproject: (x: number, y: number) => [number, number];
	width: number;
	height: number;
	zoom: number;
	pitch: number;
};
export type EarthState = EarthStatus["state"];

const TILE = 256;
const EARTH_ZOOM = 12;
const EARTH_RANGE_KM = 30;
const DEG = Math.PI / 180;
const clampLat = (lat: number) => Math.max(-85, Math.min(85, lat));
const worldX = (lon: number, size: number) => ((lon + 180) / 360) * size;
const worldY = (lat: number, size: number) => {
	const r = clampLat(lat) * DEG;
	return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * size;
};

const km = (lon1: number, lat1: number, lon2: number, lat2: number) => {
	const a = Math.sin(((lat2 - lat1) * DEG) / 2) ** 2 + Math.cos(lat1 * DEG) * Math.cos(lat2 * DEG) * Math.sin(((lon2 - lon1) * DEG) / 2) ** 2;
	return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

export const projector = (view: View, width: number, height: number): Projector => {
	const size = TILE * 2 ** view.zoom;
	const cx = worldX(view.lon, size);
	const cy = worldY(view.lat, size);
	return {
		width,
		height,
		zoom: view.zoom,
		pitch: 0,
		project: (lon, lat) => [worldX(lon, size) - cx + width / 2, worldY(lat, size) - cy + height / 2],
		unproject: (x, y) => {
			const n = Math.PI - (2 * Math.PI * (y - height / 2 + cy)) / size;
			return [((x - width / 2 + cx) / size) * 360 - 180, Math.atan(Math.sinh(n)) / DEG];
		},
	};
};

const glProjector = (map: MlMap): Projector => {
	const { clientWidth: width, clientHeight: height } = map.getContainer();
	const zoom = map.getZoom();
	return {
		width,
		height,
		zoom: zoom + 1,
		pitch: map.getPitch(),
		project: (lon, lat) => {
			const pt = map.project([lon, lat]);
			const back = map.unproject(pt);
			if (km(back.lng, back.lat, lon, lat) > 50) return [Number.NaN, Number.NaN];
			return [pt.x, pt.y];
		},
		unproject: (x, y) => {
			const ll = map.unproject([x, y]);
			return [ll.lng, ll.lat];
		},
	};
};

const night = (time: number) => {
	const at = new Date(time);
	const hours = at.getUTCHours() + at.getUTCMinutes() / 60 + at.getUTCSeconds() / 3600;
	const day = (Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()) - Date.UTC(at.getUTCFullYear(), 0, 0)) / 86_400_000;
	const decl = -23.44 * Math.cos(((day + 10) / 365) * 2 * Math.PI);
	const tilt = Math.tan((Math.abs(decl) < 0.05 ? 0.05 : decl) * DEG);
	const sunLon = (12 - hours) * 15;
	const line = Array.from({ length: 361 }, (_, i) => [i - 180, Math.atan(-Math.cos((i - 180 - sunLon) * DEG) / tilt) / DEG]);
	const pole = decl > 0 ? -89.9 : 89.9;
	return {
		type: "FeatureCollection" as const,
		features: [{ type: "Feature" as const, properties: {}, geometry: { type: "Polygon" as const, coordinates: [[...line, [180, pole], [-180, pole], line[0]]] } }],
	};
};

const empty = { type: "FeatureCollection" as const, features: [] };

const baseLayer = { id: "base", type: "raster" as const, source: "base" };

const style = (tiles: string[], globe: boolean): StyleSpecification => ({
	version: 8,
	projection: { type: globe ? "globe" : "mercator" },
	sky: { "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 0, 1, 5, 1, 7, 0] },
	sources: {
		base: { type: "raster", tiles, tileSize: 256, maxzoom: 19 },
		night: { type: "geojson", data: empty },
	},
	layers: [
		{ id: "background", type: "background", paint: { "background-color": "#0e1013" } },
		baseLayer,
		{ id: "night", type: "fill", source: "night", paint: { "fill-color": "#000610", "fill-opacity": 0.5, "fill-antialias": false } },
	],
});

type Props = {
	view: View;
	onView: (view: View) => void;
	onDragStart?: () => void;
	onClick?: (lonLat: [number, number], p: Projector) => void;
	onDoubleClick?: (lonLat: [number, number], p: Projector) => boolean;
	onContextMenu?: (lonLat: [number, number], point: { x: number; y: number }, p: Projector) => boolean;
	followCamera?: SharedCamera;
	onCamera?: (camera: SharedCamera) => void;
	onCursorLeave?: () => void;
	onMove?:  (lonLat: [number, number]) => void;
	onBounds?: (bounds: { west: number; south: number; east: number; north: number }) => void;
	cursor?: string;
	tiles: string[];
	attribution?: string;
	globe?: boolean;
	shade?: boolean;
	time?: number;
	pitch?: number;
	earth?: boolean;
	earthRetry?: number;
	onEarth?: (state?: EarthState) => void;
	overlay?: (p: Projector) => ReactNode;
	children: (p: Projector) => ReactNode;
};

export const MapView = ({ view, onView, followCamera, onCamera, onCursorLeave, onDragStart, onClick, onDoubleClick, onContextMenu, onMove, onBounds, cursor, tiles, attribution, globe = true, shade = false, time, pitch = 0, earth = false, earthRetry = 0, onEarth, overlay, children }: Props) => {
	const box = useRef<HTMLDivElement>(null);
	const mapRef = useRef<MlMap | undefined>(undefined);
	const earthRef = useRef<{ layer: ReturnType<typeof earthLayer>; at: string; lat: number; lon: number } | undefined>(undefined);
	const [, setFrame] = useState(0);
	const [size, setSize] = useState({ width: 800, height: 600 });
	const overlayRef = useRef<SVGSVGElement>(null);
	const live = useRef({ followCamera, onCursorLeave, onCamera, onView, onDragStart, onClick, onDoubleClick, onContextMenu, onMove, onBounds, onEarth, earth });
	live.current = { followCamera, onCursorLeave, onCamera, onView, onDragStart, onClick, onDoubleClick, onContextMenu, onMove, onBounds, onEarth, earth };
	const tileKey = tiles.join(" ");
	const initial = useRef({ tiles, globe, view });

	const syncEarth = () => {
		const map = mapRef.current;
		if (!map?.getLayer("night")) return;
		const { earth: on, onEarth: report } = live.current;
		const c = map.getCenter();
		const cur = earthRef.current;
		const anchor = cur && km(cur.lon, cur.lat, c.lng, c.lat) < EARTH_RANGE_KM ? cur : map.getZoom() >= EARTH_ZOOM ? { lat: c.lat, lon: c.lng } : cur;
		const at = anchor ? `${anchor.lat.toFixed(6)},${anchor.lon.toFixed(6)}` : "";
		if (cur && (!on || cur.at !== at || !map.getLayer("earth3d"))) {
			if (map.getLayer("earth3d")) map.removeLayer("earth3d");
			earthRef.current = undefined;
			report?.(undefined);
		}
		if (!anchor || !on || earthRef.current) return;
		const layer = earthLayer({
			id: "earth3d",
			lat: anchor.lat,
			lon: anchor.lon,
			dark: false,
			onStatus: (s) => {
				if (earthRef.current?.layer === layer) live.current.onEarth?.(s.state);
			},
		});
		map.addLayer(layer, "night");
		earthRef.current = { layer, at, lat: anchor.lat, lon: anchor.lon };
		report?.("loading");
	};
	const syncRef = useRef(syncEarth);
	syncRef.current = syncEarth;

	useEffect(() => {
		const el = box.current;
		if (!el) return;
		setWorkerUrl(`${assetBase}/maplibre-worker.js`);
		const start = initial.current;
		const map = new MlMap({
			container: el,
			style: style(start.tiles, start.globe),
			center: [start.view.lon, start.view.lat],
			zoom: start.view.zoom - 1,
			attributionControl: false,
			maxPitch: 70,
			maxZoom: 21,
			canvasContextAttributes: { antialias: true },
			pixelRatio: Math.min(devicePixelRatio || 1, 2),
		});
		mapRef.current = map;
		const reportBounds = () => {
			const bounds = map.getBounds();
			live.current.onBounds?.({ west: bounds.getWest(), south: bounds.getSouth(), east: bounds.getEast(), north: bounds.getNorth() });
		};
		const reportCamera = () => {
			const c = map.getCenter();
			if (el.clientWidth && el.clientHeight) live.current.onCamera?.({ lon: wrappedLongitude(c.lng), lat: c.lat, zoom: map.getZoom() + 1, pitch: map.getPitch(), bearing: map.getBearing(), width: el.clientWidth, height: el.clientHeight });
		};
		const tick = () => setFrame((f) => f + 1);
		map.on("dragstart", () => live.current.onDragStart?.());
		map.on("movestart", (e) => { if ("originalEvent" in e && e.originalEvent) live.current.onDragStart?.(); });
		map.on("move", () => {
			const c = map.getCenter();
			live.current.onView({ lon: c.lng, lat: c.lat, zoom: map.getZoom() + 1 });
			reportCamera();
			tick();
		});
		map.on("load", () => {
			tick();
			syncRef.current();
			reportBounds();
			reportCamera();
		});
		map.on("moveend", () => { syncRef.current(); reportBounds(); });
		map.on("click", (e) => {
			if ((e.originalEvent as MouseEvent).detail > 1 && live.current.onDoubleClick) return;
			live.current.onClick?.([e.lngLat.lng, e.lngLat.lat], glProjector(map));
		});
		map.on("dblclick", (e) => {
			if (live.current.onDoubleClick?.([e.lngLat.lng, e.lngLat.lat], glProjector(map))) e.preventDefault();
		});
		map.on("contextmenu", (e) => {
			const { clientX: x, clientY: y } = e.originalEvent;
			if (live.current.onContextMenu?.([e.lngLat.lng, e.lngLat.lat], { x, y }, glProjector(map))) e.originalEvent.preventDefault();
		});
		map.on("mousemove", (e) => live.current.onMove?.([e.lngLat.lng, e.lngLat.lat]));
		const clearCursor = () => live.current.onCursorLeave?.();
		el.addEventListener("mouseleave", clearCursor);
		const observer = new ResizeObserver(([entry]) => {
			setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
			map.resize();
			reportBounds();
			reportCamera();
		});
		observer.observe(el);
		return () => {
			el.removeEventListener("mouseleave", clearCursor);
			observer.disconnect();
			map.remove();
			mapRef.current = undefined;
			earthRef.current = undefined;
		};
	}, []);

	const locked = !!followCamera;
	useEffect(() => {
		const map = mapRef.current;
		if (!map || locked) return;
		const c = map.getCenter();
		const z = map.getZoom() + 1;
		if (Math.abs(c.lng - view.lon) < 1e-7 && Math.abs(c.lat - view.lat) < 1e-7 && Math.abs(z - view.zoom) < 1e-4) return;
		map.easeTo({ center: [view.lon, view.lat], zoom: view.zoom - 1, duration: 450 });
	}, [view, locked]);

	useEffect(() => {
		if (box.current) box.current.inert = locked;
		overlayRef.current?.toggleAttribute("inert", locked);
		if (locked) mapRef.current?.stop();
	}, [locked]);
	useEffect(() => {
		if (!followCamera) return;
		mapRef.current?.jumpTo(fitFollowCamera(followCamera, size.width, size.height));
	}, [followCamera, size.width, size.height]);

	useEffect(() => {
		const map = mapRef.current;
		if (!map) return;
		const swap = () => {
			if (!map.getSource("base")) return;
			if (map.getLayer("base")) map.removeLayer("base");
			map.removeSource("base");
			map.addSource("base", { type: "raster", tiles: tileKey.split(" "), tileSize: 256, maxzoom: 19 });
			map.addLayer(baseLayer, map.getLayer("earth3d") ? "earth3d" : "night");
		};
		if (map.isStyleLoaded()) swap();
		else map.once("load", swap);
	}, [tileKey]);

	useEffect(() => {
		const map = mapRef.current;
		if (!map) return;
		const apply = () => {
			map.setProjection({ type: globe ? "globe" : "mercator" });
			(map.getSource("night") as GeoJSONSource | undefined)?.setData(shade ? night(time ?? Date.now()) : empty);
		};
		if (map.isStyleLoaded()) apply();
		else map.once("load", apply);
	}, [globe, shade, time]);

	useEffect(() => {
		if (!live.current.followCamera) mapRef.current?.easeTo({ pitch, duration: 600 });
	}, [pitch]);

	useEffect(() => {
		const map = mapRef.current;
		live.current.earth = earth;
		if (!map) return;
		if (earthRetry && map.getLayer("earth3d")) {
			map.removeLayer("earth3d");
			earthRef.current = undefined;
		}
		syncRef.current();
	}, [earth, earthRetry]);

	useEffect(() => {
		const canvas = mapRef.current?.getCanvas();
		if (canvas) canvas.style.cursor = cursor ?? "";
	}, [cursor]);

	const map = mapRef.current;
	const p = map ? glProjector(map) : projector(view, size.width, size.height);

	return (
		<div className="gx-map">
			<div ref={box} className="gx-map-gl" />
			<svg ref={overlayRef} className="gx-map-overlay" width={p.width} height={p.height} role="presentation">
				{children(p)}
			</svg>
			<div className="gx-map-attribution">{attribution}</div>
			{overlay && <div className="gx-map-ui">{overlay(p)}</div>}
		</div>
	);
};
