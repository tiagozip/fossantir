import { useState } from "react";
import { createRoot } from "react-dom/client";
import { TracksPanel } from "../../../web/gotham/gaia-panels";

const track = { key: "fleet/5", id: "5", type: "Van", source: "Fleet", lat: 50, lon: 5, name: "Van 5", stale: false, updatedAt: "2026-10-01T12:00:00Z", properties: [] };
const App = () => {
	const [showTrack, setShowTrack] = useState(true);
	return <><button type="button" onClick={() => setShowTrack(false)}>Drop track</button><TracksPanel tracks={showTrack ? [track] : []} loading={false} onClose={() => {}} onLayers={() => {}} onRetry={() => {}} onCenter={(t) => { document.body.dataset.center = `${document.body.dataset.center ?? ""}${t.id};`; }} onSelect={(t) => { document.body.dataset.select = `${document.body.dataset.select ?? ""}${t.id};`; }} onFollow={(key) => { document.body.dataset.follow = key; }} /></>;
};
const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);
