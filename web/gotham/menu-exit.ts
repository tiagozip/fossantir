import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useRef } from "react";

type Exit = { trigger?: HTMLElement; armed?: boolean; stop?: () => void; release?: () => void; close?: () => void };

const navigationKeys = new Set(["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End"]);
const workbenchMenuKeys = new Set(["more", "sort", "group", "priorityFilter", "moveCard", "cardPriority", "moveTo", "add"]);
const inertOnEscape = (key: string) => (workbenchMenuKeys.has(key) && key !== "add") || key.startsWith("stage:");

const lostFocus = () => {
	const active = document.activeElement;
	return !active || active === document.body || !!active.closest(".bp6-portal");
};

const guards = new Set<() => void>();

const releaseGuards = () => {
	for (const release of [...guards]) release();
};

const handoff = (exit: Exit, trigger: HTMLElement) => {
	releaseGuards();
	trigger.focus();
	const guard = (event: FocusEvent) => {
		const target = event.target;
		if (!(target instanceof HTMLElement) || !target.closest(".bp6-portal")) return;
		if (trigger.isConnected) trigger.focus();
	};
	document.addEventListener("focusin", guard, true);
	const timers: ReturnType<typeof setTimeout>[] = [];
	const settle = () => {
		if (trigger.isConnected && lostFocus()) trigger.focus();
	};
	const frame = requestAnimationFrame(settle);
	for (const delay of [0, 50, 150]) timers.push(setTimeout(settle, delay));
	const release = () => {
		document.removeEventListener("focusin", guard, true);
		cancelAnimationFrame(frame);
		for (const timer of timers) clearTimeout(timer);
		guards.delete(release);
		if (exit.release === release) exit.release = undefined;
	};
	timers.push(setTimeout(release, 500));
	guards.add(release);
	exit.release = release;
};

export const useMenuExit = () => {
	const exits = useRef(new Map<string, Exit>());
	const openingKeys = useRef(new Map<string, EventTarget | null>());
	const canceledUntilRelease = useRef(new Set<string>());
	useEffect(() => {
		const down = (event: KeyboardEvent) => {
			if (event.key === " " || event.key === "Enter") openingKeys.current.set(event.key, event.target);
		};
		const up = (event: KeyboardEvent) => { openingKeys.current.delete(event.key); canceledUntilRelease.current.delete(event.key); };
		const blur = () => { openingKeys.current.clear(); canceledUntilRelease.current.clear(); };
		document.addEventListener("keydown", down, true);
		document.addEventListener("keyup", up, true);
		let board = new URLSearchParams(location.search).get("board");
		const navigate = () => {
			const requested = new URLSearchParams(location.search).get("board");
			if (requested === board) return;
			board = requested;
			openingKeys.current.clear();
			canceledUntilRelease.current.clear();
			for (const exit of exits.current.values()) {
				exit.stop?.();
				exit.release?.();
			}
		};
		window.addEventListener("blur", blur);
		window.addEventListener("popstate", navigate);
		return () => {
			window.removeEventListener("popstate", navigate);
			document.removeEventListener("keydown", down, true);
			document.removeEventListener("keyup", up, true);
			window.removeEventListener("blur", blur);
			for (const exit of exits.current.values()) {
				exit.stop?.();
				exit.release?.();
			}
		};
	}, []);
	const entry = (key: string) => {
		const found = exits.current.get(key);
		if (found) return found;
		const created: Exit = {};
		exits.current.set(key, created);
		return created;
	};
	return (key: string) => ({
		onOpening: (node: HTMLElement) => {
			const portal = node.closest<HTMLElement>(".bp6-portal");
			if (inertOnEscape(key) && portal) portal.inert = false;
			const exit = entry(key);
			const active = document.activeElement;
			if (active instanceof HTMLElement && !active.closest(".bp6-portal")) exit.trigger = active;
			releaseGuards();
			focusFirstItem(node);
			exit.stop?.();
			exit.armed = false;
			const held = new Set([...openingKeys.current].filter(([, target]) => target instanceof Node && exit.trigger?.contains(target)).map(([key]) => key));
			const canceledKeys = new Set(canceledUntilRelease.current);
			const generations = new Map<string, number>();
			let canceledRelease = false;
			const keydown = (event: KeyboardEvent) => {
				const ownsTrap = event.target instanceof HTMLElement && event.target.matches(".bp6-overlay-start-focus-trap, .bp6-overlay-end-focus-trap") && event.target.parentElement === node.parentElement;
				if (key === "add" && (event.isComposing || event.keyCode === 229) && (event.key === "Enter" || event.key === "ArrowDown" || event.key === "ArrowUp") && event.target instanceof HTMLInputElement && node.contains(event.target)) {
					event.stopImmediatePropagation();
					return;
				}
				if (inertOnEscape(key) && (event.key === " " || event.key === "Enter") && event.target instanceof Node && (node.contains(event.target) || exit.trigger?.contains(event.target) || ownsTrap)) {
					if (event.repeat && canceledUntilRelease.current.has(event.key)) {
						event.preventDefault();
						event.stopImmediatePropagation();
						return;
					}
					if (!event.repeat) {
						generations.set(event.key, (generations.get(event.key) ?? 0) + 1);
						canceledKeys.delete(event.key);
						canceledRelease = false;
					}
					held.add(event.key);
				}
				if (event.key === "Escape") {
					if ((workbenchMenuKeys.has(key) || key.startsWith("stage:")) && (event.isComposing || event.keyCode === 229) && event.target instanceof Node && (node.contains(event.target) || ownsTrap)) {
						event.stopImmediatePropagation();
						return;
					}
					exit.armed = true;
					for (const heldKey of held) {
						canceledKeys.add(heldKey);
						canceledUntilRelease.current.add(heldKey);
					}
					return;
				}
				if (event.key !== "Tab" || event.isComposing || event.keyCode === 229) return;
				const trigger = exit.trigger;
				if (!trigger?.isConnected) return;
				if (exit.armed) {
					exit.armed = false;
					event.preventDefault();
					handoff(exit, trigger);
					return;
				}
				const active = document.activeElement;
				if (!(active instanceof HTMLElement) || !active.closest(".bp6-portal")) return;
				event.preventDefault();
				active.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
				handoff(exit, trigger);
			};
			const arrows = (event: KeyboardEvent) => {
				if (event.isComposing || event.keyCode === 229 || !navigationKeys.has(event.key)) return;
				const menu = node.querySelector<HTMLElement>(".bp6-menu");
				const active = document.activeElement;
				if (!menu || !(active instanceof HTMLElement) || !active.closest(".bp6-portal")) return;
				if (moveMenuFocus({ key: event.key, currentTarget: menu, preventDefault: () => event.preventDefault() } as unknown as ReactKeyboardEvent<HTMLElement>)) event.stopPropagation();
			};
			let closed = false;
			const keyup = (event: KeyboardEvent) => {
				const generation = generations.get(event.key);
				canceledRelease = canceledKeys.delete(event.key);
				setTimeout(() => { canceledRelease = false; }, 0);
				setTimeout(() => {
					if (generations.get(event.key) !== generation) return;
					held.delete(event.key);
					if (closed && !canceledKeys.size) stop();
				}, 0);
			};
			const click = (event: MouseEvent) => {
				if (!inertOnEscape(key) || !canceledRelease || event.detail !== 0 || !(event.target instanceof Node) || !exit.trigger?.contains(event.target)) return;
				event.preventDefault();
				event.stopImmediatePropagation();
			};
			const blur = () => {
				held.clear();
				canceledKeys.clear();
				if (closed) stop();
			};
			window.addEventListener("blur", blur);
			document.addEventListener("keydown", keydown, true);
			document.addEventListener("keydown", arrows, true);
			document.addEventListener("keyup", keyup, true);
			document.addEventListener("click", click, true);
			const close = () => {
				closed = true;
				if (!canceledKeys.size) stop();
			};
			const stop = () => {
				if (exit.close === close) exit.close = undefined;
				if (exit.stop === stop) exit.stop = undefined;
				window.removeEventListener("blur", blur);
				document.removeEventListener("keydown", keydown, true);
				document.removeEventListener("keydown", arrows, true);
				document.removeEventListener("keyup", keyup, true);
				document.removeEventListener("click", click, true);
			};
			exit.close = close;
			exit.stop = stop;
		},
		onClosing: (node: HTMLElement) => {
			const active = document.activeElement;
			if (!inertOnEscape(key) || !entry(key).armed || !(active instanceof HTMLElement) || !node.contains(active)) return;
			entry(key).trigger?.focus();
			const portal = node.closest<HTMLElement>(".bp6-portal");
			if (portal) portal.inert = true;
		},
		onClosed: () => {
			const exit = entry(key);
			if (exit.close) exit.close();
			else exit.stop?.();
		},
	});
};

const itemsOf = (menu: HTMLElement) =>
	[...menu.querySelectorAll<HTMLElement>(":scope > li > .bp6-menu-item, :scope > li > .bp6-popover-target[role=menuitem]")].filter((item) => !item.classList.contains("bp6-disabled") && !item.querySelector(":scope > .bp6-disabled"));

const parentItemOf = (inner: HTMLElement) => {
	for (let node = inner.parentElement; node; node = node.parentElement) {
		const target = node.querySelector<HTMLElement>(":scope > .bp6-popover-target[role=menuitem]");
		if (target) return target;
	}
	return undefined;
};

const submenuOf = (item: HTMLElement | null) => (item?.matches(".bp6-popover-target[role=menuitem]") ? item.closest<HTMLElement>(".bp6-submenu") : null);

export const focusFirstItem = (node: HTMLElement) => {
	const menu = node.querySelector<HTMLElement>(".bp6-menu");
	if (menu) itemsOf(menu)[0]?.focus();
};

export const moveMenuFocus = (event: ReactKeyboardEvent<HTMLElement>) => {
	if (event.nativeEvent?.isComposing || event.nativeEvent?.keyCode === 229) return false;
	const menu = event.currentTarget;
	const current = document.activeElement as HTMLElement | null;
	const owner = current?.closest<HTMLElement>(".bp6-menu");
	if (current && owner && owner !== menu && menu.contains(current)) {
		if (event.key === "ArrowLeft") {
			event.preventDefault();
			parentItemOf(owner)?.focus();
			return true;
		}
		return moveWithin(event, owner);
	}
	const submenu = submenuOf(current);
	if (submenu && current && (event.key === "ArrowRight" || event.key === "Enter" || event.key === " ")) {
		event.preventDefault();
		if (!submenu.querySelector(".bp6-overlay-open")) current.click();
		let tries = 0;
		const focusFirst = () => {
			const inner = submenu.querySelector<HTMLElement>(".bp6-overlay .bp6-menu");
			const first = inner ? itemsOf(inner)[0] : undefined;
			if (first) first.focus();
			else if (tries++ < 20) setTimeout(focusFirst, 25);
		};
		focusFirst();
		return true;
	}
	return moveWithin(event, menu);
};

const moveWithin = (event: ReactKeyboardEvent<HTMLElement>, menu: HTMLElement) => {
	const steps: Record<string, number> = { ArrowDown: 1, ArrowUp: -1, Home: Number.NEGATIVE_INFINITY, End: Number.POSITIVE_INFINITY };
	const step = steps[event.key];
	if (step === undefined) return false;
	const items = itemsOf(menu);
	if (!items.length) return false;
	event.preventDefault();
	const at = items.indexOf(document.activeElement as HTMLElement);
	const next = step === Number.NEGATIVE_INFINITY ? 0 : step === Number.POSITIVE_INFINITY ? items.length - 1 : (at + step + items.length) % items.length;
	items[next]?.focus();
	return true;
};

export const useMenuKeys = (active: boolean, root: () => HTMLElement | null) => {
	useEffect(() => {
		if (!active) return;
		const handler = (event: KeyboardEvent) => {
			if (event.isComposing || event.keyCode === 229 || !navigationKeys.has(event.key)) return;
			const menu = root()?.querySelector<HTMLElement>(".bp6-menu");
			const current = document.activeElement;
			if (!menu || !(current instanceof HTMLElement) || !menu.contains(current)) return;
			if (moveMenuFocus({ key: event.key, currentTarget: menu, preventDefault: () => event.preventDefault() } as unknown as ReactKeyboardEvent<HTMLElement>)) event.stopPropagation();
		};
		document.addEventListener("keydown", handler, true);
		return () => document.removeEventListener("keydown", handler, true);
	}, [active, root]);
};
