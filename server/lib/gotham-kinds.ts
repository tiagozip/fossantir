import { gothamPaths } from "../../web/gotham/paths";

export const fileKinds = {
	maps: { type: "gaia-map", app: "gaia", param: "map", field: "title", label: "Gaia map", untitled: "Untitled map", icon: "map", svg: "vortex-map" },
	graphs: { type: "otgraph-otgraph", app: "graph", param: "graph", field: "title", label: "Graph", untitled: "Untitled graph", icon: "graph", svg: "vertex-graph" },
	dossiers: { type: "dossier", app: "dossier", param: "dossier", field: "title", label: "Dossier", untitled: "Untitled dossier", icon: "document", svg: "notepad" },
	boards: { type: "workbench-board", app: "workbench", param: "board", field: "name", label: "Workbench board", untitled: "Untitled board", icon: "column-layout", svg: "taurus-workflow" },
	documents: { type: "document", app: "browser", param: "document", field: "title", label: "Document", untitled: "Untitled document", icon: "document-open", svg: "file" },
	sheets: { type: "sheet", app: "sheets", param: "sheet", field: "title", label: "Sheet", untitled: "Untitled sheet", icon: "th", svg: "table" },
	decks: { type: "deck", app: "slides", param: "deck", field: "title", label: "Slide deck", untitled: "Untitled deck", icon: "presentation", svg: "report" },
	rooms: { type: "war-room", app: "warroom", param: "room", field: "title", label: "War room", untitled: "Untitled room", icon: "people", svg: "space" },
	shipments: { type: "logx-board", app: "logx", param: "plan", field: "title", label: "LogX board", untitled: "Untitled LogX board", icon: "truck", svg: "machinery" },
	detections: { type: "maverick-review", app: "maverick", param: "review", field: "title", label: "Detection review", untitled: "Untitled review", icon: "media", svg: "image" },
	clips: { type: "fmv-clip", app: "video", param: "clip", field: "title", label: "Video clip", untitled: "Untitled clip", icon: "film", svg: "mio-media-set" },
	simulations: { type: "satellite-simulation", app: "satellites", param: "simulation", field: "title", label: "Satellite simulation", untitled: "Untitled simulation", icon: "satellite", svg: "vortex-map" },
	sources: { type: "gotham-live-source", app: "gaia", param: "source", field: "title", label: "Live source", untitled: "Untitled source", icon: "feed", svg: "file" },
	explorations: { type: "object-exploration", app: "explorer", param: "exploration", field: "title", label: "Object exploration", untitled: "Untitled exploration", icon: "search-around", svg: "object-search" },
} as const;
export type FileKind = keyof typeof fileKinds;

export const isFileKind = (kind: string): kind is FileKind => Object.hasOwn(fileKinds, kind);
export const artifactRid = (kind: FileKind, id: string = crypto.randomUUID()) => `ri.gotham-artifact.0-0.${fileKinds[kind].type}.${id}`;

export const registryActions = Object.values(fileKinds).map(({ type, app, param, label, svg }) => ({
	category: null,
	displayHint: { description: null, icon: `pt-svg-icon-${svg}`, label },
	match: `gotham-artifact.*.${type}`,
	method: "GET",
	name: "default",
	url: `/${gothamPaths[app]}?${param}={rid}`,
	precedence: 1,
	actionType: null,
}));
