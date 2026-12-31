import { Button } from "@blueprintjs/core";
import { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { TrackPanelFrame } from "../../../web/gotham/gaia-track-frame";

const Frame = () => {
	const [open, setOpen] = useState(true);
	const [query, setQuery] = useState("");
	const [mine, setMine] = useState(false);
	const [largeCount, setLargeCount] = useState(false);
	const [showNotice, setShowNotice] = useState(true);
	const [longList, setLongList] = useState(false);
	const toggle = useRef<HTMLButtonElement>(null);
	return (
		<div className="gx-gaia-body">
			<nav className="gx-side-rail">
				<button ref={toggle} type="button" aria-label="Toggle live tracks" aria-expanded={open} onClick={() => setOpen(!open)}>Tracks</button>
				<button type="button" hidden aria-label="Toggle notice" onClick={() => setShowNotice(!showNotice)} />
				<button type="button" hidden aria-label="Toggle long list" onClick={() => setLongList(!longList)} />
			</nav>
			{open && (
				<TrackPanelFrame title="Live tracks" count={largeCount ? Number.MAX_SAFE_INTEGER : 2} query={query} onQuery={setQuery} onClose={() => { setOpen(false); toggle.current?.focus(); }} toolbar={<><Button size="small" variant="minimal" icon="bookmark" aria-label="My objects" aria-pressed={mine} onClick={() => setMine(!mine)} /><button type="button" hidden aria-label="Use large count" onClick={() => setLargeCount(true)} /></>} footer={showNotice && <output>{query ? `Task assigned for ${query}.` : "2 moving objects"}</output>}>
					<output aria-label="Current search">{query}</output>
					{longList && Array.from({ length: 80 }, (_, index) => `Delivery van ${index + 1}`).map((label) => <div key={label} style={{ height: 40 }}>{label}</div>)}
				</TrackPanelFrame>
			)}
			<main className="gx-map-area" aria-label="Map" />
		</div>
	);
};

const root = document.getElementById("root");
if (root) createRoot(root).render(<Frame />);
