import { type KeyboardEvent as ReactKeyboardEvent, type SyntheticEvent, useCallback, useEffect, useRef, useState } from "react";
import "./gaia-menu-states.css";

export const useMenuDismissal = (portalClassName: string) => {
	const [open, setOpen] = useState(false);
	const trigger = useRef<HTMLButtonElement>(null);
	const heldTriggerKey = useRef("");
	const openingKey = useRef("");
	const closing = useRef(false);
	const returnFocus = useRef(false);
	const focusFrame = useRef(0);
	const cancelFocusFrame = useCallback(() => {
		if (!focusFrame.current) return;
		cancelAnimationFrame(focusFrame.current);
		focusFrame.current = 0;
	}, []);
	useEffect(() => {
		const clearHeldKey = (event: KeyboardEvent) => {
			if (event.key === openingKey.current) {
				openingKey.current = "";
				if (event.target instanceof Element && event.target.closest(`.${portalClassName}`)) {
					event.preventDefault();
					event.stopImmediatePropagation();
				}
			}
			if (event.key !== heldTriggerKey.current) return;
			heldTriggerKey.current = "";
			if (event.target !== trigger.current) return;
			event.preventDefault();
			event.stopImmediatePropagation();
		};
		const clearOnBlur = () => { heldTriggerKey.current = ""; openingKey.current = ""; };
		window.addEventListener("keyup", clearHeldKey, true);
		window.addEventListener("blur", clearOnBlur);
		return () => {
			cancelFocusFrame();
			window.removeEventListener("keyup", clearHeldKey, true);
			window.removeEventListener("blur", clearOnBlur);
		};
	}, [cancelFocusFrame, portalClassName]);
	const markClosing = () => {
		cancelFocusFrame();
		closing.current = true;
	};
	const preventActivation = (event: SyntheticEvent) => {
		if (!closing.current) return;
		event.preventDefault();
		event.stopPropagation();
	};
	const menuItemRoles = ":is([role=menuitem], [role=menuitemcheckbox], [role=menuitemradio])";
	const handleKey = (event: ReactKeyboardEvent) => {
		if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
		const target = event.target;
		if (!(target instanceof Element)) return;
		const portal = target.closest(`.${portalClassName}`);
		if (!portal && target !== trigger.current) return;
		if (!open && target === trigger.current && !event.repeat && (event.key === "Enter" || event.key === " ")) openingKey.current = event.key;
		if (!event.repeat && heldTriggerKey.current) heldTriggerKey.current = "";
		if (target === trigger.current && (event.repeat || heldTriggerKey.current === event.key) && (event.key === "Enter" || event.key === " ")) {
			event.preventDefault();
			event.stopPropagation();
			return;
		}
		if (open && !closing.current && ["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
			const root = portal ?? document.querySelector(`.${portalClassName}`);
			if (!root) return;
			const items = Array.from(root.querySelectorAll<HTMLElement>(`:is(${menuItemRoles}, button):not(:disabled):not([aria-disabled='true'])`)).filter((el) => el.offsetParent !== null);
			if (!items.length) return;
			const current = document.activeElement instanceof HTMLElement ? items.indexOf(document.activeElement) : -1;
			const last = items.length - 1;
			const next = event.key === "Home" ? 0 : event.key === "End" ? last : event.key === "ArrowDown" ? (current + 1) % items.length : current <= 0 ? last : current - 1;
			event.preventDefault();
			event.stopPropagation();
			items[next]?.focus();
			return;
		}
		if (event.key === "Escape" && open) {
			event.preventDefault();
			event.stopPropagation();
			returnFocus.current = true;
			markClosing();
			setOpen(false);
		} else if (event.key === "Tab" && open) {
			returnFocus.current = false;
			markClosing();
			setOpen(false);
			if (portal) trigger.current?.focus();
		} else if (event.key === "Tab" && portal && closing.current) {
			returnFocus.current = false;
			trigger.current?.focus();
		}
	};
	return {
		trigger,
		handleKey,
		popover: {
			isOpen: open,
			autoFocus: false,
			enforceFocus: false,
			canEscapeKeyClose: false,
			portalClassName,
			onInteraction: (nextOpen: boolean, event?: SyntheticEvent<HTMLElement>) => {
				if (nextOpen) returnFocus.current = false;
				else if (event && (event.nativeEvent instanceof KeyboardEvent || event.target instanceof Element && !!event.target.closest(`.${portalClassName}`))) returnFocus.current = true;
				setOpen(nextOpen);
			},
			onClosed: () => {
				if (!returnFocus.current) return;
				returnFocus.current = false;
				const active = document.activeElement;
				if (active === document.body || active === trigger.current || active?.closest(`.${portalClassName}`)) trigger.current?.focus();
			},
			onOpening: (node: HTMLElement) => {
				closing.current = false;
				cancelFocusFrame();
				focusFrame.current = requestAnimationFrame(() => {
					focusFrame.current = 0;
					if (closing.current || !node.isConnected) return;
					const active = document.activeElement;
					if (active && active !== document.body && active !== trigger.current && !active.closest(`.${portalClassName}`)) return;
					if (active && node.contains(active)) return;
					const item = node.querySelector<HTMLElement>(`:is(${menuItemRoles}, button):not(:disabled):not([aria-disabled='true'])`);
					const fallback = item ? undefined : Array.from(node.querySelectorAll<HTMLElement>(":is([tabindex='0'], [tabindex='-1']):not(:disabled)")).find((el) => !el.closest(`${menuItemRoles}, [aria-disabled='true'], [aria-hidden='true']`));
					(item ?? fallback ?? node).focus({ preventScroll: true });
				});
			},
			onClose: markClosing,
			onClosing: markClosing,
		},
		menu: {
			onClickCapture: preventActivation,
			onKeyDownCapture: (event: ReactKeyboardEvent) => {
				if (event.key === "Enter" || event.key === " ") {
					if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.key === openingKey.current) {
						event.preventDefault();
						event.stopPropagation();
						return;
					}
					if (!closing.current) heldTriggerKey.current = event.key;
					preventActivation(event);
				}
			},
		},
	};
};
