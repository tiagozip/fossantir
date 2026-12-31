import { useState } from "react";
import { createRoot } from "react-dom/client";
import { TracksPanel } from "../../../web/gotham/gaia-panels";

const tracks = Array.from({ length: 105 }, (_, index) => ({
	key: `fleet/${index + 1}`,
	id: `${index + 1}`,
	name: `Van ${index + 1}`,
	type: "Van",
	source: "Fleet",
	lat: 50,
	lon: 5,
	stale: false,
	properties: [],
}));
const App = () => {
	const [selectedKey, setSelectedKey] = useState<string>();
	return <><button type="button" onClick={() => setSelectedKey("fleet/55")}>Select map marker</button><TracksPanel tracks={tracks} selectedKey={selectedKey} loading={false} onClose={() => {}} onLayers={() => {}} onRetry={() => {}} onCenter={() => {}} onFollow={() => {}} /></>;
};
const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);
