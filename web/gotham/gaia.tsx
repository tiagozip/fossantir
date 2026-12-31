import { Alert, Button, Collapse, ContextMenuPopover, Divider, HTMLSelect, InputGroup, Menu, MenuDivider, MenuItem, NonIdealState, Popover, Spinner, Switch, Tab, Tabs } from "@blueprintjs/core";
import { GaiaTooltip as Tooltip } from "./gaia-tooltip";
import type { IconName } from "@blueprintjs/icons";
import { type KeyboardEvent as ReactKeyboardEvent, type ReactNode, useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Subscribe } from "./subscribe";
import { getObject, linkedObjects, type LinkType, linkTypes, type Obj, type ObjectType, objectTypes, pointOf, type Saved, saved, titleOf } from "./api";
import { AppearanceEditor } from "./gaia-appearance";
import { appearanceLabel, type LayerAppearance, restoreMapLayerAppearances } from "./gaia-appearance-model";
import { MarkerPropertyLabel, MarkerSymbol } from "./gaia-marker-appearance";
import { addMapBookmark, type MapBookmark, readMapBookmarks } from "./gaia-bookmarks";
import { fitMapPoints, focusObjectView, geometryPoints } from "./gaia-bounds";
import { loadMapObjects } from "./gaia-catalog";
import { applyMapLayerVisibility, type MapAnnotation, restoreMapAnnotations, restoreMapLayerDescriptions, restoreMapLayerLocks, restoreMapLayerNames, restoreMapLayerVisibility, restoreMapLiveSources } from "./gaia-content";
import { mapContextPoint } from "./gaia-context";
import { drawingKeyAction, escapeMapAction, isComposingKey, isSaveShortcut, isSearchShortcut, nextDrawingTool } from "./gaia-drawing";
import { discoverGaiaObjectActions, type GaiaObjectAction } from "./gaia-object-actions";
import { type EditableGeometry, objectGeometryOverlays, validateObjectGeometry } from "./gaia-object-geometry";
import { ObjectShape } from "./gaia-object-overlay";
import { GaiaObjectPane } from "./gaia-object-pane";
import { GaiaAnnotationEditor } from "./gaia-annotation-editor";
import { hitAnnotation } from "./gaia-annotation-hit";
import { geoJsonFilename, mapGeoJson } from "./gaia-export";
import { restoreSavedFilters } from "./gaia-filters";
import "./gaia-frame.css";
import { GaiaFollowControls, type GaiaFollowState, useGaiaFollow } from "./gaia-follow";
import { wrappedLongitude } from "./gaia-follow-camera";
import { FollowCursor } from "./gaia-follow-cursor";
import "./gaia-follow-frame.css";
import { GaiaHome } from "./gaia-home";
import { useMenuDismissal } from "./gaia-menu-dismissal";
import { LayerDescriptionDialog } from "./gaia-layer-description";
import { layerSettingsSignature } from "./gaia-layer-settings-signature";
import { BoardPanel, type Facets, FilterPanel, type TrackRequest, TracksPanel, facetKey } from "./gaia-panels";
import { trackRequests } from "./gaia-track-requests";
import { mapQueryDraft, matchesMapQuery, type MapBounds, type MapPolygon, type MapQuery, queryLayerVisible, restoreMapQuery, selectedMapQueryKeys, validMapBounds, validMapPolygon, validRadius } from "./gaia-query";
import { startMapQueryRefresh } from "./gaia-refresh";
import { committedMapResultKeys, mapQueryResults, selectMapResults } from "./gaia-results";
import { createMapSaveGate } from "./gaia-save";
import { mapSearchObjects, matchesMapSearch } from "./gaia-search";
import { followSelectedObject, liveSelection } from "./gaia-selection";
import { findMapSourceTypes } from "./gaia-sources";
import { extendTimelineRange, timelineBuckets } from "./gaia-timeline";
import { collectTracks, trackSources } from "./gaia-tracks";
import { toggleTreeExpansion, treeExpansion } from "./gaia-tree";
import { restoreMapView } from "./gaia-view";
import { objectLinkDrag } from "./gaia-home-drag";
import { addDroppedMembers, type DroppedLayer, memberKey, objectKey, restoreDroppedLayer } from "./gaia-dropped";
import { droppedObjectRef } from "./slides-drop";
import { undoAnnotationRemoval } from "./gaia-annotation-undo";
import { consumeMapInput, useMapInput } from "./gaia-map-input";
import { droppedObjectRefs, mapWorkspaceObjects, railAfterObjectPick, sameMapObject, unlockedMapLayerKeys, visibleLayerMembers } from "./gaia-workspace";
import { type EarthState, MapView, type Projector, type View } from "./map-view";
import { useGothamSettings } from "./settings";
import { focusTitle, useArtifactFile } from "./files";
import { DataSourceButton } from "./data-source";
import { AddLayerMenu, type LiveHit, LiveOverlay, type LivePick, useLiveData, useSources } from "./live";
import { TrackActionMenu, TrackMenuButton } from "./gaia-track-menu";
import { recordTrails, toggleTrail, trailPath, type Trails } from "./gaia-track-trails";
import { formatValue, humanize, IconFor, navigate, sendTo, useArtifactTitle, useCommands, visualOf } from "./ui";
import { readOnly } from "./public-mode";
import "./gaia-query.css";
import "./gaia-comments.css";
import { CommentsPanel, commentLocator } from "./gaia-comments";

const droppedKey = "$dropped";
type Layer = { type: ObjectType; objects: Obj[]; visible: boolean; color: string; icon: IconName };
type Tool = "select" | "point" | "line" | "polygon" | "measure";
type Annotation = MapAnnotation;
type Basemap = { id: string; name: string; tiles: string[]; thumb: string; attribution: string };

const google = (layer: string, name: string, id: string): Basemap => ({
	id,
	name,
	tiles: [0, 1, 2, 3].map((n) => `https://mt${n}.google.com/vt/lyrs=${layer}&x={x}&y={y}&z={z}`),
	thumb: `https://mt0.google.com/vt/lyrs=${layer}&x=4&y=2&z=3`,
	attribution: "Imagery © Google",
});

const esri = (service: string, name: string, id: string): Basemap => ({
	id,
	name,
	tiles: [`https://server.arcgisonline.com/ArcGIS/rest/services/${service}/MapServer/tile/{z}/{y}/{x}`],
	thumb: `https://server.arcgisonline.com/ArcGIS/rest/services/${service}/MapServer/tile/3/2/4`,
	attribution: "Esri, Maxar, Earthstar Geographics, HERE, Garmin, © OpenStreetMap contributors",
});

const basemaps: Basemap[] = [
	google("s", "Google satellite", "imagery"),
	google("y", "Google hybrid", "hybrid"),
	esri("World_Imagery", "Esri World Imagery", "esri"),
	esri("Canvas/World_Dark_Gray_Base", "Esri Dark Gray", "dark"),
];

const EARTH_KEY = "gotham.earth3d";
const ALTITUDE_KEY = "gotham.altitude";
const defaultView: View = { lon: 5, lat: 50, zoom: 4.2 };
const DEG = Math.PI / 180;

const altitudeOf = (o: Obj) => {
	const given = Number(o.altitude_m ?? o.altitude);
	if (Number.isFinite(given) && given > 0) return given;
	if (o.__apiName === "flights") return 10_000;
	return /aircraft|plane|helicopter|drone/i.test(String(o.kind ?? "")) ? 10_000 : 0;
};

const haversine = ([lon1, lat1]: [number, number], [lon2, lat2]: [number, number]) => {
	const r = Math.PI / 180;
	const a = Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
	return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

const pathLength = (coords: [number, number][]) => coords.slice(1).reduce((sum, c, i) => sum + haversine(coords[i], c), 0);

export const copyMapCoordinates = async (point: [number, number]) => {
	try {
		if (!navigator.clipboard) return false;
		await navigator.clipboard.writeText(formatCoord(point));
		return true;
	} catch {
		return false;
	}
};

const formatCoord = ([lon, lat]: [number, number]) => `${Math.abs(lat).toFixed(5)}° ${lat >= 0 ? "N" : "S"}, ${Math.abs(lon).toFixed(5)}° ${lon >= 0 ? "E" : "W"}`;


const circlePath = (p: Projector, lon: number, lat: number, km: number) => {
	const points = Array.from({ length: 64 }, (_, i) => {
		const angle = (i / 64) * 2 * Math.PI;
		const dLat = (km / 111.32) * Math.cos(angle);
		const dLon = (km / (111.32 * Math.cos((lat * Math.PI) / 180))) * Math.sin(angle);
		return p.project(lon + dLon, lat + dLat);
	});
	return `M${points.map(([x, y]) => `${x},${y}`).join("L")}Z`;
};

const arcPath = (p: Projector, a: [number, number], b: [number, number]) => {
	const [x1, y1] = p.project(...a);
	const [x2, y2] = p.project(...b);
	const my = (y1 + y2) / 2 - Math.hypot(x2 - x1, y2 - y1) * 0.2;
	return `M${x1},${y1}Q${(x1 + x2) / 2},${my} ${x2},${y2}`;
};

const scaleBar = (view: View) => {
	const km = ((156543.03 * Math.cos((view.lat * Math.PI) / 180)) / 2 ** view.zoom) * 0.1;
	const steps = [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000];
	const nice = steps.find((s) => s >= km * 0.6) ?? 2000;
	return { px: (nice / km) * 100, label: nice < 1 ? `${nice * 1000}m` : `${nice}km` };
};

const Section = ({ icon, title, open, onToggle, children }: { icon: IconName; title: string; open: boolean; onToggle: () => void; children?: ReactNode }) => (
	<div className="gx-sel-section">
		<Button variant="minimal" className="gx-sel-section-head" onClick={onToggle} aria-expanded={open}>
			<IconFor name={icon} />
			<span>{title}</span>
			<IconFor name={open ? "chevron-down" : "chevron-right"} />
		</Button>
		<Collapse isOpen={open} keepChildrenMounted>
			{children}
		</Collapse>
	</div>
);

const PropRows = ({ rows, type }: { rows: [string, unknown][]; type?: ObjectType }) => {
	const [copyError, setCopyError] = useState<{ key: string; message: string }>();
	const copy = async (key: string, label: string, text: string) => {
		try {
			if (!navigator.clipboard) throw new Error("Clipboard unavailable");
			await navigator.clipboard.writeText(text);
			setCopyError(undefined);
		} catch {
			setCopyError({ key, message: `Could not copy ${label.toLowerCase()}` });
		}
	};
	return (
		<>
			{rows.map(([key, value]) => {
				const label = type?.properties[key]?.displayName ?? humanize(key);
				const text = formatValue(value);
				return (
					<div key={key} className="gx-sel-prop">
						<div className="gx-sel-prop-content">
							<div className="gx-sel-prop-label">{label}</div>
							<div className="gx-sel-prop-value">{text}</div>
							{copyError?.key === key && <div className="gx-sel-copy-error" role="alert">{copyError.message}</div>}
						</div>
						<Button variant="minimal" className="gx-icon-btn" aria-label={`Copy ${label}`} title={`Copy ${label}`} onClick={() => copy(key, label, text)}>
							<IconFor name="duplicate" size={14} />
						</Button>
					</div>
				);
			})}
		</>
	);
};

const SelectionPanel = ({ obj, type, layerName, hidden, appearance, onAppearanceChange, onClose, onPick, onFocus, onToggleLayer, trackActions }: { obj: Obj; type?: ObjectType; layerName?: string; hidden: boolean; appearance?: LayerAppearance; onAppearanceChange?: (style: LayerAppearance) => void; onClose: () => void; onPick: (o: Obj) => void; onFocus: (zoom?: number) => void; onToggleLayer: () => void; trackActions?: { following: boolean; trail: boolean; onFollow: () => void; onAdd: () => void; onTrail: () => void; onTask: () => void } }) => {
	const [open, setOpen] = useState<Record<string, boolean>>({ details: true, properties: true, featured: true });
	const [links, setLinks] = useState<{ link: LinkType; objs: Obj[] }[]>();
	const [linksError, setLinksError] = useState(false);
	const [linksRetry, setLinksRetry] = useState(0);
	const actionsDismissal = useMenuDismissal("gx-gaia-selection-actions-portal");
	const retryLinks = (button: HTMLButtonElement) => {
		const header = button.closest(".gx-sel-section")?.querySelector<HTMLButtonElement>(".gx-sel-section-head");
		if (document.activeElement === button) header?.focus();
		setLinksRetry((value) => value + 1);
	};
	const toggle = (key: string) => setOpen((o) => ({ ...o, [key]: !o[key] }));
	const liveSource = typeof obj.__liveSourceId === "string";
	const props = Object.entries(obj).filter(([k]) => !k.startsWith("__"));
	useEffect(() => {
		if (liveSource) {
			setLinks([]);
			setLinksError(false);
			return;
		}
		let live = true;
		setLinks(undefined);
		setLinksError(false);
		linkTypes(obj.__apiName, true)
			.then((all) => Promise.all(all.map(async (link) => ({ link, objs: await linkedObjects(obj.__apiName, String(obj.__primaryKey), link.apiName, true) }))))
			.then((loaded) => {
				if (live) setLinks(loaded);
			})
			.catch(() => {
				if (live) setLinksError(true);
			});
		return () => {
			live = false;
		};
	}, [obj, liveSource, linksRetry]);
	const linkGroups = links?.filter((l) => l.objs.length > 0);
	const linkCount = links?.reduce((n, l) => n + l.objs.length, 0);
	const pk = encodeURIComponent(String(obj.__primaryKey));
	const geometry = objectGeometryOverlays([obj], type ? [type] : []).map((overlay) => overlay.geometry);
	const selectionPoint = geometry[0]?.vertices[0];
	const appearanceProperties = new Map<string, string>();
	for (const [key, definition] of Object.entries(type?.properties ?? {})) {
		if (["string", "boolean", "byte", "short", "integer", "long", "float", "double", "decimal", "date", "timestamp"].includes(definition.dataType.type.toLowerCase())) appearanceProperties.set(key, definition.displayName ?? key);
	}
	for (const [key, value] of props) {
		if (!type?.properties[key] && (typeof value === "string" || typeof value === "number" || typeof value === "boolean")) appearanceProperties.set(key, key);
	}
	for (const key of appearance?.labels ?? []) {
		if (!appearanceProperties.has(key)) appearanceProperties.set(key, type?.properties[key]?.displayName ?? key);
	}
	return (
		<aside className="gx-sel" aria-label="Selection">
			<div className="gx-sel-head">
				<span>Selection</span>
				<span className="gx-bar-spacer" />
				<Button variant="minimal" className="gx-icon-btn" aria-label="Pan to selection" title="Pan to selection" disabled={!selectionPoint} onClick={() => onFocus()}>
					<IconFor name="send-message" />
				</Button>
				<Button variant="minimal" className="gx-icon-btn" aria-label="Zoom to selection" title="Zoom to selection" disabled={!selectionPoint} onClick={() => onFocus(9)}>
					<IconFor name="locate" />
				</Button>
				<Button variant="minimal" className="gx-icon-btn" aria-label={hidden ? "Show layer" : "Hide layer"} title={hidden ? "Show layer" : "Hide layer"} onClick={onToggleLayer}>
					<IconFor name={hidden ? "eye-off" : "eye-open"} />
				</Button>
				<Divider className="gx-sel-divider" />
				<Button variant="minimal" className="gx-icon-btn" aria-label="Close selection" onClick={onClose}>
					<IconFor name="cross" />
				</Button>
			</div>
			<div className="gx-sel-scroll">
				<div className="gx-sel-entity">
					<IconFor name={visualOf(type?.apiName, type).icon} size={32} />
					<div>
						<div className="gx-sel-title">{titleOf(obj, type)}</div>
						<div className="gx-sel-subtitle">{type?.displayName ?? obj.__apiName}</div>
					</div>
				</div>
				<dl className="gx-sel-kv">
					<div>
						<dt>Object type</dt>
						<dd title={type?.displayName ?? (liveSource ? "Live object" : obj.__apiName)}>{type?.displayName ?? (liveSource ? "Live object" : obj.__apiName)}</dd>
					</div>
					<div>
						<dt>Primary key</dt>
						<dd title={String(obj.__primaryKey)}>{String(obj.__primaryKey)}</dd>
					</div>
					<div>
						<dt>Layer</dt>
						<dd className="gx-link" title={layerName ?? (liveSource ? String(obj.__liveSourceName) : "")}>{layerName ?? (liveSource ? String(obj.__liveSourceName) : "")}</dd>
					</div>
					<div>
						<dt>Links</dt>
						<dd title={linksError ? "Unavailable" : String(linkCount ?? "Loading")}>{linksError ? "Unavailable" : (linkCount ?? "…")}</dd>
					</div>
				</dl>
				<div className="gx-sel-actions" onKeyDownCapture={actionsDismissal.handleKey}>
					<Popover
						minimal
						fill
						placement="bottom"
						{...actionsDismissal.popover}
						content={
							<Menu {...actionsDismissal.menu}>
									{!liveSource && <MenuItem icon="graph" text="Add to graph" onClick={() => sendTo("graph", [obj])} />}
								{!liveSource && <MenuItem icon="document-open" text="Open dossier" onClick={() => navigate(`/workspace/dossier?object=${obj.__apiName}/${pk}`)} />}
								{!liveSource && <MenuItem icon="search-template" text="Open in Object Explorer" onClick={() => navigate(`/workspace/objectExplorer?type=${obj.__apiName}`)} />}
								{liveSource && <MenuItem icon="locate" text="Center on map" onClick={() => onFocus()} />}
								{liveSource && trackActions && <>
									<MenuItem icon="locate" text={trackActions.following ? "Stop following" : "Follow on map"} onClick={trackActions.onFollow} />
									<MenuItem icon="bookmark" text="Add to my objects" onClick={trackActions.onAdd} />
									<MenuItem icon="route" text={trackActions.trail ? "Hide trail" : "Show trail"} onClick={trackActions.onTrail} />
									<MenuItem icon="clipboard" text="Assign task" onClick={trackActions.onTask} />
								</>}
							</Menu>
						}
					>
						<Button ref={actionsDismissal.trigger} variant="minimal" className="gx-actions-btn">
							Actions
							<IconFor name="caret-down" size={14} />
						</Button>
					</Popover>
				</div>
				<Section icon="link" title="Links" open={!!open.links} onToggle={() => toggle("links")}>
					<div className="gx-sel-body">
						{!links && !linksError && <output><Spinner size={16} aria-hidden="true" /> Loading linked objects</output>}
						{linksError && (
							<div className="gx-tree-load-error" role="alert">
								<IconFor name="warning-sign" />
								<span>Linked objects could not be loaded.</span>
								<Button variant="minimal" text="Retry" onClick={(event) => retryLinks(event.currentTarget)} />
							</div>
						)}
						{linkGroups?.length === 0 && <div className="gx-faint">{liveSource ? "Links are not available for live objects." : "No linked objects."}</div>}
						{linkGroups?.map(({ link, objs }) => (
							<div key={link.apiName}>
								<div className="gx-sel-caption" title={`${link.displayName} · ${objs.length}`}>
									{link.displayName} · {objs.length}
								</div>
								{objs.map((o) => (
									<Button variant="minimal" key={String(o.__primaryKey)} className="gx-sel-linkrow" title={titleOf(o)} onClick={() => onPick(o)}>
										<IconFor name={visualOf(o.__apiName).icon} />
										<span className="gx-oe-ellipsis">{titleOf(o)}</span>
									</Button>
								))}
							</div>
						))}
					</div>
				</Section>
				<Section icon="info-sign" title="Details" open={!!open.details} onToggle={() => toggle("details")}>
					<div className="gx-sel-body">
						<div className="gx-sel-card">
							<Button variant="minimal" className="gx-sel-card-head" aria-expanded={!!open.properties} onClick={() => toggle("properties")}>
								<IconFor name="properties" />
								<span>Properties</span>
								<IconFor name={open.properties ? "chevron-down" : "chevron-right"} />
							</Button>
							<Collapse isOpen={!!open.properties}>
								<Button variant="minimal" className="gx-sel-group" aria-expanded={!!open.featured} onClick={() => toggle("featured")}>
									<span>Featured properties</span>
									<IconFor name={open.featured ? "chevron-down" : "chevron-right"} />
								</Button>
								<Collapse isOpen={!!open.featured}>
									<PropRows key={`${obj.__apiName}/${obj.__primaryKey}`} rows={props.slice(0, 2)} type={type} />
								</Collapse>
								<Button variant="minimal" className="gx-sel-group" aria-expanded={!!open.additional} onClick={() => toggle("additional")}>
									<span>Additional properties</span>
									<IconFor name={open.additional ? "chevron-down" : "chevron-right"} />
								</Button>
								<Collapse isOpen={!!open.additional}>
									<PropRows key={`${obj.__apiName}/${obj.__primaryKey}`} rows={props.slice(2)} type={type} />
								</Collapse>
							</Collapse>
						</div>
					</div>
				</Section>
				<Section icon="add-to-artifact" title="Enhancements" open={!!open.enhancements} onToggle={() => toggle("enhancements")}>
					<div className="gx-sel-body gx-faint">No enhancements on this object.</div>
				</Section>
				{onAppearanceChange && (pointOf(obj) || geometry.some((shape) => shape.kind === "point")) && <Section icon="edit" title="Appearance" open={!!open.appearance} onToggle={() => toggle("appearance")}>
					<AppearanceEditor value={appearance} properties={Array.from(appearanceProperties, ([key, label]) => ({ key, label }))} onChange={onAppearanceChange} />
				</Section>}
			</div>
		</aside>
	);
};

const Timeline = ({ dates, range, onRange, onClose }: { dates: string[]; range?: [string, string]; onRange: (r?: [string, string]) => void; onClose: () => void }) => {
	const { days, buckets } = useMemo(() => timelineBuckets(dates), [dates]);
	const max = Math.max(1, ...buckets.map((bucket) => bucket.count));
	const closeButton = useRef<HTMLButtonElement>(null);
	return (
		<div className="gx-timeline">
			<div className="gx-timeline-head">
				<IconFor name="time" />
				<span>Timeline</span>
				<span className="gx-faint">{range ? `${range[0]} to ${range[1]}` : days.length ? `${days[0]} to ${days[days.length - 1]}` : "No dated objects"}</span>
				<span className="gx-bar-spacer" />
				{range && <Button size="small" variant="minimal" text="Clear filter" onClick={(event) => {
					if (document.activeElement === event.currentTarget) closeButton.current?.focus();
					onRange(undefined);
				}} />}
				<Button ref={closeButton} variant="minimal" className="gx-icon-btn" aria-label="Close timeline" onClick={onClose}>
					<IconFor name="cross" />
				</Button>
			</div>
			<div className="gx-histogram">
				{buckets.map((bucket) => {
					const inside = !range || (bucket.end >= range[0] && bucket.start <= range[1]);
					return (
						<Button
							variant="minimal"
							key={bucket.start}
							aria-label={`${bucket.count} objects from ${bucket.start} to ${bucket.end}`}
							className={`gx-hbar${inside ? "" : " gx-dim"}`}
							style={{ height: `${(bucket.count / max) * 100}%` }}
							onClick={(event) => onRange(extendTimelineRange(event.shiftKey ? range : undefined, [bucket.start, bucket.end]))}
						/>
					);
				})}
			</div>
		</div>
	);
};

const GaiaEditor = () => {
	const [layers, setLayers] = useState<Layer[]>();
	const [droppedLayer, setDroppedLayer] = useState<DroppedLayer>();
	const [dropCache, setDropCache] = useState(new Map<string, Obj>());
	const mapGeneration = useRef(0);
	const rememberDropped = useCallback((objects: Obj[]) => setDropCache(current => {
		const next = new Map(current);
		for (const object of objects) next.set(objectKey(object), object);
		return next;
	}), []);
	const pendingLayerStates = useRef<{ type: string; visible: boolean }[]>([]);
	const [lockedLayers, setLockedLayers] = useState<ReadonlySet<string>>(new Set());
	const [layerNames, setLayerNames] = useState<Record<string, string>>({});
	const [layerDescriptions, setLayerDescriptions] = useState<Record<string, string>>({});
	const [layerAppearances, setLayerAppearances] = useState<Record<string, LayerAppearance>>({});
	const [describingLayer, setDescribingLayer] = useState<{ key: string; name: string }>();
	const layerMenuButtons = useRef(new Map<string, HTMLButtonElement>());
	const closeLayerDescription = () => {
		if (document.activeElement?.closest('[role="dialog"]')) {
			if (describingLayer) layerMenuButtons.current.get(describingLayer.key)?.focus();
		}
		setDescribingLayer(undefined);
	};
	const [renamingLayer, setRenamingLayer] = useState<string>();
	const renameSettled = useRef(false);
	const startLayerRename = (apiName: string) => {
		renameSettled.current = false;
		setRenamingLayer(apiName);
	};
	const finishLayerRename = (apiName: string, input: HTMLInputElement, commit: boolean) => {
		if (renameSettled.current) return;
		renameSettled.current = true;
		const value = input.value.trim().slice(0, 200);
		const row = input.closest(".gx-tree-row");
		if (commit) setLayerNames((current) => {
			const { [apiName]: _previous, ...rest } = current;
			return value ? { ...rest, [apiName]: value } : rest;
		});
		setRenamingLayer(undefined);
		requestAnimationFrame(() => {
			if (document.activeElement && document.activeElement !== document.body) return;
			row?.querySelector<HTMLButtonElement>('[aria-label^="More actions for"]')?.focus();
		});
	};
	const toggleLayerLock = (apiName: string) => setLockedLayers((current) => {
		const next = new Set(current);
		if (!next.delete(apiName)) next.add(apiName);
		return next;
	});
	const [layersError, setLayersError] = useState(false);
	const [layersLoading, setLayersLoading] = useState(true);
	const [failedLayers, setFailedLayers] = useState<string[]>([]);
	const [layersRetry, setLayersRetry] = useState(0);
	const retryLayers = (button: HTMLButtonElement) => {
		const search = button.closest(".gx-left")?.querySelector<HTMLInputElement>(".gx-left-search input");
		if (document.activeElement === button) search?.focus();
		setLayersRetry((value) => value + 1);
	};
	const [expanded, setExpanded] = useState<Set<string>>(new Set());
	const [treeLimits, setTreeLimits] = useState(new Map<string, number>());
	const [searchCollapsed, setSearchCollapsed] = useState<Set<string>>(new Set());
	const [tab, setTab] = useState<"layers" | "sources">("layers");
	const mapArea = useRef<HTMLElement>(null);
	const [view, setView] = useState<View>(defaultView);
	const [viewBounds, setViewBounds] = useState<MapBounds>();
	const [tool, setTool] = useState<Tool>("select");
	const [selected, setSelected] = useState<Obj>();
	const [pickedLayer, setPickedLayer] = useState<string>();
	const pickObject = (object: Obj | undefined, layer?: string) => {
		setPickedLayer(layer);
		setSelected(object);
		setRail((current) => railAfterObjectPick(object, current));
	};
	const { input, drop } = useMapInput();
	const appliedInput = useRef<typeof input>();
	const [annotations, setAnnotations] = useState<Annotation[]>([]);
	const [draft, setDraft] = useState<[number, number][]>([]);
	const [measurement, setMeasurement] = useState<[number, number][]>([]);
	const measureTool = useRef<HTMLButtonElement>(null);
	const [creationMode, setCreationMode] = useState(false);
	const [objectGeometry, setObjectGeometry] = useState<EditableGeometry>();
	const [editingAnnotation, setEditingAnnotation] = useState<Annotation>();
	const annotationEditorTrigger = useRef<string>();
	const [editingObject, setEditingObject] = useState<Obj>();
	const [editingProperty, setEditingProperty] = useState<string>();
	const [objectSaving, setObjectSaving] = useState(false);
	const [objectFormDirty, setObjectFormDirty] = useState(false);
	const [creationType, setCreationType] = useState("");
	const [objectActions, setObjectActions] = useState<GaiaObjectAction[]>([]);
	const [objectActionsLoading, setObjectActionsLoading] = useState(true);
	const [objectActionsError, setObjectActionsError] = useState("");
	const [objectActionsRetry, setObjectActionsRetry] = useState(0);
	const objectToolbar = useRef<HTMLButtonElement>(null);
	useEffect(() => {
		void objectActionsRetry;
		const controller = new AbortController();
		setObjectActionsLoading(true);
		setObjectActionsError("");
		discoverGaiaObjectActions(controller.signal).then(actions => { if (!controller.signal.aborted) setObjectActions(actions); }).catch(() => { if (!controller.signal.aborted) setObjectActionsError("Object types could not be loaded."); }).finally(() => { if (!controller.signal.aborted) setObjectActionsLoading(false); });
		return () => controller.abort();
	}, [objectActionsRetry]);
	const promoting = useRef(false);
	const promotionAnnotation = useRef<Annotation>();
	const annotationFocus = useRef(false);
	const closeObjectEditor = () => {
		if (promoting.current) {
			promoting.current = false;
			promotionAnnotation.current = undefined;
			setCreationMode(false);
			setCreationType("");
		}
		setObjectSaving(false);
		setObjectFormDirty(false);
		setObjectGeometry(undefined);
		setEditingAnnotation(undefined);
		setEditingObject(undefined);
		setEditingProperty(undefined);
		setDraft([]);
		setTool("select");
		objectToolbar.current?.focus();
	};
	const closeAnnotationEditor = () => {
		closeObjectEditor();
		requestAnimationFrame(() => {
			const id = annotationEditorTrigger.current;
			if (id) document.querySelectorAll<HTMLButtonElement>("[data-annotation-edit]").forEach(button => { if (button.dataset.annotationEdit === id) button.focus(); });
		});
	};
	const cancelPromotion = () => {
		const annotation = promotionAnnotation.current;
		if (!annotation) { closeObjectEditor(); return; }
		promoting.current = false;
		promotionAnnotation.current = undefined;
		setCreationMode(false);
		setCreationType("");
		annotationFocus.current = true;
		setEditingAnnotation(annotation);
		setEditingObject(undefined);
		setEditingProperty(undefined);
		setObjectSaving(false);
		setObjectFormDirty(false);
	};
	const supportsObjectTool = (next: Tool) => !creationMode || next === "select" || next === "measure" || objectActions.some(action => (!creationType || action.objectType.apiName === creationType) && action.geometryType === (next === "point" ? "geopoint" : "geoshape"));
	const chooseTool = (next: Tool) => {
		if (objectSaving || editingAnnotation || promoting.current || !supportsObjectTool(next)) return;
		setObjectGeometry(undefined);
		setEditingObject(undefined);
		setDraft([]);
		setTool((current) => nextDrawingTool(current, next));
	};
	const [cursor, setCursor] = useState<[number, number]>();
	const [mapContext, setMapContext] = useState<{ lon: number; lat: number; x: number; y: number; live?: LivePick }>();
	const [filter, setFilter] = useState("");
	useEffect(() => setSearchCollapsed(new Set()), [filter]);
	const [objectListLimit, setObjectListLimit] = useState(300);
	const [searchPane, setSearchPane] = useState(false);
	const searchReturn = useRef<string>();
	const searchTypeField = useRef<HTMLSelectElement>(null);
	useEffect(() => {
		if (searchPane) searchTypeField.current?.focus();
	}, [searchPane]);
	const [searchType, setSearchType] = useState("");
	const [drawId, setDrawId] = useState("");
	const [savedSearchPolygon, setSavedSearchPolygon] = useState<MapPolygon>();
	const searchPolygons = annotations.filter((annotation) => annotation.kind === "polygon");
	const searchPolygon = drawId ? validMapPolygon(searchPolygons.find((annotation) => annotation.id === drawId)?.coords) : savedSearchPolygon;
	const [searchGeometry, setSearchGeometry] = useState<"all" | "view" | "draw" | "select">("all");
	const [sourceFilter, setSourceFilter] = useState("");
	const [searchStart, setSearchStart] = useState("");
	const [searchEnd, setSearchEnd] = useState("");
	const startField = useRef<HTMLInputElement>(null);
	const endField = useRef<HTMLInputElement>(null);
	const [dateMode, setDateMode] = useState<"static" | "rolling">("static");
	const [rollingDays, setRollingDays] = useState(7);
	const [liveSearch, setLiveSearch] = useState(false);
	const [searchTitle, setSearchTitle] = useState("");
	const titleEnterComposing = useRef(false);
	const [radiusEnabled, setRadiusEnabled] = useState(false);
	const [radiusLon, setRadiusLon] = useState("5");
	const [radiusLat, setRadiusLat] = useState("50");
	const [radiusKm, setRadiusKm] = useState("5");
	const searchRadius = radiusLon.trim() && radiusLat.trim() && radiusKm.trim() ? validRadius({ lon: Number(radiusLon), lat: Number(radiusLat), km: Number(radiusKm) }) : undefined;
	const [activeQuery, setActiveQuery] = useState<MapQuery>();
	const selectedSearchKeys = selectedMapQueryKeys(searchType, selected, activeQuery);
	const [pendingQuery, setPendingQuery] = useState<MapQuery>();
	const resultsClose = useRef<HTMLButtonElement>(null);
	const appliedSearch = useRef<HTMLButtonElement>(null);
	useEffect(() => { if (pendingQuery) resultsClose.current?.focus(); }, [pendingQuery]);
	const [chosenResults, setChosenResults] = useState<Set<string>>(new Set());
	const [mapLoadError, setMapLoadError] = useState(false);
	const [mapRetryPending, setMapRetryPending] = useState(false);
	const mapRetryLock = useRef(false);
	const finishMapRetry = () => { mapRetryLock.current = false; setMapRetryPending(false); };
	useEffect(() => {
		const clearPending = () => { mapRetryLock.current = false; setMapRetryPending(false); setMapLoadError(false); };
		addEventListener("popstate", clearPending);
		return () => removeEventListener("popstate", clearPending);
	}, []);
	const retrySavedMap = (button: HTMLButtonElement) => {
		if (mapRetryLock.current) return;
		mapRetryLock.current = true;
		setMapRetryPending(true);
		const search = button.closest(".gx-left")?.querySelector<HTMLInputElement>(".gx-left-search input");
		if (document.activeElement === button) search?.focus();
		setMapLoadError(false);
		mapFile.reload();
	};
	const [savePending, setSavePending] = useState(false);
	const [saveError, setSaveError] = useState("");
	const [saveOutcomeUnknown, setSaveOutcomeUnknown] = useState(false);
	const saveGate = useRef(createMapSaveGate());
	const saveRouteGeneration = useRef(0);
	useEffect(() => {
		const invalidate = () => { saveRouteGeneration.current++; if (!saveOutcomeUnknown) setSaveError(""); };
		addEventListener("popstate", invalidate);
		return () => removeEventListener("popstate", invalidate);
	}, [saveOutcomeUnknown]);
	const [map, setMap] = useState<Saved>();
	const follow = useGaiaFollow({ mapId: readOnly ? undefined : map?.id });
	const following = !!follow.session && !follow.isLeader;

	const remote = following ? follow.session?.state : undefined;
	const camera = useRef<GaiaFollowState["camera"]>({ ...view, width: 1, height: 1, bearing: 0, pitch: 0 });
	const getSharedState = useCallback((): GaiaFollowState => ({
		camera: camera.current,
		cursor: cursor ? { lon: wrappedLongitude(cursor[0]), lat: cursor[1] } : null,
		selection: selected ? { type: selected.__apiName, key: String(selected.__primaryKey), ...(typeof selected.__liveSourceId === "string" ? {sourceId: selected.__liveSourceId} : {}) } : null,
	}), [selected, cursor]);
	useEffect(() => {
		if (follow.isLeader) follow.publish(getSharedState());
	}, [getSharedState, follow.isLeader, follow.publish]);
	useEffect(() => {
		if (!following) return;
		setCursor(undefined);
		setMapContext(undefined);
	}, [following]);
	const [title, setTitle] = useState("Untitled map");
	const [range, setRange] = useState<[string, string]>();
	const [basemap, updateBasemap] = useState(basemaps[0]);
	const basemapChosen = useRef(false);
	const setBasemap = (next: Basemap) => {
		basemapChosen.current = true;
		updateBasemap(next);
	};
	const settings = useGothamSettings();
	const defaultBasemap = basemaps.find((b) => b.id === settings?.defaults.gaiaBasemap) ?? basemaps[0];
	const latestDefaultBasemap = useRef(defaultBasemap);
	latestDefaultBasemap.current = defaultBasemap;
	useEffect(() => {
		if (settings && !basemapChosen.current) updateBasemap(defaultBasemap);
	}, [settings, defaultBasemap]);
	const [panelOpen, setPanelOpen] = useState(true);
	const [timeline, setTimeline] = useState(false);
	const [altitude, setAltitude] = useState(() => localStorage.getItem(ALTITUDE_KEY) === "on");
	useEffect(() => localStorage.setItem(ALTITUDE_KEY, altitude ? "on" : "off"), [altitude]);
	const [rail, setRail] = useState<"selection" | "list" | "chat">();
	useEffect(() => setObjectListLimit(300), [rail, activeQuery, filter]);
	const selectionRail = useRef<HTMLButtonElement>(null);
	const railButtons = useRef(new Map<string, HTMLButtonElement>());
	const focusRail = (id: string) => requestAnimationFrame(() => {
		if (document.activeElement === document.body) railButtons.current.get(id)?.focus();
	});
	const closeSelection = () => {
		setSelected(undefined);
		setRail(undefined);
		selectionRail.current?.focus();
	};
	const [bookmarks, setBookmarks] = useState<MapBookmark[]>(() => readMapBookmarks(localStorage.getItem("gotham.bookmarks")));
	const bookmarksMenu = useRef<HTMLUListElement>(null);
	const legendDismissal = useMenuDismissal("gx-gaia-legend-portal");
	const bookmarksDismissal = useMenuDismissal("gx-gaia-bookmarks-portal");
	const floatingBasemapDismissal = useMenuDismissal("gx-gaia-floating-basemap-portal");
	const basemapBarDismissal = useMenuDismissal("gx-gaia-basemap-bar-portal");
	const drawingToolsDismissal = useMenuDismissal("gx-gaia-drawing-tools-portal");
	useEffect(() => localStorage.setItem("gotham.bookmarks", JSON.stringify(bookmarks)), [bookmarks]);
	const [mode, updateMode] = useState<"map" | "globe">(() => (new URLSearchParams(location.search).get("mode") === "globe" ? "globe" : "map"));
	const modeChosen = useRef(false);
	const setMode = (next: "map" | "globe" | ((current: "map" | "globe") => "map" | "globe")) => {
		modeChosen.current = true;
		updateMode(next);
	};
	useEffect(() => {
		if (settings && !modeChosen.current && !new URLSearchParams(location.search).get("mode")) updateMode(settings.defaults.gaiaMode === "globe" ? "globe" : "map");
	}, [settings]);
	const [side, setSide] = useState<"layers" | "filters" | "board" | "tracks">(() => {
		const value = new URLSearchParams(location.search).get("side");
		return value === "filters" || value === "board" || value === "tracks" ? value : "layers";
	});
	const [facets, setFacets] = useState<Facets>({});
const [dayRange, setDayRange] = useState<[string, string]>();
	const [clock, setClock] = useState(() => Date.now());
	const [searchNow, setSearchNow] = useState(() => Date.now());
	useEffect(() => {
		if (!activeQuery?.live) return;
		let active = true;
		const controller = new AbortController();
		const stop = startMapQueryRefresh(async () => {
			setSearchNow(Date.now());
			const objects = await loadMapObjects(activeQuery.objectType, fetch, controller.signal);
			if (active) setLayers((current) => current?.map((layer) => layer.type.apiName === activeQuery.objectType ? { ...layer, objects } : layer));
		});
		return () => { active = false; controller.abort(); stop(); };
	}, [activeQuery]);
	const [playing, setPlaying] = useState(true);
	const [speed, setSpeed] = useState(1);
	const [earth, setEarth] = useState(() => localStorage.getItem(EARTH_KEY) !== "off");
	const [earthState, setEarthState] = useState<EarthState>();
	const [earthRetry, setEarthRetry] = useState(0);
	const [tilted, setTilted] = useState(false);
	useEffect(() => localStorage.setItem(EARTH_KEY, earth ? "on" : "off"), [earth]);
	useArtifactTitle(title);
	const { sources: liveSources, reload: reloadSources } = useSources();
	const [liveIds, setLiveIds] = useState<string[]>(() => {
		const source = new URLSearchParams(location.search).get("source");
		return source ? [source] : [];
	});
	const activeLive = useMemo(() => liveSources.filter((s) => liveIds.includes(s.id)), [liveSources, liveIds]);
	const [retry, setRetry] = useState(0);
	const liveData = useLiveData(activeLive, { lat: view.lat, lon: view.lon, km: Math.min(3000, Math.max(50, 40000 / 2 ** view.zoom)) }, retry);
	const sharedPick = remote?.selection;
	const sharedType = sharedPick?.type;
	const sharedKey = sharedPick?.key;
	const sharedSource = sharedPick?.sourceId;
	const sharedObject = useMemo(() => {
		if (!sharedType || !sharedKey) return;
		if (sharedSource) {
			const source = activeLive.find(s => s.id === sharedSource);
			const feature = source && liveData[source.id]?.features?.find(f => f.id === sharedKey);
			if (feature && source && feature.geometry.type === "Point") {
				const [lon, lat] = feature.geometry.coordinates as number[];
				return liveSelection({ id: feature.id, sourceId: source.id, source: source.name, name: feature.name ?? feature.id, props: feature.props ?? {}, lon, lat });
			}
			return;
		}
		return followSelectedObject(layers ?? [], sharedType, sharedKey);
	}, [sharedType, sharedKey, sharedSource, layers, activeLive, liveData]);
	useEffect(() => {
		if (!following) return;
		setSelected(sharedObject);
		setRail(sharedObject ? "selection" : undefined);
	}, [following, sharedObject]);
	const trackPanelOpen = !following && panelOpen && mode === "globe" && side === "tracks";
	const trackRail = useRef<HTMLButtonElement>(null);
	const filtersRail = useRef<HTMLButtonElement>(null);
	const tracks = useMemo(() => trackPanelOpen ? collectTracks(activeLive, liveData, Date.now()) : [], [trackPanelOpen, activeLive, liveData]);
	const [followKey, setFollowKey] = useState<string>();
	const [trackQueue, dispatchTrackRequest] = useReducer(trackRequests, []);
	const trackRequest = trackQueue[0];
	const setTrackRequest = useCallback((request: TrackRequest) => dispatchTrackRequest({ type: "enqueue", request }), []);
	const [trailKeys, setTrailKeys] = useState<string[]>([]);
	const [trails, setTrails] = useState<Trails>({});
	useEffect(() => {
		if (!trackPanelOpen) return;
		setTrails((current) => recordTrails(current, tracks, trailKeys));
	}, [trackPanelOpen, tracks, trailKeys]);
	useEffect(() => {
		if (trackPanelOpen) return;
		dispatchTrackRequest({ type: "clear" });
		setTrails({});
		setTrailKeys((current) => (current.length ? [] : current));
	}, [trackPanelOpen]);
	const followed = followKey && tracks.find((track) => track.key === followKey);
	const followLon = followed ? followed.lon : undefined;
	const followLat = followed ? followed.lat : undefined;
	useEffect(() => {
		if (followLon === undefined || followLat === undefined) { setFollowKey(undefined); return; }
		setView((v) => ({ ...v, lon: followLon, lat: followLat }));
	}, [followLon, followLat]);
	const liveHit = useRef<LiveHit>();
	const toggleLive = (id: string) => setLiveIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));

	const layersReady = !!layers;
	const catalog = useMemo(() => new Map((layers ?? []).flatMap(layer => layer.objects.map(o => [objectKey(o), o] as const))), [layers]);
	const droppedRows = useMemo(() => droppedLayer?.members.flatMap(({ type, pk }) => {
		const id = memberKey(type, pk);
		const object = catalog.get(id) ?? dropCache.get(id);
		return object ? [object] : [];
	}) ?? [], [droppedLayer, catalog, dropCache]);
	const treeLayers = useMemo((): Layer[] => {
		if (!droppedLayer) return layers ?? [];
		const type = { apiName: droppedKey, displayName: droppedLayer.name, primaryKey: "", properties: {} };
		return [...(layers ?? []), { type, objects: droppedRows, visible: droppedLayer.visible, ...visualOf() }];
	}, [layers, droppedLayer, droppedRows]);
	const layersRef = useRef(treeLayers);
	layersRef.current = treeLayers;
	const workspaceTypes = useRef<readonly ObjectType[]>([]);
	workspaceTypes.current = layers?.map(layer => layer.type) ?? [];
	const savedMembers = droppedLayer?.members;
	useEffect(() => {
		if (!layersReady || !savedMembers) return;
		const missing = savedMembers.filter(({ type, pk }) => {
			const id = memberKey(type, pk);
			return !catalog.has(id) && !dropCache.has(id);
		});
		if (!missing.length) return;
		let active = true;
		mapWorkspaceObjects(missing, getObject, workspaceTypes.current).then(objects => {
			if (active && objects.length) rememberDropped(objects);
		});
		return () => { active = false; };
	}, [layersReady, savedMembers, catalog, dropCache, rememberDropped]);
	useEffect(() => {
		if (!input || !layersReady || appliedInput.current === input) return;
		let active = true;
		const types = workspaceTypes.current;
		const generation = mapGeneration.current;
		mapWorkspaceObjects(input.refs, getObject, types).then((objects) => {
			if (!active || generation !== mapGeneration.current) return;
			appliedInput.current = input;
			consumeMapInput(input);
			if (!objects.length) {
				if (input.source === "drop") setCopyNotice({ message: "That object has no location to show on the map." });
				return;
			}
			if (input.source === "drop") {
				const memberships = new Set(layersRef.current.flatMap(layer => layer.objects.map(objectKey)));
				const present = objects.filter(o => memberships.has(objectKey(o)));
				const fresh = objects.filter(o => !memberships.has(objectKey(o)));
				const date = new Date();
				rememberDropped(objects);
				setDroppedLayer(layer => addDroppedMembers(layer, fresh, date));
				const first = objects[0] as Obj;
				const existing = layersRef.current.find(layer => layer.objects.some(o => sameMapObject(o, first)));
				setPickedLayer(existing?.type.apiName ?? droppedKey);
				if (present.length) {
					const duplicates = new Map<string, Set<string>>();
					for (const object of present) {
						const keys = duplicates.get(object.__apiName) ?? new Set<string>();
						keys.add(String(object.__primaryKey));
						duplicates.set(object.__apiName, keys);
					}
					const inDropped = new Set(layersRef.current.find(l => l.type.apiName === droppedKey)?.objects.map(objectKey));
					const canInclude = present.some(o => !inDropped.has(objectKey(o)));
					setCopyNotice({ message: present.length === 1 ? "That object is already on the map." : `${present.length} objects are already on the map.`, duplicates, include: !canInclude ? undefined : () => {
						setDroppedLayer(layer => addDroppedMembers(layer, present, date));
						setPickedLayer(droppedKey);
					} });
				} else setCopyNotice(current => current?.duplicates ? undefined : current);
			} else {
				setPickedLayer(objects[0]?.__apiName);
				setLayers((current) => current?.map((layer) => {
					const incoming = objects.filter((obj) => obj.__apiName === layer.type.apiName);
					return { ...layer, visible: layer.visible || !!incoming.length, objects: [...layer.objects, ...incoming.filter((obj) => !layer.objects.some((existing) => String(existing.__primaryKey) === String(obj.__primaryKey)))] };
				}));
			}
			setFollowKey(undefined);
			setSelected(objects[0]);
			setRail("selection");
			const overlays = objectGeometryOverlays(objects.length > 1 ? objects : [objects[0] as Obj], types);
			const next = fitMapPoints(overlays.flatMap((item) => item.geometry.vertices), mapArea.current?.getBoundingClientRect());
			if (next) setView((view) => overlays.length === 1 && overlays[0]?.geometry.kind === "point" ? { ...next, zoom: Math.max(view.zoom, 9) } : next);
		});
		return () => { active = false; };
	}, [input, layersReady, rememberDropped]);

	useEffect(() => {
		const controller = new AbortController();
		if (!layersRetry) setLayers(undefined);
		setLayersError(false);
		setLayersLoading(true);
		setFailedLayers([]);
		objectTypes()
			.then(async (types) => {
				const results = await Promise.allSettled(types.map(async (type) => ({ type, objects: await loadMapObjects(type.apiName, fetch, controller.signal) })));
				if (controller.signal.aborted) return;
				const loaded = results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
				const failed = types.filter((_, index) => results[index]?.status === "rejected");
				setFailedLayers(failed.map((type) => type.displayName));
				setLayersLoading(false);
				setLayers((previous) => {
					const retained = failed.flatMap((type) => previous?.filter((layer) => layer.type.apiName === type.apiName) ?? []);
					const available = [...loaded, ...retained];
					const hasAirports = available.some((layer) => layer.type.apiName === "airports");
					return [
						...loaded
							.filter((layer) => objectGeometryOverlays(layer.objects, [layer.type]).length > 0 || Object.values(layer.type.properties).some(property => ["geopoint", "geoshape"].includes(property.dataType.type)) || (layer.type.apiName === "flights" && hasAirports))
							.map((layer) => ({ ...layer, visible: previous?.find((existing) => existing.type.apiName === layer.type.apiName)?.visible ?? pendingLayerStates.current.find((state) => state.type === layer.type.apiName)?.visible ?? false, ...visualOf(layer.type.apiName, layer.type) })),
						...retained,
					];
				});
			})
			.catch(() => {
				if (controller.signal.aborted) return;
				setLayersLoading(false);
				setLayersError(true);
			});
		return () => controller.abort();
	}, [layersRetry]);

	const airports = useMemo(() => {
		const index = new Map<string, [number, number]>();
		for (const o of layers?.find((l) => l.type.apiName === "airports")?.objects ?? []) {
			const point = pointOf(o);
			if (point) index.set(String(o.code), point);
		}
		return index;
	}, [layers]);

	const timeOf = (o: Obj) => (typeof o.date === "string" ? o.date : undefined);
	const inRange = (o: Obj) => {
		const t = timeOf(o)?.slice(0, 10);
		return !range || !t || (t >= range[0] && t <= range[1]);
	};
	const matchesFacets = (o: Obj, type: ObjectType) => {
const day = typeof o.date === "string" ? o.date.slice(0, 10) : undefined;
if (dayRange && day && (day < dayRange[0] || day > dayRange[1])) return false;
return Object.entries(facets).every(([k, vs]) => !vs.length || vs.includes(facetKey(o, k, type)));
};
	const byType = useMemo(() => new Map(layers?.map(l => [l.type.apiName, l])), [layers]);
	const typeOfRow = (o: Obj, l: Layer) => byType.get(o.__apiName)?.type ?? l.type;
	const visibleMembers = useMemo(() => visibleLayerMembers(treeLayers, byType, lockedLayers), [treeLayers, byType, lockedLayers]);
	const visibleObjects = visibleMembers.filter(({ o, l }) => inRange(o) && matchesFacets(o, l.type) && matchesMapQuery(o, activeQuery, searchNow, [l.type]));
	const searchBounds = searchGeometry === "view" ? validMapBounds(viewBounds) : undefined;
	const searchReady = !!searchType && (!radiusEnabled || !!searchRadius) && (searchGeometry !== "view" || !!searchBounds) && (searchGeometry !== "draw" || !!searchPolygon) && (searchGeometry !== "select" || !!selectedSearchKeys?.length) && (dateMode !== "static" || !searchStart || !searchEnd || searchStart <= searchEnd);
	const searchDraft: MapQuery = {
		objectType: searchType,
		start: dateMode === "static" ? searchStart : "",
		end: dateMode === "static" ? searchEnd : "",
		title: searchTitle.trim() || "Untitled search",
		rollingDays: dateMode === "rolling" ? rollingDays : undefined,
		live: liveSearch,
		radius: radiusEnabled ? searchRadius : undefined,
		bounds: searchBounds,
		polygon: searchGeometry === "draw" ? searchPolygon : undefined,
		selectedKeys: searchGeometry === "select" ? selectedSearchKeys : undefined,
	};
	const searchCount = searchPane && searchReady ? mapQueryResults(layers?.find((layer) => layer.type.apiName === searchType)?.objects ?? [], searchDraft, Date.now(), layers?.map((layer) => layer.type)).length : 0;
	const pendingResults = pendingQuery ? mapQueryResults(layers?.find((layer) => layer.type.apiName === pendingQuery.objectType)?.objects ?? [], pendingQuery, searchNow, layers?.map((layer) => layer.type)) : [];
	const availableResults = selectMapResults(pendingResults, chosenResults);
	const facetItems = useMemo(() => visibleMembers.map(({ o, l }) => ({ o, type: l.type })), [visibleMembers]);

	useEffect(() => {
		if (mode !== "globe" || !playing) return;
		const timer = setInterval(() => setClock((c) => c + 1000 * speed), 1000);
		return () => clearInterval(timer);
	}, [mode, playing, speed]);

	const hit = (p: Projector, lonLat: [number, number]) => {
		const [x, y] = p.project(...lonLat);
		let best: { o: Obj; key: string; d: number } | undefined;
		for (const { o, key } of visibleObjects) {
			if (lockedLayers.has(key)) continue;
			const point = pointOf(o);
			if (!point) continue;
			const [px, py] = p.project(...point);
			const d = Math.hypot(px - x, py - y);
			if (d < Math.max(12, (layerAppearances[o.__apiName]?.size ?? 0) / 2) && (!best || d < best.d)) best = { o, key, d };
		}
		return best;
	};

	const finishDraft = useCallback(() => {
		if (creationMode && (tool === "line" || tool === "polygon")) {
			if (draft.length < (tool === "line" ? 2 : 3)) return;
			setObjectGeometry({ kind: tool, vertices: draft });
			setEditingObject(undefined);
			setDraft([]);
			setTool("select");
			setPanelOpen(true);
			setSide("layers");
			return;
		}
		const add = (kind: "line" | "polygon", label: string) =>
			setAnnotations((a) => [...a, { id: crypto.randomUUID(), kind, coords: draft, label: `${label} ${a.length + 1}`, color: "#FBB360" }]);
		if (tool === "line" && draft.length > 1) add("line", "Line");
		if (tool === "polygon" && draft.length > 2) {
			const id = crypto.randomUUID();
			setAnnotations((items) => [...items, { id, kind: "polygon", coords: draft, label: `Area ${items.length + 1}`, color: "#FBB360" }]);
			if (searchPane && searchGeometry === "draw" && validMapPolygon(draft)) {
				setDrawId(id);
				setTool("select");
			}
		}
		if (tool === "measure" && draft.length > 1) setMeasurement(draft);
		setDraft([]);
	}, [tool, draft, searchPane, searchGeometry, creationMode]);

	const [discardAction, setDiscardAction] = useState<() => void>();
	const [copyNotice, setCopyNotice] = useState<{ message: string; undo?: () => void; include?: () => void; duplicates?: Map<string, Set<string>> }>();
	const [noticeHeld, setNoticeHeld] = useState(false);
	useEffect(() => {
		if (!copyNotice || copyNotice.include) return;
		if (noticeHeld && copyNotice.undo) return;
		if (noticeHeld) setNoticeHeld(false);
		const timer = setTimeout(() => setCopyNotice(undefined), copyNotice.undo ? 8000 : 4000);
		return () => clearTimeout(timer);
	}, [copyNotice, noticeHeld]);
	const hasSelection = !!selected;
	useEffect(() => {
		const escapeSelection = (event: KeyboardEvent) => {
			if (following || event.key !== "Escape" || event.defaultPrevented || isComposingKey(event) || objectGeometry || searchPane || mapContext || pendingQuery || discardAction) return;
			const action = escapeMapAction(event.target, tool, draft.length, hasSelection);
			if (!action || action === "cancel") return;
			event.preventDefault();
			if (action === "tool") setTool("select");
			if (action === "deselect") setSelected(undefined);
		};
		addEventListener("keydown", escapeSelection);
		return () => removeEventListener("keydown", escapeSelection);
	}, [following, tool, draft.length, hasSelection, objectGeometry, searchPane, mapContext, pendingQuery, discardAction]);
	useEffect(() => {
		const key = (event: KeyboardEvent) => {
			if (following || event.defaultPrevented || isComposingKey(event)) return;
			const action = drawingKeyAction(event.key, event.target, tool, draft.length);
			if (!action) return;
			event.preventDefault();
			if (action === "cancel") setDraft([]);
			if (action === "undo") setDraft((points) => points.slice(0, -1));
			if (action === "finish") finishDraft();
		};
		addEventListener("keydown", key);
		return () => removeEventListener("keydown", key);
	}, [following, finishDraft, tool, draft.length]);
	const centerSelection = useRef<() => void>(() => {});
	centerSelection.current = () => {
		if (following) return;
		if (!selected) { fitAll(); return; }
		const geometry = objectGeometryOverlays([selected], selectedType ? [selectedType] : []);
		const vertices = geometry.flatMap(item => item.geometry.vertices);
		const point = vertices.length === 1 ? vertices[0] : pointOf(selected);
		const next = vertices.length > 1 ? fitMapPoints(vertices, mapArea.current?.getBoundingClientRect()) : undefined;
		if (next) { setFollowKey(undefined); setView(next); return; }
		if (!point) return;
		setFollowKey(undefined);
		setView((v) => ({ ...v, lon: point[0], lat: point[1] }));
	};
	useEffect(() => {
		const key = (event: KeyboardEvent) => {
			if (event.key !== "0" || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented || isComposingKey(event)) return;
			if (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.closest("input, textarea, select, [contenteditable], [role=dialog], [role=alertdialog]"))) return;
			event.preventDefault();
			centerSelection.current();
		};
		addEventListener("keydown", key);
		return () => removeEventListener("keydown", key);
	}, []);

	const mapSignature = (items: unknown, query: unknown, dropped?: DroppedLayer, appearances: Record<string, LayerAppearance> = {}) => JSON.stringify([items, query ?? null, dropped, appearances]);
	const savedSignature = useRef(mapSignature([], undefined));
	const savedLayerSettings = useRef(layerSettingsSignature({}, {}, new Set()));
	const annotationDraft = editingAnnotation ?? promotionAnnotation.current;
	const mapDirty = objectFormDirty || layerSettingsSignature(layerNames, layerDescriptions, lockedLayers) !== savedLayerSettings.current || mapSignature(annotations, activeQuery, droppedLayer, layerAppearances) !== savedSignature.current || !!annotationDraft && !!objectGeometry && JSON.stringify(annotationDraft.coords) !== JSON.stringify(objectGeometry.vertices);
	const unloadRisk = !readOnly && (mapDirty || draft.length > 0 || savePending || objectSaving || saveOutcomeUnknown);
	useEffect(() => {
		if (!unloadRisk) return;
		const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
		addEventListener("beforeunload", warn);
		return () => removeEventListener("beforeunload", warn);
	}, [unloadRisk]);
	const guardDiscard = (action: () => void) => {
		if (mapDirty) setDiscardAction(() => action);
		else action();
	};

	const saveMap = async (copy = false) => {
		if (saveOutcomeUnknown && (copy || !map)) return;
		if (annotationDraft && objectGeometry && validateObjectGeometry(objectGeometry)) {
			setCopyNotice({ message: "Finish editing the annotation before saving the map." });
			return;
		}
		const savedAnnotations = annotationDraft && objectGeometry ? annotations.map(item => item.id === annotationDraft.id ? { ...item, coords: objectGeometry.vertices } : item) : annotations;
		const token = saveGate.current.start();
		if (token === undefined) return;
		basemapChosen.current = true;
		const requestedLocation = location.href;
		const requestedRoute = saveRouteGeneration.current;
		setSavePending(true);
		if (!saveOutcomeUnknown) setSaveError("");
		try {
			const body = { title: copy && map ? `${title} copy` : title, view, annotations: savedAnnotations, basemap: basemap.id, droppedLayer: droppedLayer ?? null, layers: layers && treeLayers.map((l) => ({ type: l.type.apiName, visible: l.visible, ...(lockedLayers.has(l.type.apiName) ? { locked: true } : {}), ...(layerNames[l.type.apiName] ? { name: layerNames[l.type.apiName] } : {}), ...(layerDescriptions[l.type.apiName] ? { description: layerDescriptions[l.type.apiName] } : {}), ...(layerAppearances[l.type.apiName] ? { appearance: layerAppearances[l.type.apiName] } : {}) })), live: liveIds, query: activeQuery ?? null, filters: { range: range ?? null, days: dayRange ?? null, facets } };
			const result = map && !copy ? await saved.update("maps", map.id, body) : await saved.create("maps", body);
			if (!saveGate.current.current(token) || saveRouteGeneration.current !== requestedRoute || location.href !== requestedLocation) return;
			if (copy && map) history.pushState(null, "", `${location.pathname}?map=${encodeURIComponent(result.id)}`);
			savedSignature.current = mapSignature(savedAnnotations, activeQuery, droppedLayer, layerAppearances);
			if (body.layers) savedLayerSettings.current = layerSettingsSignature(layerNames, layerDescriptions, lockedLayers);
			if (annotationDraft && objectGeometry) {
				const savedDraft = { ...annotationDraft, coords: objectGeometry.vertices };
				setAnnotations(items => items.map(item => item === annotationDraft ? savedDraft : item));
				setEditingAnnotation(current => current === annotationDraft ? savedDraft : current);
				if (promotionAnnotation.current === annotationDraft) promotionAnnotation.current = savedDraft;
			}
			setMap(result);
			setTitle(current => current === title ? String(result.title) : current);
		} catch {
			if (saveGate.current.current(token) && saveRouteGeneration.current === requestedRoute && location.href === requestedLocation) {
				if (copy || !map) { setSaveOutcomeUnknown(true); setSaveError("Could not confirm the map was saved. Check Gaia home before creating another map."); }
				else if (!saveOutcomeUnknown) setSaveError("Map could not be saved.");
			}
		} finally {
			if (saveGate.current.current(token)) setSavePending(false);
			saveGate.current.finish(token);
		}
	};

	const openMap = (m: Saved) => {
		mapGeneration.current++;
		const restoredDrop = restoreDroppedLayer(m.droppedLayer);
		setDroppedLayer(restoredDrop);
		setDropCache(new Map());
		setPickedLayer(undefined);
		setCopyNotice(undefined);
		setNoticeHeld(false);
		finishMapRetry();
		setMapLoadError(false);
		setTool("select");
		setMapContext(undefined);
		closeObjectEditor();
		saveGate.current.reset();
		setSavePending(false);
		if (!saveOutcomeUnknown) setSaveError("");
		setMap(m);
		setTitle(String(m.title));
		setActiveQuery(restoreMapQuery(m.query));
		const appearances = restoreMapLayerAppearances(m.layers);
		savedSignature.current = mapSignature(restoreMapAnnotations(m.annotations), restoreMapQuery(m.query), restoredDrop, appearances);
		savedLayerSettings.current = layerSettingsSignature(restoreMapLayerNames(m.layers), restoreMapLayerDescriptions(m.layers), restoreMapLayerLocks(m.layers));
		setLayerAppearances(appearances);
		setPendingQuery(undefined);
		const restored = restoreSavedFilters(m.filters);
		setRange(restored.range);
		setDayRange(restored.days);
		setFacets(restored.facets);
		setSearchNow(Date.now());
		setSearchPane(false);
		const savedView = restoreMapView(m.view);
		if (savedView) setView(savedView);
		setAnnotations(restoreMapAnnotations(m.annotations));
		setMeasurement([]);
		setDraft([]);
		setBasemap(basemaps.find((b) => b.id === m.basemap) ?? basemaps[0]);
		setLiveIds(restoreMapLiveSources(m.live));
		setLockedLayers(restoreMapLayerLocks(m.layers));
		setLayerNames(restoreMapLayerNames(m.layers));
		setLayerDescriptions(restoreMapLayerDescriptions(m.layers));
		setDescribingLayer(undefined);
		setRenamingLayer(undefined);
		const states = restoreMapLayerVisibility(m.layers);
		pendingLayerStates.current = states;
		setLayers((current) => current && applyMapLayerVisibility(current, states));
	};
	const mapFile = useArtifactFile("maps", map?.id, (loaded) => {
		const active = document.activeElement instanceof HTMLElement && document.activeElement !== document.body && !document.activeElement.closest(".gx-object-pane") ? document.activeElement : null;
		openMap(loaded);
		if (active?.isConnected) active.focus();
	}, setTitle, () => { finishMapRetry(); setMapLoadError(true); });

	const fitAll = () => {
		const next = fitMapPoints([
			...objectOverlays.flatMap(item => item.geometry.vertices),
			...annotations.flatMap(item => item.coords),
			...activeLive.flatMap(source => geometryPoints(liveData[source.id]?.features)),
		], mapArea.current?.getBoundingClientRect());
		if (!next) return;
		setFollowKey(undefined);
		setView(next);
	};

	const exportMap = () => {
		const data = mapGeoJson(visibleObjects.map(({ o }) => o), annotations, (layers ?? []).map(layer => layer.type));
		const link = document.createElement("a");
		const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/geo+json" }));
		link.href = url;
		link.download = geoJsonFilename(title);
		link.click();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	};

	const unlockedKeys = unlockedMapLayerKeys(visibleObjects, lockedLayers);
	const objectOverlays = objectGeometryOverlays(visibleObjects.map(({ o }) => o), (layers ?? []).map(layer => layer.type));
	const styledGeometryPoints = new Set(objectOverlays.filter(({ property, geometry, object }) => property && geometry.kind === "point" && layerAppearances[object.__apiName]).map(({ object }) => JSON.stringify([object.__apiName, object.__primaryKey])));
	const editableOverlays = objectOverlays.filter(item => item.property && objectActions.some(action => action.modify && action.objectType.apiName === item.object.__apiName && action.geometryProperty === item.property));
	const editableOverlay = (object: Obj, property?: string) => editableOverlays.find(item => item.object.__apiName === object.__apiName && item.object.__primaryKey === object.__primaryKey && (!property || item.property === property));
	const editableObjects = new Set(editableOverlays.map(item => item.object));
	const editObject = (object: Obj, property?: string) => {
		if (objectGeometry || readOnly || following) return;
		const overlay = editableOverlay(object, property);
		if (!overlay) return;
		setCreationMode(true);
		setObjectGeometry(overlay.geometry);
		setEditingObject(object);
		setEditingProperty(overlay.property);
		setDraft([]);
		setTool("select");
		setPanelOpen(true);
		setSide("layers");
	};
	const removeAnnotations = (match: (annotation: Annotation) => boolean) => {
		const removed = annotations.filter(match);
		if (!removed.length) return;
		setAnnotations((all) => all.filter((item) => !match(item)));
		const restore = () => setAnnotations((all) => undoAnnotationRemoval(all, annotations, removed));
		setCopyNotice({ message: removed.length === 1 ? `Deleted ${removed[0]?.label}. ` : `Deleted ${removed.length} annotations. `, undo: restore });
	};
	const editAnnotation = (annotation: Annotation) => {
		if (readOnly || following || objectSaving || savePending || objectGeometry) return;
		annotationFocus.current = false;
		setEditingAnnotation(annotation);
		const vertices = annotation.kind === "polygon" && annotation.coords.length > 3 && annotation.coords[0][0] === annotation.coords.at(-1)?.[0] && annotation.coords[0][1] === annotation.coords.at(-1)?.[1] ? annotation.coords.slice(0, -1) : annotation.coords;
		setObjectGeometry({ kind: annotation.kind, vertices });
		setEditingObject(undefined);
		setEditingProperty(undefined);
		setSearchPane(false);
		setDraft([]);
		setTool("select");
		setPanelOpen(true);
		setSide("layers");
	};
	const promoteAnnotation = (annotation: Annotation) => {
		if (annotation.kind !== "point" && annotation.coords.length < (annotation.kind === "line" ? 2 : 3)) return;
		promotionAnnotation.current = editingAnnotation;
		setEditingAnnotation(undefined);
		promoting.current = true;
		setCreationMode(true);
		setCreationType("");
		setSearchPane(false);
		setObjectGeometry({ kind: annotation.kind, vertices: annotation.coords });
		setEditingObject(undefined);
		setEditingProperty(undefined);
		setDraft([]);
		setTool("select");
		setPanelOpen(true);
		setSide("layers");
	};
	const objectSaved = (object: Obj) => {
		const action = objectActions.find(item => item.objectType.apiName === object.__apiName);
		if (action) setLayers(current => {
			const existing = current?.find(layer => layer.type.apiName === object.__apiName);
			const updated = { ...(existing ?? { type: action.objectType, ...visualOf(object.__apiName, action.objectType) }), visible: true, objects: [...(existing?.objects.filter(item => item.__primaryKey !== object.__primaryKey) ?? []), object] };
			return [...(current?.filter(layer => layer.type.apiName !== object.__apiName) ?? []), updated];
		});
		setTab("layers");
		setExpanded(current => new Set([...current, object.__apiName]));
		closeObjectEditor();
		pickObject(object);
	};
	const scale = scaleBar(view);
	const selectedType = selected && byType.get(selected.__apiName)?.type;
	const selectedLayers = useMemo(() => selected ? treeLayers.filter(l => l.objects.some(o => sameMapObject(o, selected))) : [], [treeLayers, selected]);
	const selectedLayer = selectedLayers.find(l => l.type.apiName === pickedLayer) ?? selectedLayers.find(l => l.visible) ?? selectedLayers[0] ?? (selected && byType.get(selected.__apiName));
	const selectedLiveId = typeof selected?.__liveSourceId === "string" ? selected.__liveSourceId : undefined;
	const flightDates = layers?.find((l) => l.type.apiName === "flights")?.objects.map(timeOf).filter((d): d is string => !!d) ?? [];
	const searching = !!filter.trim();
	const toggleLayer = (apiName: string) => apiName === droppedKey ? setDroppedLayer(layer => layer && { ...layer, visible: !layer.visible }) : setLayers((all) => all?.map((x) => (x.type.apiName === apiName ? { ...x, visible: !x.visible } : x)));
	const toggleExpanded = (key: string) => setExpanded((current) => toggleTreeExpansion(current, key));
	const toggleLayerExpanded = (key: string) => {
		if (searching) setSearchCollapsed((current) => toggleTreeExpansion(current, key));
		else toggleExpanded(key);
	};
	const openSearchPane = (type?: string, fresh = !!type) => {
		if (annotationDraft) return;
		const opener = document.activeElement;
		searchReturn.current = opener instanceof HTMLElement && opener.closest(".gx-left") ? opener.getAttribute("aria-label") ?? opener.textContent?.trim() ?? "" : undefined;
		closeObjectEditor();
		setCreationMode(false);
		const draft = mapQueryDraft(fresh ? undefined : activeQuery, type ?? layers?.[0]?.type.apiName ?? "", view);
		setPanelOpen(true);
		setSide("layers");
		setSearchType(draft.objectType);
		setDrawId(draft.polygon ? "" : searchPolygons.at(-1)?.id ?? "");
		setSavedSearchPolygon(draft.polygon);
		setSearchGeometry(draft.bounds ? "view" : draft.polygon ? "draw" : draft.selectedKeys ? "select" : "all");
		setSearchStart(draft.start);
		setSearchEnd(draft.end);
		setSearchTitle(draft.title);
		setDateMode(draft.dateMode);
		setRollingDays(draft.rollingDays);
		setLiveSearch(draft.live);
		setRadiusEnabled(draft.radiusEnabled);
		setRadiusLon(draft.lon);
		setRadiusLat(draft.lat);
		setRadiusKm(draft.km);
		setSearchPane(true);
	};

	const cancelSearchDrawing = () => {
		if (searchGeometry !== "draw" || tool !== "polygon") return;
		setDraft([]);
		setTool("select");
	};
	const changeSearchGeometry = (geometry: typeof searchGeometry) => {
		if (geometry !== "draw") cancelSearchDrawing();
		if (geometry === "select") {
			setDraft([]);
			setTool("select");
		}
		setSearchGeometry(geometry);
	};
	const restoreSearchFocus = () => {
		const target = searchReturn.current;
		requestAnimationFrame(() => {
			if (document.activeElement !== document.body) return;
			const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>(".gx-left button"));
			const trigger = target && buttons.find((button) => (button.getAttribute("aria-label") ?? button.textContent?.trim()) === target);
			(trigger ?? document.querySelector<HTMLInputElement>(".gx-left input"))?.focus();
		});
	};
	const closeSearchPane = (restoreFocus = true) => {
		cancelSearchDrawing();
		setSearchPane(false);
		if (restoreFocus) restoreSearchFocus();
	};

	const previewSearch = () => {
		if (!searchReady) return;
		setSearchNow(Date.now());
		setPendingQuery(searchDraft);
		setChosenResults(new Set());
		closeSearchPane(false);
	};

	const clearMap = () => {
		mapGeneration.current++;
		setDroppedLayer(undefined);
		setDropCache(new Map());
		setPickedLayer(undefined);
		setCopyNotice(undefined);
		setNoticeHeld(false);
		finishMapRetry();
		setMapLoadError(false);
		setTool("select");
		setMapContext(undefined);
		closeObjectEditor();
		pendingLayerStates.current = [];
		saveGate.current.reset();
		setSavePending(false);
		if (!saveOutcomeUnknown) setSaveError("");
		setActiveQuery(undefined);
		savedSignature.current = mapSignature([], undefined);
		savedLayerSettings.current = layerSettingsSignature({}, {}, new Set());
		setRange(undefined);
		setDayRange(undefined);
		setFacets({});
		setSearchPane(false);
		setPendingQuery(undefined);
		basemapChosen.current = false;
		updateBasemap(latestDefaultBasemap.current);
		setMap(undefined);
		setTitle("Untitled map");
		setAnnotations([]);
		setMeasurement([]);
		setDraft([]);
		setView(defaultView);
		setLiveIds([]);
		setLayers((current) => current?.map((layer) => ({ ...layer, visible: false })));
		setLockedLayers(new Set());
		setLayerNames({});
		setLayerDescriptions({});
		setLayerAppearances({});
		setDescribingLayer(undefined);
		setRenamingLayer(undefined);
		setSelected(undefined);
		setRail(undefined);
		setTab("layers");
	};
	const newMap = () => {
		const params = new URLSearchParams(location.search);
		const keys = ["map", "new", "source", "home", "object"];
		const fresh = keys.some(key => params.has(key));
		for (const key of keys) params.delete(key);
		const query = params.toString();
		const href = `${location.pathname}${query ? `?${query}` : ""}${location.hash}`;
		if (fresh || map) history.pushState(null, "", href);
		clearMap();
		focusTitle();
	};
	useEffect(() => {
		const sync = () => {
			const params = new URLSearchParams(location.search);
			if (!params.has("map") && !params.has("home")) clearMap();
		};
		addEventListener("popstate", sync);
		return () => removeEventListener("popstate", sync);
	});
	useEffect(() => {
		const params = new URLSearchParams(location.search);
		if (params.get("new") !== "1") return;
		params.delete("new");
		const query = params.toString();
		history.replaceState(history.state, "", `${location.pathname}${query ? `?${query}` : ""}${location.hash}`);
		focusTitle();
	}, []);
	const addLayerButton = useRef<HTMLButtonElement>(null);
	const showLayers = () => {
		setMode("map");
		setPanelOpen(true);
		setSide("layers");
		setTab("layers");
	};
	const leftSearchKey = (event: ReactKeyboardEvent<HTMLInputElement>, value: string, setValue: (next: string) => void) => {
		if (event.key !== "Escape" || isComposingKey(event.nativeEvent)) return;
		event.preventDefault();
		event.stopPropagation();
		if (value) {
			setValue("");
			return;
		}
		event.currentTarget.blur();
	};
	useEffect(() => {
		const key = (event: KeyboardEvent) => {
			if (!isSearchShortcut(event)) return;
			const input = document.querySelector<HTMLInputElement>(".gx-left .gx-left-search input");
			if (!input) return;
			event.preventDefault();
			input.focus();
			input.select();
		};
		addEventListener("keydown", key);
		return () => removeEventListener("keydown", key);
	}, []);
	const saveShortcut = useRef<() => void>(() => {});
	saveShortcut.current = () => {
		if (following || pendingQuery || discardAction || objectSaving) return;
		void saveMap();
	};
	useEffect(() => {
		const key = (event: KeyboardEvent) => {
			if (readOnly || !isSaveShortcut(event)) return;
			if (event.target instanceof HTMLElement && event.target.closest("[role=dialog], .bp6-alert")) return;
			event.preventDefault();
			saveShortcut.current();
		};
		addEventListener("keydown", key);
		return () => removeEventListener("keydown", key);
	}, []);
	useCommands(following ? {} : { save: () => saveMap(), "save-as": () => saveMap(true), new: () => guardDiscard(newMap), add: () => { if (annotationDraft) return; showLayers(); requestAnimationFrame(() => addLayerButton.current?.click()); }, search: () => { if (annotationDraft) return; showLayers(); openSearchPane(); }, "create-object": () => { if (annotationDraft) return; closeObjectEditor(); setMode("map"); setCreationMode(true); setSearchPane(false); requestAnimationFrame(() => objectToolbar.current?.focus()); }, globe: () => setMode((m) => (m === "globe" ? "map" : "globe")), timeline: () => setTimeline((t) => !t), altitude: () => setAltitude((a) => !a), list: () => setRail("list") });

	const tools: { id: string; icon: IconName; label: string; run?: () => void }[] = [
		{ id: "fit", icon: "zoom-to-fit", label: "Zoom to all layers", run: fitAll },
		{ id: "point", icon: "map-marker", label: "Draw point" },
		{ id: "polygon", icon: "widget", label: "Draw polygon" },
		{ id: "line", icon: "grid", label: "Draw line" },
		{ id: "erase", icon: "eraser", label: "Clear annotations", run: () => { removeAnnotations(() => true); setMeasurement([]); setDraft([]); } },
		{ id: "measure", icon: "send-message", label: "Measure distance" },
		{ id: "export", icon: "export", label: "Export as GeoJSON", run: exportMap },
	].filter((t) => !readOnly || t.id === "fit");

	const tabs = [
		["layers", "layers", "Map layers"],
		["sources", "database", "Data sources"],
	] as const satisfies readonly (readonly [string, IconName, string])[];
	const shownTabs = tabs.filter(([id]) => !readOnly || id === "layers");

	const rails = [
		["selection", "notifications", "Selection"],
		["list", "list-detail-view", "Object list"],
		["chat", "chat", "Comments"],
	] as const satisfies readonly (readonly [string, IconName, string])[];
	const shownRails = rails.filter(([id]) => !readOnly || id !== "chat");

	return (
		<div className="gx-gaia" data-following={following}>
			<div className="gx-gaia-body">
			{!following && <>
			{mode === "globe" && (
				<nav className={`gx-side-rail${panelOpen && side === "filters" ? " gx-navy" : ""}`} aria-label="Panels">
					{(
						[
							["layers", "layers", "Map layers"],
							["filters", "filter", "Filters"],
							["board", "column-layout", "Board"],
							["tracks", "locate", "Live tracks"],
						] as const
					).filter(([id]) => !readOnly || id === "layers" || id === "filters").map(([id, icon, label]) => (
						<Button variant="minimal" key={id} ref={id === "tracks" ? trackRail : id === "filters" ? filtersRail : undefined} aria-label={label} aria-pressed={side === id && panelOpen} title={label} className={`gx-side-btn${side === id && panelOpen ? " gx-on" : ""}`}onClick={() => {
										if (side === id) {
											setPanelOpen((o) => !o);
											return;
										}
										setSide(id);
										setPanelOpen(true);
									}}>
							<IconFor name={icon} size={16} />
						</Button>
					))}
					<span className="gx-toolbar-spacer" />
					<Button variant="minimal"aria-label="Back to map workspace" title="Back to map workspace" className="gx-side-btn" onClick={() => setMode("map")}>
						<IconFor name="map" size={16} />
					</Button>
				</nav>
			)}
			{panelOpen && mode === "globe" && side === "filters" && <FilterPanel items={facetItems} loading={layersLoading} unavailable={!!layersError || failedLayers.length > 0} facets={facets} onFacets={setFacets} days={dayRange} onDays={setDayRange} onClose={() => { setPanelOpen(false); filtersRail.current?.focus(); }} />}
			{trackPanelOpen && <TracksPanel tracks={tracks} followKey={followKey} request={trackRequest} onRequestDone={() => { if (trackRequest) dispatchTrackRequest({ type: "done", request: trackRequest }); }} selectedKey={selected?.__apiName === "live-source" ? JSON.stringify([selected.__liveSourceId, selected.__primaryKey]) : undefined} onFollow={setFollowKey} trailKeys={trailKeys} onTrail={(key) => setTrailKeys((current) => toggleTrail(current, key))} onSelect={(track) => pickObject(liveSelection({ id: track.id, name: track.name, props: track.props, sourceId: track.sourceId, source: track.source, lon: track.lon, lat: track.lat }))} onCenter={(track) => { setFollowKey(undefined); setView((v) => ({ ...v, lon: track.lon, lat: track.lat })); }}
				loading={trackSources(activeLive).some((s) => !liveData[s.id] || liveData[s.id]?.loading)} error={trackSources(activeLive).map((s) => liveData[s.id]?.error).find(Boolean)}
				onClose={() => { setPanelOpen(false); trackRail.current?.focus(); }} onRetry={() => setRetry((n) => n + 1)} onLayers={() => { setSide("layers"); setTab("layers"); }} />}
			{panelOpen && mode === "globe" && side === "board" && (
				<BoardPanel
					onPick={(c) => {
						const o = layers?.flatMap((l) => l.objects).find((x) => x.__apiName === c.type && String(x.__primaryKey) === c.pk);
						if (!o) return;
						pickObject(o);
						const type = byType.get(o.__apiName)?.type;
						const vertices = objectGeometryOverlays([o], type ? [type] : []).flatMap((overlay) => overlay.geometry.vertices);
						if (!vertices.length) return;
						setFollowKey(undefined);
						setView((v) => focusObjectView(v, vertices) ?? v);
					}}
				/>
			)}
			</>}
			{(panelOpen && (mode === "map" || side === "layers") || !!objectGeometry) && (
				<aside className="gx-left" aria-label="Map layers" inert={following || undefined} style={following || !panelOpen || mode === "globe" && side !== "layers" ? { display: "none" } : undefined}>
					{objectGeometry && editingAnnotation ? <GaiaAnnotationEditor annotation={editingAnnotation} geometry={objectGeometry} focusOnMount={annotationFocus.current} canPromote={objectActions.some(action => action.geometryType === (editingAnnotation.kind === "point" ? "geopoint" : "geoshape"))} onCancel={closeAnnotationEditor} onSave={() => { setAnnotations(items => items.map(item => item.id === editingAnnotation.id ? { ...item, coords: objectGeometry.vertices } : item)); closeAnnotationEditor(); }} onPromote={() => promoteAnnotation({ ...editingAnnotation, coords: objectGeometry.vertices })} /> : objectGeometry ? <GaiaObjectPane key={`${editingObject?.__apiName ?? "new"}:${editingObject?.__primaryKey ?? creationType}`} focusOnMount={promoting.current} geometry={objectGeometry} candidates={objectActions} loading={objectActionsLoading} error={objectActionsError} initialType={creationType} existing={editingObject} existingProperty={editingObject && editingProperty} onBusyChange={setObjectSaving} onDirtyChange={setObjectFormDirty} onRetry={() => setObjectActionsRetry(value => value + 1)} onClose={promoting.current ? cancelPromotion : closeObjectEditor} onSaved={objectSaved} /> : <>
					{!searchPane && <Tabs id="gx-gaia-tabs" className="gx-tabs" selectedTabId={tab} onChange={(id) => setTab(id as typeof tab)}>
{shownTabs.map(([id, icon, label]) => (
<Tab key={id} id={id} icon={icon} title={label} className="gx-tab" />
))}
</Tabs>}
{searchPane ? (
						<div className="gx-geo-search" aria-label="Search for objects" onKeyDown={(event) => {
							if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
							event.preventDefault();
							event.stopPropagation();
							closeSearchPane();
						}}>
							<div className="gx-geo-search-head"><Button variant="minimal" icon="arrow-left" aria-label={tab === "sources" ? "Back to data sources" : "Back to map layers"} onClick={() => closeSearchPane()} /> Search for <Button variant="minimal" icon="cross" aria-label="Close search" onClick={() => closeSearchPane()} /></div>
							<div className="gx-geo-search-modes gx-geo-search-areas">
								<Button variant="minimal" icon="globe" text="All" aria-pressed={searchGeometry === "all"} active={searchGeometry === "all"} onClick={() => changeSearchGeometry("all")} />
								<Button variant="minimal" icon="zoom-to-fit" text="View" aria-pressed={searchGeometry === "view"} active={searchGeometry === "view"} disabled={!viewBounds} onClick={() => changeSearchGeometry("view")} />
								<Button variant="minimal" icon="widget" text="Draw" aria-pressed={searchGeometry === "draw"} active={searchGeometry === "draw"} onClick={() => changeSearchGeometry("draw")} />
								<Button variant="minimal" icon="select" text="Select" aria-pressed={searchGeometry === "select"} active={searchGeometry === "select"} onClick={() => changeSearchGeometry("select")} />
							</div>
							<div className="gx-geo-search-count">{searchCount} {searchCount === 1 ? "result" : "results"}</div>
							<div className="gx-geo-search-subhead">Search for</div>
							<label htmlFor="gx-query-object-type">Object type *</label>
							<HTMLSelect id="gx-query-object-type" ref={searchTypeField} fill aria-label="Search object type" value={searchType} onChange={(event) => setSearchType(event.currentTarget.value)}>
								<option value="">Select an object type</option>
								{layers?.map((layer) => <option key={layer.type.apiName} value={layer.type.apiName}>{layer.type.displayName}</option>)}
							</HTMLSelect>
							{searchGeometry === "select" && !selectedSearchKeys?.length && <span role="status">Select an object of this type on the map.</span>}
							{searchGeometry === "draw" && <>
								<HTMLSelect fill aria-label="Search polygon" value={drawId} onChange={(event) => setDrawId(event.currentTarget.value)}>
									<option value="" disabled={!savedSearchPolygon}>{savedSearchPolygon ? "Saved search area" : "Select a polygon"}</option>
									{searchPolygons.map((annotation) => <option key={annotation.id} value={annotation.id}>{annotation.label}</option>)}
								</HTMLSelect>
								{tool === "polygon" ? <Button text="Cancel drawing" onClick={() => { setDraft([]); setTool("select"); }} /> : <Button text="Draw new area" icon="widget" onClick={() => { setDraft([]); setTool("polygon"); }} />}
							</>}
							<label>Intrinsic date</label>
							<div className="gx-geo-search-modes">
								<Button variant="minimal" text="Static range" aria-pressed={dateMode === "static"} active={dateMode === "static"} onClick={() => setDateMode("static")} />
								<Button variant="minimal" text="Rolling window" rightIcon={<IconFor name="feed" size={14} />} aria-pressed={dateMode === "rolling"} active={dateMode === "rolling"} onClick={() => setDateMode("rolling")} />
							</div>
							{dateMode === "static" ? (
								<div className="gx-geo-search-dates">
									<InputGroup type="date" aria-label="Start date" inputRef={startField} value={searchStart} onValueChange={setSearchStart} rightElement={<Button variant="minimal" icon="cross" aria-label="Clear start date" disabled={!searchStart} onClick={() => { setSearchStart(""); startField.current?.focus(); }} />} />
									<InputGroup type="date" aria-label="End date" inputRef={endField} value={searchEnd} onValueChange={setSearchEnd} rightElement={<Button variant="minimal" icon="cross" aria-label="Clear end date" disabled={!searchEnd} onClick={() => { setSearchEnd(""); endField.current?.focus(); }} />} />
								</div>
							) : <InputGroup type="number" min={1} aria-label="Rolling days" value={String(rollingDays)} onValueChange={(value) => setRollingDays(Math.max(1, Number(value) || 1))} />}
							<Switch label="Live update search results" checked={liveSearch} onChange={(event) => setLiveSearch(event.currentTarget.checked)} />
							<Switch label="Within a radius" checked={radiusEnabled} onChange={(event) => { setRadiusEnabled(event.currentTarget.checked); const point = selected && pointOf(selected); setRadiusLon(String(point?.[0] ?? view.lon)); setRadiusLat(String(point?.[1] ?? view.lat)); }} />
							{radiusEnabled && <div className="gx-geo-search-dates">
								<InputGroup type="number" aria-label="Center longitude" value={radiusLon} onValueChange={setRadiusLon} />
								<InputGroup type="number" aria-label="Center latitude" value={radiusLat} onValueChange={setRadiusLat} />
								<InputGroup type="number" min={0.001} aria-label="Radius in kilometers" value={radiusKm} onValueChange={setRadiusKm} />
							</div>}
							<label htmlFor="gx-query-title">Search title</label>
							<InputGroup id="gx-query-title" value={searchTitle} onValueChange={setSearchTitle} placeholder="Untitled search" onKeyDown={(event) => {
								if (event.key === "Enter" && !event.repeat) titleEnterComposing.current = event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
							}} onKeyUp={(event) => {
								if (event.key !== "Enter") return;
								const composing = titleEnterComposing.current || event.nativeEvent.isComposing;
								titleEnterComposing.current = false;
								if (!composing) previewSearch();
							}} />
							<div className="gx-geo-search-actions">
								<Button text="Cancel" onClick={() => closeSearchPane()} />
								<Button text="Search" intent="primary" disabled={!searchReady} onClick={previewSearch} />
							</div>
						</div>
					) : tab === "sources" ? <InputGroup className="gx-left-search" leftIcon="search" value={sourceFilter} onValueChange={setSourceFilter} onKeyDown={(event) => leftSearchKey(event, sourceFilter, setSourceFilter)} placeholder="Search object types..." aria-label="Search object types" /> : readOnly ? null : <InputGroup className="gx-left-search" leftIcon="search" value={filter} onValueChange={setFilter} onKeyDown={(event) => leftSearchKey(event, filter, setFilter)} placeholder="Search this map..." aria-label="Search this map" />}
					{!searchPane && <div className="gx-tree">
						{mapRetryPending && <output className="gx-pad"><Spinner size={16} /> Loading saved map</output>}
						{mapLoadError && <div className="gx-tree-load-error" role="alert"><IconFor name="warning-sign" /><span>Saved map could not be loaded.</span><Button variant="minimal" text="Retry" onClick={(event) => retrySavedMap(event.currentTarget)} /></div>}
						{layersLoading && !layers && <Spinner size={20} className="gx-pad" />}
						{failedLayers.length > 0 && (
							<div className="gx-tree-load-error" role="alert">
								<IconFor name="warning-sign" />
								<span>{failedLayers.length === 1 ? `${failedLayers[0]} could not be loaded.` : `${failedLayers.length} layers could not be loaded.`}</span>
								<Button variant="minimal" text="Retry" onClick={(event) => retryLayers(event.currentTarget)} />
							</div>
						)}
						{layersError && (
							<div className="gx-tree-load-error" role="alert">
								<IconFor name="warning-sign" />
								<span>Map layers could not be loaded.</span>
								<Button variant="minimal" text="Retry" onClick={(event) => retryLayers(event.currentTarget)} />
							</div>
						)}
						{tab === "layers" && (
							<>
								{!readOnly && (
									<div className="gx-layer-actions">
										<AddLayerMenu
											sources={liveSources}
											active={liveIds}
											onToggle={(source) => toggleLive(source.id)}
											onCreated={(id) => {
												reloadSources();
												setLiveIds((ids) => [...ids, id]);
											}}
											button={<Button ref={addLayerButton} variant="minimal" size="small" icon="add" text="Add layer" />}
										/>
										<Button variant="minimal" size="small" icon="search-template" text="Search for objects" onClick={() => openSearchPane()} />
									</div>
								)}
								{!layersLoading && !treeLayers.length && !failedLayers.length && !activeLive.length && (
									<NonIdealState className="gx-layer-empty" icon="layers" title="No layers yet" description="Layers show objects with a location and live feeds on the map." action={readOnly ? undefined : <Button icon="add" text="Add layer" onClick={() => addLayerButton.current?.click()} />} />
								)}
								{treeLayers
									.filter((l) => (l.type.apiName === droppedKey ? !activeQuery || l.objects.some(o => o.__apiName === activeQuery.objectType) : queryLayerVisible(l.type, activeQuery)) && matchesMapSearch(l.type, l.objects.filter((o) => inRange(o) && matchesFacets(o, typeOfRow(o, l)) && matchesMapQuery(o, activeQuery, searchNow, [typeOfRow(o, l)])), filter, o => typeOfRow(o, l)))
									.map((l) => {
										const key = l.type.apiName;
										const filtered = l.objects.filter((o) => inRange(o) && matchesFacets(o, typeOfRow(o, l)) && matchesMapQuery(o, activeQuery, searchNow, [typeOfRow(o, l)]));
										const matches = mapSearchObjects(l.type, filtered, filter, o => typeOfRow(o, l));
										const isOpen = treeExpansion(expanded, filter, searchCollapsed, key);
										const active = selectedLayer?.type.apiName === key;
										const repeated = (o: Obj) => copyNotice?.duplicates?.get(o.__apiName)?.has(String(o.__primaryKey));
										const duplicates = copyNotice?.duplicates && l.objects.some(repeated);
										const limit = treeLimits.get(key) ?? 200;
										const layerLabel = layerNames[key] ?? l.type.pluralDisplayName ?? l.type.displayName;
										const layerTitle = `${layerLabel} (${filtered.length})${layerDescriptions[key] ? `\n${layerDescriptions[key]}` : ""}`;
										const labelContents = <>{layerLabel} <span className="gx-faint">({filtered.length})</span></>;
										return (
											<div key={key}>
												<div className={`gx-tree-row${active || duplicates ? " gx-current" : ""}`}>
													<Button variant="minimal" className="gx-tree-caret" aria-label={`${isOpen ? "Collapse" : "Expand"} ${l.type.displayName}`} aria-expanded={isOpen} onClick={() => toggleLayerExpanded(key)}>
														<IconFor name={isOpen ? "caret-down" : "caret-right"} size={14} />
													</Button>
													<IconFor name={l.icon} color={active ? "#FBB360" : undefined} />
													{renamingLayer === key ? (
														<InputGroup className="gx-tree-label" size="small" autoFocus defaultValue={layerLabel} maxLength={200} aria-label={`Layer name for ${l.type.displayName}`} onFocus={(event) => event.currentTarget.select()} onBlur={(event) => {
															const input = event.currentTarget;
															if (document.querySelector('[aria-label="Layer actions"]')) {
																requestAnimationFrame(() => { if (input.isConnected) input.focus(); });
																return;
															}
															finishLayerRename(key, input, true);
														}} onKeyDown={(event) => {
															if (event.key !== "Enter" && event.key !== "Escape") return;
															if (isComposingKey(event.nativeEvent)) return;
															event.preventDefault();
															event.stopPropagation();
															finishLayerRename(key, event.currentTarget, event.key === "Enter");
														}} />
													) : readOnly || following ? (
														<span className="gx-tree-label" title={layerTitle}>{labelContents}</span>
													) : (
														<Button variant="minimal" className="gx-tree-label" aria-label={`Rename ${layerLabel}`} onClick={() => startLayerRename(key)} title={layerTitle}>{labelContents}</Button>
													)}
													{key !== droppedKey && <DataSourceButton apiName={key} displayName={l.type.displayName} className="gx-tree-status" />}
													{!readOnly && lockedLayers.has(key) && <Button variant="minimal" className="gx-tree-status" icon="lock" aria-label={`Unlock ${l.type.displayName}`} title="Unlock layer" onClick={() => toggleLayerLock(key)} />}
													<Button variant="minimal" className="gx-tree-status" aria-label={l.visible ? `Hide ${l.type.displayName}` : `Show ${l.type.displayName}`} onClick={() => toggleLayer(key)}>
														{l.visible ? (
															<span className="gx-live">
																<IconFor name="lightning" size={12} />
															</span>
														) : (
															<IconFor name="eye-off" />
														)}
													</Button>
													<TrackMenuButton name={layerLabel} buttonRef={(button) => { if (button) layerMenuButtons.current.set(key, button); else layerMenuButtons.current.delete(key); }} menu={<TrackActionMenu label="Layer actions">
														<MenuItem icon="locate" text="Center map on layer" disabled={!filtered.length} onClick={() => {
															const next = fitMapPoints(objectGeometryOverlays(filtered, key === droppedKey ? workspaceTypes.current : [l.type]).flatMap((item) => item.geometry.vertices));
															if (!next) return;
															setFollowKey(undefined);
															setView(next);
														}} />
														<MenuItem icon="eye-open" text="Show this layer only" onClick={() => { setDroppedLayer(layer => layer && { ...layer, visible: key === droppedKey }); setLayers((all) => all?.map((x) => ({ ...x, visible: x.type.apiName === key }))); }} />
														{!readOnly && <><MenuItem icon="edit" text="Rename" onClick={() => startLayerRename(key)} />
														<MenuItem icon="annotation" text={layerDescriptions[key] ? "Edit description" : "Add description"} onClick={() => setDescribingLayer({ key, name: layerLabel })} />
														<MenuItem icon={lockedLayers.has(key) ? "unlock" : "lock"} text={lockedLayers.has(key) ? "Unlock layer" : "Lock layer"} onClick={() => toggleLayerLock(key)} /></>}
													</TrackActionMenu>} />
												</div>
												{isOpen &&
													matches.slice(0, limit).map((o) => {
														const type = typeOfRow(o, l);
														const child = <Button variant="minimal" key={objectKey(o)} className={`gx-tree-row gx-tree-child${(active && sameMapObject(selected, o)) || repeated(o) ? " gx-current" : ""}`} onClick={() => pickObject(o, key)} draggable onDragStart={(event) => objectLinkDrag(event.dataTransfer, String(o.__apiName), String(o.__primaryKey), titleOf(o, type), location.origin)}>
															<IconFor name={l.icon} />
															<span className="gx-tree-label" title={titleOf(o, type)}>{titleOf(o, type)}</span>
														</Button>;
														if (!editableObjects.has(o)) return child;
														return <div className="gx-object-row" key={objectKey(o)}>{child}<Button variant="minimal" icon="edit" className="gx-object-row-edit" title="Edit selection" aria-label={`Edit selection: ${titleOf(o, type)}`} onClick={() => editObject(o)} /></div>;
													})}
												{isOpen && matches.length > limit && <Button variant="minimal" className="gx-tree-row gx-tree-leaf" aria-label={`Show more ${l.type.displayName} objects (${matches.length - limit} remaining)`} text={`Show more (${matches.length - limit} remaining)`} onClick={(event) => {
													const group = event.currentTarget.parentElement;
													const trigger = event.currentTarget;
													setTreeLimits(current => new Map(current).set(key, limit + 200));
													requestAnimationFrame(() => {
														if (document.activeElement === trigger || document.activeElement === document.body) group?.querySelectorAll<HTMLButtonElement>(".gx-tree-child")[limit]?.focus();
													});
												}} />}
											</div>
										);
									})}
								<div className="gx-tree-row">
									<Button variant="minimal" className="gx-tree-caret" aria-label={`${expanded.has("annotations") ? "Collapse" : "Expand"} annotations`} aria-expanded={expanded.has("annotations")} onClick={() => toggleExpanded("annotations")}>
										<IconFor name={expanded.has("annotations") ? "caret-down" : "caret-right"} size={14} />
									</Button>
									<IconFor name="annotation" />
									<span className="gx-tree-label" title={`Annotations (${annotations.length})`}>Annotations ({annotations.length})</span>
								</div>
								{expanded.has("annotations") &&
									annotations.map((a) => (
										<div key={a.id} className="gx-tree-row gx-tree-child">
											<IconFor name={a.kind === "point" ? "map-marker" : a.kind === "line" ? "new-link" : "polygon-filter"} color={a.color} />
											<Button variant="minimal" className="gx-tree-label" title={`Zoom to ${a.label}`} aria-label={`Zoom to ${a.label}`} onClick={() => { const next = fitMapPoints(a.coords); if (!next) return; setFollowKey(undefined); setView(a.kind === "point" ? { ...next, zoom: Math.max(view.zoom, 10) } : next); }}>{a.label}</Button>
											<span className="gx-faint">{a.kind === "point" ? "" : `${pathLength(a.coords).toFixed(1)} km`}</span>
											{!readOnly && a.kind === "polygon" && <Subscribe target={{ alertType: "geofence", polygon: a.coords, transition: "both" }} title={`Geofence: ${a.label}`} />}
											{!readOnly && <Button variant="minimal" icon="edit" className="gx-tree-status" title="Edit annotation" aria-label={`Edit ${a.label}`} data-annotation-edit={a.id} disabled={objectSaving || savePending || !!objectGeometry} onClick={() => { annotationEditorTrigger.current = a.id; editAnnotation(a); }} />}
											{!readOnly && <Button variant="minimal" className="gx-tree-status" aria-label={`Delete ${a.label}`} onClick={(event) => {
												if (document.activeElement === event.currentTarget) event.currentTarget.closest(".gx-tree-row")?.parentElement?.querySelector<HTMLButtonElement>('[aria-label="Collapse annotations"]')?.focus();
												removeAnnotations((x) => x.id === a.id);
											}}>
												<IconFor name="trash" />
											</Button>}
										</div>
									))}
								{activeLive.map((source) => {
									const d = liveData[source.id];
									const count = d?.features?.length ?? d?.orbits?.length;
									return (
										<div key={source.id} className="gx-tree-row" title={d?.error}>
											<span className="gx-tree-caret" />
											<IconFor name={source.icon as IconName} color={source.color} />
											{d?.features?.length ? (
												<Button variant="minimal" className="gx-tree-label" title={`Zoom to ${source.name}`} aria-label={`Zoom to ${source.name}`} onClick={() => { const next = fitMapPoints(geometryPoints(d.features)); if (!next) return; setFollowKey(undefined); setView(next); }}>
													{source.name} ({count})
												</Button>
											) : (
												<span className="gx-tree-label" title={`${source.name} (${d?.error && !count ? "failed" : (count ?? "Loading")})`}>
													{source.name} ({d?.error && !count ? "failed" : (count ?? "…")})
												</span>
											)}
											<Button variant="minimal" className="gx-tree-status" aria-label={`Remove ${source.name}`} onClick={() => toggleLive(source.id)}>
												<IconFor name="cross" />
											</Button>
										</div>
									);
								})}
							</>
						)}
						{tab === "sources" && (
							<>
								<div className="gx-tree-heading">Object types</div>
								{layersLoading && <div className="gx-pad" role="status">Loading object types</div>}
								{!layersLoading && !layersError && !failedLayers.length && !layers?.length && <div className="gx-pad gx-faint">No object types with locations available.</div>}
								{findMapSourceTypes(layers?.map((layer) => layer.type) ?? [], sourceFilter).map((type) => (
									<div key={type.apiName} className="gx-tree-row gx-tree-leaf">
										<IconFor name="database" />
										<span className="gx-tree-label" title={type.displayName}>{type.displayName}</span>
										<span className="gx-faint" title={type.apiName}>{type.apiName}</span>
										<DataSourceButton apiName={type.apiName} displayName={type.displayName} className="gx-tree-status" />
										{!readOnly && <Button variant="minimal" className="gx-tree-status" aria-label={`Search for objects in ${type.displayName}`} icon="search" onClick={() => openSearchPane(type.apiName)} />}
									</div>
								))}
								{!!layers?.length && !layersLoading && !layersError && !failedLayers.length && sourceFilter.trim() && !findMapSourceTypes(layers.map((layer) => layer.type), sourceFilter).length && <div className="gx-pad">No matching object types</div>}
							</>
						)}
					</div>}
					{activeQuery && <div className="gx-tree-row gx-tree-leaf"><Button variant="minimal" ref={appliedSearch} aria-label="Edit geographic search" onClick={() => openSearchPane()}>{activeQuery.title} ({visibleObjects.length} results)</Button><Button variant="minimal" icon="cross" aria-label="Clear geographic search" onClick={(event) => {
						if (document.activeElement === event.currentTarget) event.currentTarget.closest(".gx-left")?.querySelector<HTMLInputElement>(".gx-left-search input")?.focus();
						setActiveQuery(undefined);
					}} /></div>}
					{!searchPane && <div className="gx-basemap-bar" onKeyDownCapture={basemapBarDismissal.handleKey}>
						<Popover
							minimal
							placement="top-start"
							{...basemapBarDismissal.popover}
							content={
								<Menu {...basemapBarDismissal.menu}>
									{basemaps.map((b) => (
										<MenuItem key={b.id} text={b.name} active={b.id === basemap.id} icon={<img className="gx-basemap-thumb" src={b.thumb} alt="" />} onClick={() => setBasemap(b)} />
									))}
								</Menu>
							}
						>
							<Button ref={basemapBarDismissal.trigger} variant="minimal" className="gx-basemap-current">
								<img className="gx-basemap-thumb" src={basemap.thumb} alt="" />
								<span>{basemap.name}</span>
							</Button>
						</Popover>
						<span className="gx-faint gx-overlays">{annotations.length} overlays</span>
					</div>}
				</>}
				</aside>
			)}
			<section ref={mapArea} className="gx-map-area" onDragOver={(event) => { if (following || readOnly || !event.dataTransfer.types.includes("text/uri-list")) return; event.preventDefault(); event.dataTransfer.dropEffect = "copy"; }} onDrop={(event) => {
				if (following || readOnly || !event.dataTransfer.types.includes("text/uri-list")) return;
				event.preventDefault();
				const dropped = droppedObjectRefs(event.dataTransfer.getData("text/uri-list"), location.origin, droppedObjectRef);
				if (!dropped.length) return;
				drop(dropped);
			}}>
<MapView
						time={clock}
						shade={mode === "globe"}
						view={view}
						onView={setView}
						followCamera={remote?.camera}
						onCamera={next => { camera.current = next; if (follow.isLeader) follow.publish(getSharedState()); }}
						onCursorLeave={() => setCursor(undefined)}
						onDragStart={() => setFollowKey(undefined)}
						onBounds={setViewBounds}
						tiles={basemap.tiles}
						attribution={basemap.attribution}
						pitch={tilted ? 50 : 0}
						earth={earth && !readOnly}
						earthRetry={earthRetry}
						onEarth={setEarthState}
					cursor={tool === "select" ? undefined : "crosshair"}
					onMove={setCursor}
					onContextMenu={([lon, lat], { x, y }, projection) => { if (readOnly) return false; const point = mapContextPoint(lon, lat); if (!point) return false; const live = liveHit.current?.(projection, [lon, lat]); setMapContext({ lon: point[0], lat: point[1], x, y, live }); return true; }}
					onDoubleClick={(lonLat, p) => {
						if (tool === "select" && !readOnly && !following && !savePending && !objectGeometry) {
							const annotation = hitAnnotation(annotations, lonLat, p.project);
							if (annotation) { annotationEditorTrigger.current = undefined; editAnnotation(annotation); return true; }
						}
						if (tool !== "line" && tool !== "polygon" && tool !== "measure") return false;
						finishDraft();
						return true;
					}}
					onClick={(lonLat, p) => {
						if (objectGeometry) return;
						if (tool === "select") {
							const picked = hit(p, lonLat);
							const live = picked ? undefined : liveHit.current?.(p, lonLat);
							pickObject(live ? liveSelection(live) : picked?.o, picked?.key);
							return;
						}
						if (tool === "point") {
							if (creationMode) {
								setObjectGeometry({ kind: "point", vertices: [lonLat] });
								setEditingObject(undefined);
								setTool("select");
								setPanelOpen(true);
								setSide("layers");
								return;
							}
							setAnnotations((a) => [...a, { id: crypto.randomUUID(), kind: "point", coords: [lonLat], label: `Point ${a.length + 1}`, color: "#FBB360" }]);
							return;
						}
						setDraft((d) => [...d, lonLat]);
					}}
					overlay={() => {
						if (following) return null;
						return (
							<>
								<div className="gx-float-col" onKeyDownCapture={(event) => { floatingBasemapDismissal.handleKey(event); drawingToolsDismissal.handleKey(event); }}>
									{!readOnly && <div className="gx-object-toolbar">
										<Button variant="minimal" icon="draw" text="Draw annotation" disabled={objectSaving || !!annotationDraft} active={!creationMode} onClick={() => { closeObjectEditor(); setCreationMode(false); }} />
										<Button ref={objectToolbar} variant="minimal" icon="cube" text="Create object" disabled={objectSaving || !!annotationDraft} active={creationMode} onClick={() => { closeObjectEditor(); setCreationMode(true); setSearchPane(false); }} />
										{creationMode && <HTMLSelect aria-label="Create object type" disabled={objectSaving || !!annotationDraft} value={creationType} onChange={event => { closeObjectEditor(); setCreationType(event.currentTarget.value); }}><option value="">Select drawing tool first</option>{[...new Map(objectActions.map(action => [action.objectType.apiName, action.objectType])).values()].map(type => <option key={type.apiName} value={type.apiName}>{type.displayName}</option>)}</HTMLSelect>}
									</div>}
									{creationMode && objectActionsLoading && <output>Loading object types</output>}
									{creationMode && !objectActionsLoading && objectActionsError && <div role="alert">{objectActionsError} <Button text="Retry" onClick={(event) => {
										if (document.activeElement === event.currentTarget) objectToolbar.current?.focus();
										setObjectActionsRetry(value => value + 1);
									}} /></div>}
									{creationMode && !objectActionsLoading && !objectActionsError && !objectActions.length && <output>No compatible object types configured.</output>}
									{!readOnly && !objectGeometry && selected && editableOverlay(selected) && <Button text="Edit selection" icon="edit" onClick={() => editObject(selected)} />}
									<Popover
										minimal
										placement="right-start"
										{...floatingBasemapDismissal.popover}
										content={<Menu {...floatingBasemapDismissal.menu}>
												{basemaps.map((b) => (
													<MenuItem key={b.id} text={b.name} active={b.id === basemap.id} onClick={() => setBasemap(b)} />
												))}
												<MenuDivider />
<MenuItem icon={mode === "globe" ? "map" : "globe"} text={mode === "globe" ? "Map workspace" : "Globe workspace"} onClick={() => setMode(mode === "globe" ? "map" : "globe")} />
											</Menu>}>
										<Button ref={floatingBasemapDismissal.trigger} variant="minimal" className="gx-float-btn" aria-label="Basemap">
											<IconFor name="globe" />
											<IconFor name="chevron-right" size={12} />
										</Button>
									</Popover>
									{!readOnly && <Popover
										minimal
										placement="right-start"
										{...drawingToolsDismissal.popover}
										content={
											<Menu {...drawingToolsDismissal.menu}>
												<MenuItem icon="select" text="Select" active={tool === "select"} onClick={() => chooseTool("select")} />
												<MenuItem disabled={!supportsObjectTool("point")} icon="map-marker" text="Point" active={tool === "point"} onClick={() => chooseTool("point")} />
												<MenuItem disabled={!supportsObjectTool("line")} icon="new-link" text="Line" active={tool === "line"} onClick={() => chooseTool("line")} />
												<MenuItem disabled={!supportsObjectTool("polygon")} icon="widget" text="Polygon" active={tool === "polygon"} onClick={() => chooseTool("polygon")} />
												<MenuDivider />
												<MenuItem icon="send-message" text="Measure" active={tool === "measure"} onClick={() => chooseTool("measure")} />
											</Menu>
										}
									>
										<Button ref={drawingToolsDismissal.trigger} variant="minimal" className={`gx-float-btn${tool !== "select" ? " gx-active" : ""}`} aria-label="Drawing tools">
											<IconFor name="draw" />
											<IconFor name="chevron-right" size={12} />
										</Button>
									</Popover>}
								</div>
								<Button variant="minimal" className="gx-collapse" aria-label={panelOpen ? "Collapse panel" : "Expand panel"} disabled={objectSaving} onClick={() => setPanelOpen((o) => !o)}>
									<IconFor name={panelOpen ? "chevron-left" : "chevron-right"} size={12} />
								</Button>
								<div className="gx-tool-col">
									{tools.map((t) => (
<Tooltip key={t.id} content={t.label} placement="left" hoverOpenDelay={400} disabled={!!objectGeometry || (!t.run && !supportsObjectTool(t.id as Tool))}>
<Button variant="minimal"
type="button"
aria-label={t.label}
ref={t.id === "measure" ? measureTool : undefined}
 disabled={!!objectGeometry || (!t.run && !supportsObjectTool(t.id as Tool))}
											className={`gx-tool${tool === t.id ? " gx-active" : ""}`}
											onClick={() => {
												if (t.run) {
													t.run();
													return;
												}
												chooseTool(t.id as Tool);
											}}
										>
											<IconFor name={t.icon} />
</Button>
</Tooltip>
))}
								</div>
								<div className="gx-compass" aria-hidden="true">
									<span>N</span>
									<svg width="8" height="15" viewBox="0 0 8 15" aria-hidden="true">
										<path d="M4 0.5 L7.5 7.5 L0.5 7.5 Z" fill="#E76A6E" stroke="#F6F7F9" strokeWidth="0.75" strokeLinejoin="round" />
										<path d="M4 14.5 L7.5 7.5 L0.5 7.5 Z" fill="none" stroke="#F6F7F9" strokeWidth="0.75" strokeLinejoin="round" />
									</svg>
								</div>
								{draft.length > 0 && <div className="gx-draft-hint">{tool === "measure" ? `${pathLength(draft).toFixed(2)} km, press Enter to finish` : `${draft.length} vertices, press Enter to finish`}</div>}
								{measurement.length > 1 && !draft.length && (
									<output className="gx-draft-hint">
										{pathLength(measurement).toFixed(2)} km
										<Button variant="minimal" size="small" aria-label="Clear measurement" icon="cross" onClick={(event) => {
											if (document.activeElement === event.currentTarget) measureTool.current?.focus();
											setMeasurement([]);
										}} />
									</output>
								)}
								<div className="gx-map-controls" onKeyDownCapture={(event) => { legendDismissal.handleKey(event); bookmarksDismissal.handleKey(event); }}>
									<div className="gx-control-group">
										<Popover
											minimal
											placement="left-start"
											{...legendDismissal.popover}
											content={
												<div className="gx-legend" tabIndex={-1} {...legendDismissal.menu}>
													<div className="gx-legend-head">Legend</div>
													{!treeLayers.length && <output className="gx-legend-row">{layersLoading ? "Loading map layers" : layersError || failedLayers.length ? "Map layers are unavailable" : "No object layers to show"}</output>}
													{!!layers?.length && failedLayers.length > 0 && <output className="gx-legend-row">{failedLayers.length === 1 ? `${failedLayers[0]} is unavailable` : `${failedLayers.length} layers are unavailable`}</output>}
													{treeLayers.map((l) => {
														const label = layerNames[l.type.apiName] ?? l.type.pluralDisplayName ?? l.type.displayName;
														return <Button variant="minimal" key={l.type.apiName} className={`gx-legend-row${l.visible ? "" : " gx-off"}`} aria-pressed={l.visible} aria-label={`${l.visible ? "Hide" : "Show"} ${label}`} onClick={() => toggleLayer(l.type.apiName)}>
															<span className="gx-legend-swatch" style={{ background: l.color }}>
																<IconFor name={l.icon} size={12} color="#fff" />
															</span>
															{label}
														</Button>;
													})}
												</div>
											}
										>
											<Button ref={legendDismissal.trigger} variant="minimal" className="gx-tool" aria-label="Map legend" title="Map legend">
												<IconFor name="map" />
											</Button>
										</Popover>
										<Popover
											minimal
											placement="left-start"
											{...bookmarksDismissal.popover}
											content={
												<Menu className="gx-gaia-bookmarks" ulRef={bookmarksMenu} {...bookmarksDismissal.menu}>
													<MenuItem icon="add" text="Bookmark this view" onClick={() => setBookmarks((items) => addMapBookmark(items, view))} />
													{bookmarks.length > 0 && <MenuDivider />}
													{bookmarks.map((b) => (
														<MenuItem key={b.id} icon="bookmark" text={b.name} labelElement={<Button variant="minimal" size="small" icon="trash" aria-label={`Delete bookmark ${b.name}`} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") event.stopPropagation(); }} onClick={(event) => { event.stopPropagation(); setBookmarks((items) => items.filter((item) => item.id !== b.id)); requestAnimationFrame(() => bookmarksMenu.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus()); }} />} onClick={() => { setFollowKey(undefined); setView(b.view); }} />
													))}
												</Menu>
											}
										>
											<Button ref={bookmarksDismissal.trigger} variant="minimal" className="gx-tool" aria-label="Bookmarks" title="Bookmarks">
												<IconFor name="bookmark" />
											</Button>
										</Popover>
									</div>
<div className="gx-control-group">
										<Button variant="minimal" className={`gx-tool${tilted ? " gx-active" : ""}`} aria-label={tilted ? "Flatten the map" : "Tilt the map"} title={tilted ? "Flatten the map" : "Tilt the map"} aria-pressed={tilted} onClick={() => setTilted((t) => !t)}>
											<span className="gx-tool-text">3D</span>
										</Button>
										{!readOnly && <Button
											variant="minimal"
											className={`gx-tool${earth && earthState !== "failed" ? " gx-active" : ""}`}
											aria-label={earthState === "failed" ? "Photo 3D failed to load, select to retry" : earth ? "Hide photo 3D" : "Show photo 3D"}
											title={earthState === "failed" ? "Photo 3D failed to load, select to retry" : earth ? (view.zoom < 15 ? "Hide photo 3D, zoom in to see it" : "Hide photo 3D") : "Show photo 3D"}
											aria-pressed={earth && earthState !== "failed"}
											onClick={() => (earthState === "failed" && earth ? setEarthRetry((n) => n + 1) : setEarth((e) => !e))}
										>
											<IconFor name="office" />
										</Button>}
									</div>
									<div className="gx-control-group">
										<span className="gx-control-dot" />
										<Button variant="minimal" className="gx-tool" aria-label="Zoom in" onClick={() => setView((v) => ({ ...v, zoom: Math.min(21, v.zoom + 1) }))}>
											<IconFor name="zoom-in" />
										</Button>
										<Button variant="minimal" className="gx-tool" aria-label="Zoom out" onClick={() =>setView((v) => ({ ...v, zoom: Math.max(1, v.zoom - 1) }))}>
											<IconFor name="zoom-out" />
										</Button>
										<span className="gx-control-dot" />
									</div>
								</div>
							</>
						);
					}}
				>
					{(p) => (
						<>
							{trackPanelOpen && trailKeys.map((key) => {
								const d = trailPath(p, trails[key]);
								return d ? <path key={key} d={d} className="gx-live-trail" /> : null;
							})}
							{objectOverlays.filter(item => item.property).map(item => {
								const unlockedKey = unlockedKeys.get(objectKey(item.object));
								return <ObjectShape key={item.id} geometry={item.geometry} p={p} color={layers?.find(layer => layer.type.apiName === item.object.__apiName)?.color ?? "#FBB360"} appearance={layerAppearances[item.object.__apiName]} label={appearanceLabel(item.object, layerAppearances[item.object.__apiName])} onSelect={!following && unlockedKey && tool === "select" && !objectGeometry ? () => pickObject(item.object, unlockedKey) : undefined} onEdit={!following && unlockedKey && tool === "select" && !objectGeometry && editableOverlay(item.object, item.property) ? () => editObject(item.object, item.property) : undefined} />;
							})}
							{!following && objectGeometry && <ObjectShape geometry={objectGeometry} p={p} color="#FBB360" onChange={objectSaving ? undefined : setObjectGeometry} />}
							<LiveOverlay p={p} sources={activeLive} data={liveData} time={mode === "globe" ? clock : Date.now()} hitRef={liveHit} />
							{visibleObjects
								.filter(({ o }) => o.__apiName === "areas_of_interest")
								.map(({ o, l }) => {
									const point = pointOf(o);
									if (!point) return null;
									const d = circlePath(p, ...point, Number(o.radius_km) || 20);
									if (d.includes("NaN")) return null;
									return <path key={`aoi-${o.__primaryKey}`} d={d} className="gx-aoi" style={{ stroke: l.color, fill: l.color }} />;
								})}
							{visibleObjects
								.filter(({ o }) => o.__apiName === "flights")
								.map(({ o, l }) => {
									const a = airports.get(String(o.origin));
									const b = airports.get(String(o.dest));
									if (!a || !b) return null;
									const d = arcPath(p, a, b);
									if (d.includes("NaN")) return null;
									return <path key={`f-${o.__primaryKey}`} d={d} className="gx-arc" style={{ stroke: l.color }} />;
								})}
							{annotations.map((a) => {
								const pts = a.coords.map((c) => p.project(...c));
								if (pts.some(([x]) => Number.isNaN(x))) return null;
								if (editingAnnotation?.id === a.id) return null;
								if (a.kind === "point") return <circle key={a.id} cx={pts[0][0]} cy={pts[0][1]} r={6} className="gx-annotation-point" />;
								return <path key={a.id} d={`M${pts.map(([x, y]) => `${x},${y}`).join("L")}${a.kind === "polygon" ? "Z" : ""}`} className={`gx-annotation gx-annotation-${a.kind}`} />;
							})}
							{measurement.length > 1 && <path className="gx-annotation gx-annotation-line" d={`M${measurement.map((c) => p.project(...c).join(",")).join("L")}`} />}
							{!following && draft.length > 0 && cursor && <path className="gx-annotation gx-annotation-draft" d={`M${[...draft, cursor].map((c) => p.project(...c).join(",")).join("L")}`} />}
							{visibleObjects
								.filter(({ o }) => (o.__apiName !== "areas_of_interest" || layerAppearances[o.__apiName]) && pointOf(o) && !styledGeometryPoints.has(JSON.stringify([o.__apiName, o.__primaryKey])))
								.map(({ o, l }) => {
									const appearance = layerAppearances[o.__apiName];
									const nativeIcon = !appearance || appearance.symbol === "default";
									const size = appearance?.size ?? (nativeIcon ? 16 * Math.SQRT2 : 16);
									const nativeScale = size / (16 * Math.SQRT2);
									const haloSize = Math.max(30, size + 8);
									const [x, y] = p.project(...(pointOf(o) as [number, number]));
									if (Number.isNaN(x) || x < -20 || y < -20 || x > p.width + 20 || y > p.height + 20) return null;
									const isSelected = sameMapObject(following ? sharedObject : selected, o);
									const lift = altitude ? Math.min(90, altitudeOf(o) / 140) * Math.sin(p.pitch * DEG) : 0;
									return (
										<g key={`${o.__apiName}-${o.__primaryKey}`} transform={`translate(${x},${y})`} className={`gx-marker${isSelected ? " gx-selected" : ""}`}>
											{lift > 1 && (
												<>
													<line x1={0} y1={0} x2={0} y2={-lift} className="gx-drop-line" />
													<ellipse cx={0} cy={0} rx={4} ry={1.6} className="gx-drop-shadow" />
												</>
											)}
											<g transform={`translate(0,${-lift})`}>
												{isSelected && <rect x={-haloSize / 2} y={-haloSize / 2} width={haloSize} height={haloSize} rx={2} className="gx-marker-halo" />}
												{appearance && !nativeIcon ? <MarkerSymbol symbol={appearance.symbol} size={size} color={l.color} /> : <g transform={nativeScale === 1 ? undefined : `scale(${nativeScale})`}>
													<rect x={-8} y={-8} width={16} height={16} rx={2} transform="rotate(45)" style={{ fill: l.color }} />
													<g transform="translate(-5,-5) scale(0.625)" fill="#fff"><IconFor name={l.icon} /></g>
												</g>}
												{appearance?.labels.length ? <MarkerPropertyLabel size={size} label={appearanceLabel(o, appearance)} /> : p.zoom > 5.5 && (
													<text x={0} y={appearance ? Math.max(24, size / 2 + 13) : 24} textAnchor="middle">{titleOf(o, l.type)}</text>
												)}
											</g>
											</g>
									);
								})}
							{remote?.cursor && <FollowCursor p={p} {...remote.cursor} name={follow.session?.participants.find(participant => participant.id === follow.session?.leaderId)?.displayName ?? "Leader"} />}
						</>
					)}
</MapView>
				{map && !readOnly && <GaiaFollowControls key={map.id} follow={follow} getCamera={getSharedState} />}
				{sharedPick && <output className="gx-follow-selection">Selection: {sharedObject ? titleOf(sharedObject, layers?.find(l => l.type.apiName === sharedPick.type)?.type) : "Object unavailable"}</output>}
				{!following && <>
				{mode === "globe" && (
					<div className="gx-clock">
						<div className="gx-clock-row">
							<Button variant="minimal" className="gx-clock-back" aria-label="Step back one hour" onClick={() => setClock((c) => c - 3_600_000)}>
								<IconFor name="undo" size={12} />
								1h
							</Button>
							<span className="gx-toolbar-spacer" />
							<span className="gx-clock-time">
								<b>{new Date(clock).toLocaleString("en-US", { month: "short", timeZone: "UTC" }).toUpperCase()}</b> {new Date(clock).toISOString().slice(8, 10)} {new Date(clock).getUTCFullYear()} {new Date(clock).toISOString().slice(11, 19)}Z
							</span>
							<Button variant="minimal" className="gx-clock-btn" aria-label={playing ? "Pause" : "Play"} onClick={() => setPlaying(!playing)}>
								<IconFor name={playing ? "pause" : "play"} size={12} />
							</Button>
							<Button variant="minimal" className="gx-clock-btn" onClick={() => setSpeed(speed >= 3600 ? 1 : speed * 60)}>
								{speed === 1 ? "1x" : speed === 60 ? "60x" : "3600x"}
							</Button>
							<Button variant="minimal" className="gx-clock-btn"onClick={() => {
										setClock(Date.now());
										setSpeed(1);
										setPlaying(true);
									}}>
								<IconFor name="step-forward" size={12} />
								Go live
							</Button>
							<span className="gx-toolbar-spacer" />
						</div>
						<div className="gx-clock-ruler" aria-hidden="true">
							{Array.from({ length: 12 }, (_, i) => {
								const t = new Date(Math.floor(clock / 1_800_000) * 1_800_000 + (i - 5) * 1_800_000);
								return (
									<span key={t.getTime()} style={{ left: `${((i + 0.5) / 12) * 100}%` }}>
										{t.toISOString().slice(11, 16)}
									</span>
								);
							})}
							<span className="gx-clock-needle" />
						</div>
					</div>
				)}
				{mapContext && <ContextMenuPopover isOpen isDarkTheme targetOffset={{ left: mapContext.x, top: mapContext.y }} onClose={() => setMapContext(undefined)} content={<TrackActionMenu label="Map actions">
					{mapContext.live && <>
						<MenuItem icon="select" className="gx-live-context-item" text="Show in Selection" label={mapContext.live.name} title={mapContext.live.name} onClick={() => mapContext.live && pickObject(liveSelection(mapContext.live))} />
						<MenuItem icon="locate" text={followKey === JSON.stringify([mapContext.live.sourceId, mapContext.live.id]) ? "Stop following" : "Follow on map"} onClick={() => { const track = mapContext.live; if (!track) return; const key = JSON.stringify([track.sourceId, track.id]); setSide("tracks"); setPanelOpen(true); setFollowKey(followKey === key ? undefined : key); }} />
						<MenuItem icon="bookmark" text="Add to my objects" onClick={() => { const track = mapContext.live; if (!track) return; setSide("tracks"); setPanelOpen(true); setTrackRequest({ key: JSON.stringify([track.sourceId, track.id]), action: "add", nonce: Date.now() }); }} />
						<MenuItem icon="route" text={trailKeys.includes(JSON.stringify([mapContext.live.sourceId, mapContext.live.id])) ? "Hide trail" : "Show trail"} onClick={() => { const track = mapContext.live; if (!track) return; setSide("tracks"); setPanelOpen(true); setTrailKeys((current) => toggleTrail(current, JSON.stringify([track.sourceId, track.id]))); }} />
						<MenuItem icon="clipboard" text="Assign task" onClick={() => { const track = mapContext.live; if (!track) return; setSide("tracks"); setPanelOpen(true); setTrackRequest({ key: JSON.stringify([track.sourceId, track.id]), action: "task", nonce: Date.now() }); }} />
						<MenuDivider />
					</>}
					<MenuItem icon="duplicate" text="Copy coordinates" label={formatCoord([mapContext.lon, mapContext.lat])} onClick={() => { void copyMapCoordinates([mapContext.lon, mapContext.lat]).then((ok) => setCopyNotice({ message: ok ? "Coordinates copied." : "Coordinates could not be copied." })); }} />
					<MenuItem icon="locate" text="Center map here" onClick={() => { setFollowKey(undefined); setView((current) => ({ ...current, lon: mapContext.lon, lat: mapContext.lat })); }} />
					<MenuItem icon="map-marker" text="Add point here" onClick={() => setAnnotations((current) => [...current, { id: crypto.randomUUID(), kind: "point", coords: [[mapContext.lon, mapContext.lat]], label: `Point ${current.length + 1}`, color: "#FBB360" }])} />
					<MenuItem icon="send-message" text="Measure from here" disabled={!!annotationDraft} onClick={() => { setTool("measure"); setDraft([[mapContext.lon, mapContext.lat]]); }} />
					{!!objectActions.filter((action) => action.geometryType === "geopoint").length && <MenuItem icon="cube" text="Create object here" disabled={!!annotationDraft} onClick={() => { const geopointTypes = [...new Set(objectActions.filter((action) => action.geometryType === "geopoint").map((action) => action.objectType.apiName))]; closeObjectEditor(); setCreationMode(true); setCreationType(geopointTypes.length === 1 ? geopointTypes[0] : ""); setSearchPane(false); setObjectGeometry({ kind: "point", vertices: [[mapContext.lon, mapContext.lat]] }); setEditingObject(undefined); setTool("select"); setPanelOpen(true); setSide("layers"); }} />}
					<MenuItem icon="search-around" text="Search within 5 km" disabled={!!annotationDraft} onClick={() => { openSearchPane(layers?.find((l) => l.type.apiName === selected?.__apiName)?.type.apiName ?? layers?.[0]?.type.apiName ?? "", true); setRadiusEnabled(true); setRadiusLon(String(mapContext.lon)); setRadiusLat(String(mapContext.lat)); setRadiusKm("5"); }} />
				</TrackActionMenu>} />}
				{copyNotice && <output className="gx-copy-notice"><span>{copyNotice.message}</span>{copyNotice.include && <>
					<Button variant="minimal" size="small" text="Include duplicates" onClick={() => { copyNotice.include?.(); setCopyNotice(undefined); }} />
					<Button variant="minimal" size="small" text="Exclude duplicates" onClick={() => setCopyNotice(undefined)} />
				</>}{copyNotice.undo && <Button variant="minimal" size="small" text="Undo" onMouseEnter={() => setNoticeHeld(true)} onMouseLeave={(event) => setNoticeHeld(event.currentTarget === document.activeElement)} onFocus={() => setNoticeHeld(true)} onBlur={(event) => setNoticeHeld(event.currentTarget.matches(":hover"))} onClick={(event) => {
					const hadFocus = document.activeElement === event.currentTarget;
					copyNotice.undo?.();
					setNoticeHeld(false);
					setCopyNotice(undefined);
					if (hadFocus) requestAnimationFrame(() => document.querySelector<HTMLElement>('.gx-left [aria-label$=" annotations"]')?.focus());
				}} />}</output>}
				{timeline && <Timeline dates={flightDates} range={range} onRange={setRange} onClose={() => {
					setTimeline(false);
					document.querySelector<HTMLButtonElement>('.gx-status button[aria-label="Timeline"]')?.focus();
				}} />}
				{!readOnly && <nav className="gx-rail" aria-label="Map panels">
					{shownRails.map(([id, icon, label]) => (
						<Tooltip key={id} content={label} placement="left" hoverOpenDelay={400} disabled={!!pendingQuery}>
							<Button variant="minimal" ref={(node: HTMLButtonElement | null) => { if (node) railButtons.current.set(id, node); else railButtons.current.delete(id); if (id === "selection") selectionRail.current = node; }} aria-label={label} aria-pressed={rail === id && !pendingQuery} disabled={!!pendingQuery} className={`gx-rail-btn${!pendingQuery && rail === id ? " gx-active" : ""}`} onClick={() => setRail(id)}>
								<IconFor name={icon} />
							</Button>
						</Tooltip>
					))}
				</nav>}
			</>}
			</section>
			{!following && <>
			{pendingQuery && (
				<aside className="gx-sel gx-search-results" aria-label="Search Results" onKeyDown={(event) => {
					if (event.key !== "Escape" || event.defaultPrevented || isComposingKey(event.nativeEvent)) return;
					event.preventDefault();
					setPendingQuery(undefined);
					restoreSearchFocus();
				}}>
					<div className="gx-sel-head gx-search-results-head"><span>Search Results</span><span className="gx-bar-spacer" /><Button variant="minimal" ref={resultsClose} aria-label="Close search results" icon="cross" onClick={() => { setPendingQuery(undefined); restoreSearchFocus(); }} /></div>
					<div className="gx-sel-scroll">
						<div className="gx-pad">{pendingResults.length} {pendingResults.length === 1 ? "result" : "results"}</div>
						{!pendingResults.length && <div className="gx-pad">No matching objects. Change the type, date or search area and try again.</div>}
						{pendingResults.map((object) => {
							const key = String(object.__primaryKey);
							return <label key={key} className="gx-sel-linkrow bp6-control bp6-checkbox" style={{ marginBottom: 0 }}><input type="checkbox" aria-label={`Select ${titleOf(object)}`} checked={chosenResults.has(key)} onChange={() => setChosenResults((current) => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next; })} /><span className="bp6-control-indicator" style={{ pointerEvents: "none" }} /><span title={titleOf(object)}>{titleOf(object)}</span></label>;
						})}
					</div>
					<div className="gx-sel-actions">
						<Button text="Select" onClick={() => setChosenResults(new Set(pendingResults.map((object) => String(object.__primaryKey))))} disabled={!pendingResults.length} />
						<Button intent="primary" text="Add to Layer" disabled={!availableResults.length} onClick={() => {
							setActiveQuery({ ...pendingQuery, selectedKeys: committedMapResultKeys(pendingResults, chosenResults, pendingQuery.selectedKeys) });
							setLayers((current) => current?.map((layer) => layer.type.apiName === pendingQuery.objectType ? { ...layer, visible: true } : layer));
							setPendingQuery(undefined);
							setTab("layers");
							setSide("layers");
							setPanelOpen(true);
							requestAnimationFrame(() => {
								if (document.activeElement === document.body) appliedSearch.current?.focus();
							});
						}} />
					</div>
				</aside>
			)}
			{!pendingQuery && selected && rail === "selection" && (
				<SelectionPanel obj={selected} type={selectedType} layerName={selectedLayer && (layerNames[selectedLayer.type.apiName] ?? selectedLayer.type.pluralDisplayName ?? selectedLayer.type.displayName)} hidden={selectedLiveId ? !liveIds.includes(selectedLiveId) : selectedLayer?.visible === false}
					appearance={layerAppearances[selected.__apiName]}
					onAppearanceChange={!readOnly && !selectedLiveId && selectedLayer ? (appearance) => setLayerAppearances((current) => {
						const next = { ...current, [selected.__apiName]: appearance };
						if (appearance.symbol === "default" && appearance.size === undefined && !appearance.labels.length) delete next[selected.__apiName];
						return next;
					}) : undefined}
					onClose={closeSelection}
					onPick={pickObject}
					trackActions={selectedLiveId && !readOnly ? (() => {
						const key = JSON.stringify([selectedLiveId, selected.__primaryKey]);
						const open = () => { setSide("tracks"); setPanelOpen(true); };
						return { following: followKey === key, trail: trailKeys.includes(key), onFollow: () => { open(); setFollowKey(followKey === key ? undefined : key); }, onAdd: () => { open(); setTrackRequest({ key, action: "add", nonce: Date.now() }); }, onTrail: () => { open(); setTrailKeys((current) => toggleTrail(current, key)); }, onTask: () => { open(); setTrackRequest({ key, action: "task", nonce: Date.now() }); } };
					})() : undefined}
					onToggleLayer={() => selectedLiveId ? toggleLive(selectedLiveId) : selectedLayer && toggleLayer(selectedLayer.type.apiName)}
					onFocus={(zoom) => {
						const vertices = objectGeometryOverlays([selected], selectedType ? [selectedType] : []).flatMap((overlay) => overlay.geometry.vertices);
						setFollowKey(undefined);
						setView((v) => focusObjectView(v, vertices, zoom, mapArea.current?.getBoundingClientRect()) ?? v);
					}}
				/>
			)}
			{!pendingQuery && !selected && rail === "selection" && (
				<aside className="gx-sel" aria-label="Selection">
					<div className="gx-sel-head">
						<span>Selection</span>
						<span className="gx-bar-spacer" />
						<Button variant="minimal" className="gx-icon-btn" aria-label="Close selection" onClick={closeSelection}>
							<IconFor name="cross" />
						</Button>
					</div>
					<div className="gx-sel-scroll">
						<div className="gx-sel-body gx-faint">Select objects on the map to get started</div>
					</div>
				</aside>
			)}
			{!pendingQuery && rail === "list" && (
				<aside className="gx-sel" aria-label="Object list">
					<div className="gx-sel-head">
						<span>Objects in view</span>
						<span className="gx-bar-spacer" />
						<Button variant="minimal" className="gx-icon-btn" aria-label="Close object list" onClick={() => { setRail(selected ? "selection" : undefined); focusRail("list"); }}>
							<IconFor name="cross" />
						</Button>
					</div>
					<div className="gx-sel-scroll">
						{layersLoading && <Spinner size={16} className="gx-pad" />}
						{!layersLoading && visibleObjects.length === 0 && <div className="gx-sel-body gx-faint">{layersError || failedLayers.length ? "Objects are unavailable. Retry loading map layers." : "No objects in the current map selection."}</div>}
						{visibleObjects.slice(0, objectListLimit).map(({ o, l, key }) => (
							<Button variant="minimal"
								type="button"
								key={`${o.__apiName}-${o.__primaryKey}`}
								className="gx-sel-linkrow"
								title={titleOf(o, l.type)}
								onClick={() => {
									pickObject(o, key);
									focusRail("selection");
								}}
							>
								<IconFor name={l.icon} color={l.color} />
								<span className="gx-oe-ellipsis">{titleOf(o, l.type)}</span>
							</Button>
						))}
						{visibleObjects.length > objectListLimit && <Button variant="minimal" className="gx-sel-linkrow" text={`Show more (${visibleObjects.length - objectListLimit} remaining)`} onClick={(event) => {
							const list = event.currentTarget.parentElement;
							const trigger = event.currentTarget;
							setObjectListLimit((limit) => limit + 300);
							requestAnimationFrame(() => {
								if (document.activeElement === trigger || document.activeElement === document.body) list?.querySelectorAll<HTMLButtonElement>(".gx-sel-linkrow")[objectListLimit]?.focus();
							});
						}} />}
					</div>
				</aside>
			)}
			{describingLayer && <LayerDescriptionDialog name={describingLayer.name} description={layerDescriptions[describingLayer.key] ?? ""} onClose={closeLayerDescription} onSave={(description) => {
				setLayerDescriptions((current) => {
					const { [describingLayer.key]: _previous, ...rest } = current;
					return description ? { ...rest, [describingLayer.key]: description } : rest;
				});
				closeLayerDescription();
			}} />}
			{!pendingQuery && rail === "chat" && <CommentsPanel mapRid={map?.id} selectedLabel={selected ? titleOf(selected, selectedType) : undefined} selectedLocator={commentLocator(selected)} saving={savePending} onSave={saveMap} onClose={() => { setRail(selected ? "selection" : undefined); focusRail("chat"); }} />}
			</>}
			<Alert className="bp6-dark" isOpen={!!discardAction} icon="warning-sign" intent="danger" confirmButtonText="Discard changes" cancelButtonText="Keep editing" onCancel={() => setDiscardAction(undefined)} onConfirm={() => { const action = discardAction; setDiscardAction(undefined); action?.(); }}>
				<p>{droppedLayer ? "This map has unsaved changes that will be lost." : "This map has unsaved annotations or a search that will be lost."}</p>
			</Alert>
			</div>
			<footer className="gx-status">
				{!readOnly && <span className="gx-status-cell">
					<IconFor name="heat-grid" size={14} />
					Map health
					<span className={layersError || failedLayers.length ? "gx-status-error" : "gx-status-ok"}>{layersLoading ? "Loading" : layersError ? "Disconnected" : failedLayers.length ? "Degraded" : "Connected"}</span>
				</span>}
				
				<span className="gx-status-cell gx-scale" style={{ width: scale.px }}>{scale.label}</span>
				<span className="gx-status-cell">
					<IconFor name="arrow-up" size={12} />
					True
				</span>
				<span className="gx-status-cell">
					<IconFor name="map-marker" size={12} />
					{remote ? remote.cursor ? formatCoord([remote.cursor.lon, remote.cursor.lat]) : "Lat/Lon" : cursor ? formatCoord(cursor) : "Lat/Lon"}
				</span>
				<span className="gx-bar-spacer" />
				{!following && <>
				{savePending && <span className="gx-status-cell" role="status">Saving map</span>}
				{saveError && <span className="gx-status-cell" role="alert">{saveError} {!saveOutcomeUnknown && <Button variant="minimal" size="small" text="Retry" onClick={(event) => {
					if (document.activeElement === event.currentTarget) document.querySelector<HTMLInputElement>(".gx-left .gx-left-search input")?.focus();
					void saveMap();
				}} />}</span>}
				<Button variant="minimal" className={`gx-status-icon${layers?.find((l) => l.type.apiName === "flights")?.visible ? " gx-active" : ""}`} aria-label="Show flight tracks" title="Flight tracks" onClick={() => toggleLayer("flights")}>
					<IconFor name="airplane" />
				</Button>
				<Button variant="minimal" disabled={!!pendingQuery} className={`gx-status-icon${!pendingQuery && rail === "list" ? " gx-active" : ""}`} aria-label="Object list" aria-pressed={!pendingQuery && rail === "list"} title="Object list" onClick={() => setRail(rail !== "list" ? "list" : selected ? "selection" : undefined)}>
					<IconFor name="th" />
				</Button>
				<Button variant="minimal" className={`gx-status-icon${timeline ? " gx-active" : ""}${flightDates.length ? " gx-has-dot" : ""}`} aria-label="Timeline" onClick={() => setTimeline((t) => !t)}>
					<IconFor name="time" />
				</Button>
				</>}
			</footer>
		</div>
	);
};

const showHome = () => {
	const params = new URLSearchParams(location.search);
	return params.get("home") === "1" && !params.has("map") && !params.has("source");
};

export const Gaia = () => {
	const [home, setHome] = useState(showHome);
	useCommands(home ? { new: () => navigate("/workspace/gaiaHomeApp?new=1") } : {});
	useEffect(() => {
		const sync = () => setHome(showHome());
		addEventListener("popstate", sync);
		return () => removeEventListener("popstate", sync);
	}, []);
	return home ? <GaiaHome /> : <GaiaEditor />;
};
