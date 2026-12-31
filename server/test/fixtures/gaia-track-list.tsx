import { createRoot } from "react-dom/client";
import { TracksPanel } from "../../../web/gotham/gaia-panels";

const tracks = Array.from({ length: 51 }, (_, index) => ({
	key: `fleet/${index}`,
	id: index === 0 ? "harbor-vehicle-unique" : String(index),
	type: ["Vessel", "Delivery van", "Field crew"][index] ?? "Delivery van",
	source: "Fleet",
	sourceId: "fleet",
	props: {},
	lat: 50,
	lon: 5,
	name: ["Harbor shuttle 4", "Delivery van 12", "Field crew west"][index] ?? `Delivery van ${index + 12}`,
	stale: index === 2,
	updatedAt: "2026-10-01T12:00:00Z",
	properties: [{ label: index === 0 ? "Service district" : "Route", value: "Pier 12" }],
}));
const root = document.getElementById("root");
if (root) createRoot(root).render(<div style={{ display: "flex", height: "100vh" }}><TracksPanel tracks={tracks} followKey="fleet/1" loading={false} onClose={() => {}} onLayers={() => {}} onRetry={() => {}} onCenter={() => {}} onFollow={() => {}} /></div>);
