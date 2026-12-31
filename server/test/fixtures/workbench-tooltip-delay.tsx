import { Button } from "@blueprintjs/core";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { WorkbenchTooltip } from "../../../web/gotham/workbench-tooltip";

const Fixture = () => {
	const [disabled, setDisabled] = useState(false);
	return (
		<div style={{ padding: 80 }}>
			<WorkbenchTooltip content="Archive selected card" compact placement="bottom" hoverOpenDelay={400} openOnTargetFocus={false} disabled={disabled} renderTarget={({ isOpen: _open, ...props }) => <Button {...props} aria-label="Archive selected card" disabled={disabled} icon="archive" />} />
			<button type="button" style={{ marginLeft: 200 }} onClick={() => setDisabled((value) => !value)}>Toggle disabled</button>
			<output aria-label="Disabled state">{String(disabled)}</output>
		</div>
	);
};
const root = document.getElementById("root");
if (root) createRoot(root).render(<Fixture />);
