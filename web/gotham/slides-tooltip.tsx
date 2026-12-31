import { Tooltip, type TooltipProps } from "@blueprintjs/core";
import { useEffect, useRef, useState } from "react";
import "./slides-tooltip.css";

export const SlideTooltip = (props: Omit<TooltipProps, "isOpen" | "defaultIsOpen" | "onInteraction">) => {
	const [open, setOpen] = useState(false);
	const lifecycle = useRef({ disabled: Boolean(props.disabled), generation: 0 });
	if (lifecycle.current.disabled !== Boolean(props.disabled)) lifecycle.current = { disabled: Boolean(props.disabled), generation: lifecycle.current.generation + 1 };
	const generation = lifecycle.current.generation;
	useEffect(() => { if (props.disabled) setOpen(false); }, [props.disabled]);
	useEffect(() => {
		if (!open) return;
		const dismiss = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
			setOpen(false);
		};
		document.addEventListener("keydown", dismiss, true);
		return () => document.removeEventListener("keydown", dismiss, true);
	}, [open]);
	return <Tooltip {...props} portalClassName={[props.portalClassName, "gx-sl-tooltip-portal"].filter(Boolean).join(" ")} canEscapeKeyClose={false} isOpen={props.disabled ? false : open} onInteraction={(next) => { if (generation === lifecycle.current.generation) setOpen(next && !lifecycle.current.disabled); }} />;
};
