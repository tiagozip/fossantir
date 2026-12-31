import { useEffect, useRef } from "react";

const opening = (key: string) => key === " " || key === "Enter";

export const useStaleKeyGuard = (trigger: { current: HTMLElement | null }) => {
	const held = useRef(new Set<string>());
	const escaped = useRef(false);
	useEffect(() => {
		const down = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				if (held.current.size) escaped.current = true;
				return;
			}
			if (opening(event.key) && event.target instanceof Node && trigger.current?.contains(event.target)) held.current.add(event.key);
		};
		const up = (event: KeyboardEvent) => {
			setTimeout(() => {
				held.current.delete(event.key);
				if (!held.current.size) escaped.current = false;
			}, 0);
		};
		const clear = () => {
			held.current.clear();
			escaped.current = false;
		};
		const click = (event: MouseEvent) => {
			if (!escaped.current || !held.current.size || event.detail !== 0) return;
			if (!(event.target instanceof Node) || !trigger.current?.contains(event.target)) return;
			event.preventDefault();
			event.stopImmediatePropagation();
			clear();
		};
		document.addEventListener("keydown", down, true);
		document.addEventListener("keyup", up, true);
		document.addEventListener("click", click, true);
		window.addEventListener("blur", clear);
		return () => {
			document.removeEventListener("keydown", down, true);
			document.removeEventListener("keyup", up, true);
			document.removeEventListener("click", click, true);
			window.removeEventListener("blur", clear);
		};
	}, [trigger]);
};
