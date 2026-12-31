import { createRoot } from "react-dom/client";
import { TracksPanel } from "../../../web/gotham/gaia-panels";

const tracks = [
	{
		key: "fleet/0",
		id: "harbor-vehicle-unique",
		type: "Harbor shuttle service district fleet division long operations unit",
		source: "Fleet",
		sourceId: "fleet",
		props: {},
		lat: 50,
		lon: 5,
		name: "Harbor shuttle 4 long route name through the entire northern district terminal",
		stale: false,
		updatedAt: "2026-10-01T12:00:00Z",
		properties: [],
	},
];
const root = document.getElementById("root");
if (root) createRoot(root).render(<div style={{ display: "flex", height: "400px", width: "280px" }}><TracksPanel tracks={tracks} loading={false} onClose={() => {}} onLayers={() => {}} onRetry={() => {}} onCenter={() => {}} onFollow={() => {}} /></div>);
