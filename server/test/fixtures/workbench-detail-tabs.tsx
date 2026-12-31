import { Button, Menu, MenuItem, Popover, Tab, Tabs } from "@blueprintjs/core";
import { useState } from "react";
import { createRoot } from "react-dom/client";

const App = () => {
	const [tab, setTab] = useState("checklist");
	return <aside className="gx-wb-panel"><header className="gx-wb-panel-bar"><span className="gx-oe-ellipsis">{"Civilian case record ".repeat(12)}</span><Button variant="minimal" className="gx-wb-icon" icon="star-empty" aria-label="Star card" /><Popover minimal placement="bottom-start" content={<Menu><MenuItem text="Move to Intake" /></Menu>}><Button variant="minimal" className="gx-wb-icon" icon="caret-down" aria-label="Move card" /></Popover><span className="gx-toolbar-spacer" /><Button variant="minimal" className="gx-wb-icon" icon="double-chevron-left" aria-label="Open dossier" /><span className="gx-wb-mark">Civilian case record</span><Button variant="minimal" className="gx-wb-icon" icon="cross" aria-label="Close details" /></header><div className="gx-wb-tabs"><Tabs id="gx-wb-tabs" selectedTabId={tab} onChange={(t) => setTab(String(t))} size="large">{["checklist", "profile", "links", "activity"].map((t) => <Tab key={t} id={t} title={t.charAt(0).toUpperCase() + t.slice(1)} />)}</Tabs><span className="gx-toolbar-spacer" /><span className="gx-wb-tabs-sep" /><Button variant="minimal" icon="pulse" aria-label="Show activity" onClick={() => setTab("activity")} /></div><div className="gx-wb-moveto"><span className="gx-wb-moveto-label">Move to</span><span className="bp6-popover-target"><Button variant="minimal" className="gx-wb-moveto-btn"><svg width="14" height="14" /><span className="gx-wb-moveto-board">Investigations collection</span><svg width="14" height="14" /><span className="gx-wb-diamond" style={{ width: 8, height: 8 }} /><span className="gx-wb-moveto-stage">In progress</span><span className="gx-toolbar-spacer" /><svg width="16" height="16" /></Button></span></div></aside>;
};

const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);
