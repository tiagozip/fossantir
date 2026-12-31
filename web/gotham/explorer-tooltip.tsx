import { Tooltip, type TooltipProps } from "@blueprintjs/core";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

export const ExplorerTooltip = ({ disabled, ...props }: TooltipProps) => {
	const [open, setOpen] = useState(false);
	const target = useRef<Node | null>(null);
	const interaction = useMemo(() => ({ disabled }), [disabled]);
	const currentInteraction = useRef(interaction);
	useLayoutEffect(() => {
		currentInteraction.current = interaction;
		if (interaction.disabled) setOpen(false);
	}, [interaction]);
	useEffect(() => {
		if (!open) return;
		const dismissKey = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
			setOpen(false);
		};
		const dismissFocus = (event: FocusEvent) => {
			if (event.target instanceof Node && target.current?.contains(event.target)) return;
			setOpen(false);
		};
		document.addEventListener("keydown", dismissKey, true);
		document.addEventListener("focusin", dismissFocus, true);
		return () => {
			document.removeEventListener("keydown", dismissKey, true);
			document.removeEventListener("focusin", dismissFocus, true);
		};
	}, [open]);
	return (
		<Tooltip
			{...props}
			disabled={disabled}
			canEscapeKeyClose={false}
			portalClassName="gx-xp-tooltip-portal"
			isOpen={disabled ? false : open}
			onInteraction={(next, event) => {
				if (interaction !== currentInteraction.current || (next && interaction.disabled)) return;
				if (next && event?.currentTarget instanceof Node) target.current = event.currentTarget;
				setOpen(next);
			}}
		/>
	);
};
