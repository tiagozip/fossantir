type KeyLike = { key: string; repeat?: boolean };

const activates = (key: string) => key === "Enter" || key === " ";

const controls = "button, a, summary, [role=button], [role=link], [role=tab], [role=option], [role=checkbox], [role=switch], [role=radio], [role^=menuitem]";

const describe = (node: Element) => [node.tagName, node.getAttribute("role"), node.getAttribute("aria-label"), node.textContent].join("\n");

export const isReplacement = (origin: EventTarget | null | undefined, target: EventTarget | null) =>
	origin instanceof Element && target instanceof Element && !origin.isConnected && describe(origin) === describe(target);

export const createKeyOrigins = (same: (origin: EventTarget | null | undefined, target: EventTarget | null) => boolean = isReplacement) => {
	const origins = new Map<string, EventTarget | null>();
	const foreign = (key: string, target: EventTarget | null) => origins.get(key) !== target && !same(origins.get(key), target);
	return {
		down: ({ key, repeat }: KeyLike, target: EventTarget | null) => {
			if (!activates(key)) return false;
			if (repeat) return foreign(key, target);
			origins.set(key, target);
			return false;
		},
		up: ({ key }: KeyLike, target: EventTarget | null) => {
			if (!activates(key)) return false;
			const inherited = foreign(key, target);
			origins.delete(key);
			return inherited;
		},
		reset: () => origins.clear(),
	};
};

const install = () => {
	const origins = createKeyOrigins();
	let released: Element | undefined;
	const controlOf = (target: EventTarget | null) => (target instanceof Element && target.closest(controls) ? target : undefined);
	document.addEventListener("keydown", (event) => {
		if (event.key === "Escape" && !event.isComposing && event.keyCode !== 229) origins.reset();
		if (!origins.down(event, event.target) || !controlOf(event.target)) return;
		event.preventDefault();
		event.stopPropagation();
	}, true);
	document.addEventListener("keyup", (event) => {
		released = undefined;
		if (!origins.up(event, event.target)) return;
		const control = controlOf(event.target);
		if (!control) return;
		event.preventDefault();
		released = control;
		setTimeout(() => {
			if (released === control) released = undefined;
		}, 0);
	}, true);
	window.addEventListener("click", (event) => {
		if (!released || event.detail !== 0 || !(event.target instanceof Node) || !released.contains(event.target)) return;
		event.preventDefault();
		event.stopImmediatePropagation();
	}, true);
	window.addEventListener("blur", origins.reset);
};

if (typeof document !== "undefined") install();
