import { Button } from "@blueprintjs/core";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { SlideTooltip } from "../../../web/gotham/slides-tooltip";

const Fixture = () => {
	const [disabled, setDisabled] = useState(false);
	return <>
		<button type="button" onClick={() => setDisabled((value) => !value)}>Toggle disabled</button>
		<SlideTooltip content="Move slide" disabled={disabled} hoverOpenDelay={400} openOnTargetFocus={false}><Button disabled={disabled} text="Move" /></SlideTooltip>
	</>;
};

createRoot(document.getElementById("root")!).render(<Fixture />);
