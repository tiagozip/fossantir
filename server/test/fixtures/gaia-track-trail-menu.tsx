import { useState } from "react";
import { createRoot } from "react-dom/client";
import { TracksPanel } from "../../../web/gotham/gaia-panels";

const track = { key: "fleet/5", id: "5", source: "fleet", sourceId: "fleet", props: {}, type: "Van", lat: 50, lon: 5, name: "Van 5", stale: false, updatedAt: "2026-10-01T12:00:00Z", properties: [] };
const App = () => {
	const [trailKeys, setTrailKeys] = useState<string[]>([]);
	return (
		<TracksPanel
			tracks={[track]}
			loading={false}
			onClose={() => {}}
			onLayers={() => {}}
			onRetry={() => {}}
			onCenter={() => {}}
			onFollow={() => {}}
			trailKeys={trailKeys}
			onTrail={(key) => setTrailKeys((current) => (current.includes(key) ? current.filter((item) => item !== key) : [...current, key]))}
		/>
	);
};
const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);
