import { createRoot } from "react-dom/client";
import { TracksPanel } from "../../../web/gotham/gaia-panels";

const track = { key: "fleet/5", id: "5", name: "Van 5", type: "Van", source: "Fleet", lat: 50, lon: 5, stale: true, properties: [] };
const root = document.getElementById("root");
if (root) createRoot(root).render(<TracksPanel tracks={[track]} error="Feed unavailable" loading={false} onClose={() => {}} onLayers={() => {}} onRetry={() => { document.body.dataset.retry = "yes"; }} onCenter={() => {}} onFollow={() => {}} />);
