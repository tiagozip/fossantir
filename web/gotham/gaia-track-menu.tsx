import { Button, Classes, Menu, Popover } from "@blueprintjs/core";
import { type ReactNode, type Ref, useEffect, useRef, useState } from "react";

export const TrackMenuButton = ({ name, menu, buttonRef }: { name: string; menu: React.JSX.Element; buttonRef?: Ref<HTMLButtonElement> }) => {
	const button = useRef<HTMLButtonElement>(null);
	const returnFocus = useRef(false);
	const [open, setOpen] = useState(false);
	const content = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (!open) return;
		const close = () => {
			returnFocus.current = true;
			setOpen(false);
		};
		window.addEventListener("popstate", close);
		return () => window.removeEventListener("popstate", close);
	}, [open]);
	return <Popover isOpen={open} enforceFocus={false} shouldReturnFocusOnClose={false} canEscapeKeyClose={false} onInteraction={(next, event) => {
		if (!next && event?.target instanceof Node && content.current?.contains(event.target)) returnFocus.current = true;
		setOpen(next);
	}} content={<div ref={content} onKeyDownCapture={(event) => {
		if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
		if (event.key === "Tab") {
			content.current?.setAttribute("inert", "");
			returnFocus.current = false;
			setOpen(false);
			button.current?.focus();
			return;
		}
		if (event.key !== "Escape") return;
		event.preventDefault();
		event.stopPropagation();
		content.current?.setAttribute("inert", "");
		returnFocus.current = true;
		setOpen(false);
		button.current?.focus();
	}}>{menu}</div>} placement="bottom-end" onOpening={() => content.current?.removeAttribute("inert")} onClosing={() => content.current?.setAttribute("inert", "")} onClosed={() => {
		content.current?.removeAttribute("inert");
		if (!returnFocus.current) return;
		returnFocus.current = false;
		const active = document.activeElement;
		if (!active || active === document.body || active === document.documentElement || content.current?.contains(active)) button.current?.focus();
	}}><Button ref={(element) => { button.current = element; if (typeof buttonRef === "function") buttonRef(element); else if (buttonRef) buttonRef.current = element; }} small icon="more" active={open} aria-expanded={open} aria-label={`More actions for ${name}`} title="More actions" /></Popover>;
};

const enabled = (menu: HTMLUListElement) => Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])'));

export const TrackActionMenu = ({ children, label = "Track actions" }: { children: ReactNode; label?: string }) => {
	const menu = useRef<HTMLUListElement>(null);
	useEffect(() => {
		const frame = requestAnimationFrame(() => { if (menu.current) enabled(menu.current)[0]?.focus(); });
		const leaveTrap = (event: FocusEvent) => {
			const list = menu.current;
			if (!list || !(event.target instanceof HTMLElement) || !event.target.classList.contains(Classes.OVERLAY_START_FOCUS_TRAP)) return;
			if (!list.closest(`.${Classes.OVERLAY}`)?.contains(event.target) || list.closest("[inert]")) return;
			enabled(list)[0]?.focus();
		};
		document.addEventListener("focusin", leaveTrap, true);
		return () => { cancelAnimationFrame(frame); document.removeEventListener("focusin", leaveTrap, true); };
	}, []);
	return <Menu ulRef={menu} aria-label={label} onKeyDown={(e) => {
		if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
		if (!["Home", "End", "ArrowDown", "ArrowUp"].includes(e.key)) return;
		const items = enabled(e.currentTarget);
		if (!items.length) return;
		e.preventDefault();
		e.stopPropagation();
		const i = items.indexOf(document.activeElement as HTMLElement);
		const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : (i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
		items[next].focus();
	}}>{children}</Menu>;
};
