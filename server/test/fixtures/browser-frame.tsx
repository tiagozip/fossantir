import { Button } from "@blueprintjs/core";
import { createRoot } from "react-dom/client";

const root = document.getElementById("root");
if (!root) throw new Error("Missing Browser frame fixture root");
createRoot(root).render(
	<div className="gx-br">
		<div className="gx-br-top">
			<Button variant="minimal" size="small" icon="arrow-left" text="All results" />
			<span className="gx-br-top-sep" />
			<span className="gx-br-top-title">Documents</span>
			<span className="gx-br-top-count">Showing 10000 of 10000 results</span>
			<span className="gx-toolbar-spacer" />
			<Button variant="minimal" size="small" icon="add" aria-label="New document" onClick={(event) => { event.currentTarget.setAttribute("aria-label", "New document reached"); }} />
		</div>
	</div>,
);
