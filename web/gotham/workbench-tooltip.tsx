import { Tooltip, type TooltipProps } from "@blueprintjs/core";
import { useEffect, useRef, useState } from "react";

export const WorkbenchTooltip = (props: Omit<TooltipProps, "isOpen" | "defaultIsOpen" | "onInteraction">) => {
	const [open, setOpen] = useState(false);
	const disabled = !!props.disabled;
	const disabledNow = useRef(disabled);
	disabledNow.current = disabled;
	useEffect(() => {
		if (disabled) setOpen(false);
	}, [disabled]);
	useEffect(() => {
		if (!open || disabled) return;
		const dismiss = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
			setOpen(false);
		};
		document.addEventListener("keydown", dismiss, true);
		return () => document.removeEventListener("keydown", dismiss, true);
	}, [open, disabled]);
	return <Tooltip {...props} isOpen={open && !disabled} onInteraction={(next) => setOpen(next && !disabledNow.current)} canEscapeKeyClose={false} />;
};
