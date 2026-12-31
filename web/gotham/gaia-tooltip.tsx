import { Tooltip, type TooltipProps } from "@blueprintjs/core";
import { useCallback, useEffect, useRef, useState } from "react";
import "./gaia-tooltip.css";

export const GaiaTooltip = (props: Omit<TooltipProps, "isOpen" | "defaultIsOpen" | "onInteraction">) => {
	const [open, setOpen] = useState(false);
	const timer = useRef<ReturnType<typeof setTimeout>>();
	const disabled = useRef(props.disabled);
	disabled.current = props.disabled;
	const clearTimer = useCallback(() => {
		clearTimeout(timer.current);
		timer.current = undefined;
	}, []);
	useEffect(() => {
		clearTimer();
		if (props.disabled) setOpen(false);
		return clearTimer;
	}, [props.disabled, clearTimer]);
	useEffect(() => {
		if (!open || props.disabled) return;
		const dismiss = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
			event.preventDefault();
			event.stopPropagation();
			setOpen(false);
		};
		document.addEventListener("keydown", dismiss, true);
		return () => document.removeEventListener("keydown", dismiss, true);
	}, [open, props.disabled]);
	return <Tooltip {...props} popoverClassName={`gx-gaia-tooltip ${props.popoverClassName ?? ""}`} hoverOpenDelay={0} canEscapeKeyClose={false} isOpen={open && !props.disabled} onInteraction={(next) => {
		clearTimer();
		if (!next || disabled.current) { setOpen(false); return; }
		timer.current = setTimeout(() => { if (!disabled.current) setOpen(true); }, props.hoverOpenDelay ?? 100);
	}} />;
};
