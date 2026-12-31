(() => {
	const SECTIONS = [
		{
			id: "connections",
			label: "Connections",
			src: "/workspace/fossantir-connections?embedded=1",
			icon: "data-connection",
			path: "M1 9.52c.889.641 2.308 1.133 4.003 1.354L5 11a6 6 0 0 0 2.664 4.988Q7.337 16 7 16c-3.215 0-5.846-.85-5.993-1.906L1 14zM11 6c2.762 0 5 2.238 5 5s-2.238 5-5 5-5-2.238-5-5 2.238-5 5-5m1 1-4 5h2.5l-.5 3 4-5h-2.5zm1-3.48v1.822a6.002 6.002 0 0 0-7.9 4.556l-.248-.03c-2.168-.28-3.733-.966-3.845-1.774L1 8V3.52C2.22 4.4 4.44 5 7 5s4.78-.6 6-1.48M7 0c3.31 0 6 .9 6 2s-2.69 2-6 2c-3.32 0-6-.9-6-2s2.68-2 6-2",
		},
		{
			id: "access",
			label: "Access",
			src: "/workspace/fossantir-access?embedded=1",
			icon: "shield",
			path: "M8 16q7-4.572 7-12.571-2.334 0-7-3.429-4.666 3.429-7 3.429 0 8 7 12.571M8 2.121c2.005 1.388 3.715 2.304 5.186 2.735-.342 3.702-2.05 6.683-5.186 9.038z",
		},
		{
			id: "ai-models",
			label: "AI models",
			src: "/workspace/fossantir-ai-models?embedded=1",
			icon: "lab-test",
			path: "M8 1l1.8 4.2L14 7l-4.2 1.8L8 13l-1.8-4.2L2 7l4.2-1.8zM13 11l.7 1.6L15.3 13l-1.6.7L13 15.3l-.7-1.6L10.7 13l1.6-.4z",
		},
		{
			id: "product",
			label: "Product",
			src: "/workspace/fossantir-product?embedded=1",
			icon: "application",
			path: "M14 1H2C.9 1 0 1.9 0 3v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V3c0-1.1-.9-2-2-2m0 12H2V5h12z",
		},
	];
	const PARAM = "fossantir";
	const find = (part) =>
		document.querySelector(`[class*="control-panel-shell__${part}__"]`);
	const cls = (node, part) =>
		[...node.classList].find((c) =>
			c.startsWith(`control-panel-shell__${part}__`),
		);
	const wanted = () => {
		const id = new URLSearchParams(location.search).get(PARAM);
		return SECTIONS.find((s) => s.id === id);
	};

	const buildItem = (template, spec) => {
		const item = template.cloneNode(true);
		item.className = cls(template, "sidebar-link");
		item.removeAttribute("data-test-id");
		item.dataset.fossantirSection = spec.id;
		const anchor = item.querySelector("a");
		anchor.href = `${location.pathname}?${PARAM}=${spec.id}`;
		anchor.addEventListener("click", (event) => {
			if (
				event.metaKey ||
				event.ctrlKey ||
				event.shiftKey ||
				event.button !== 0
			)
				return;
			event.preventDefault();
			if (wanted()?.id !== spec.id)
				history.pushState(null, "", `${location.pathname}?${PARAM}=${spec.id}`);
			reconcile();
		});
		const icon = item.querySelector('[class*="sidebar-item-icon__"]');
		if (icon) {
			icon.className = icon.className.replace(
				/bp6-icon-[\w-]+/,
				`bp6-icon-${spec.icon}`,
			);
			const svg = icon.querySelector("svg");
			svg.setAttribute("data-icon", spec.icon);
			svg.innerHTML = `<path fill-rule="evenodd" d="${spec.path}"></path>`;
		}
		item.querySelector('[class*="sidebar-item-name__"]').textContent =
			spec.label;
		item.querySelector('[class*="sidebar-item-label__"]')?.replaceChildren();
		return item;
	};

	const buildGroup = (sidebar) => {
		const section = sidebar.querySelector('[class*="sidebar-section__"]');
		const template = [
			...section.querySelectorAll('[class*="sidebar-link__"]'),
		].find(
			(li) =>
				li.querySelector("a")?.getAttribute("href") && li.querySelector("svg"),
		);
		const tabs = find("sidebar-tabs");
		const group = tabs?.querySelector('[class*="sidebar-group__"]');
		const header = group?.querySelector('[class*="sidebar-group-header__"]');
		if (!template || !tabs || !group || !header) return undefined;
		const wrapper = tabs.cloneNode(false);
		const inner = group.cloneNode(false);
		const head = header.cloneNode(false);
		head.classList.remove(
			...[...head.classList].filter(
				(c) => c.includes("walkthrough") || c.includes("favorites-header"),
			),
		);
		const name = header
			.querySelector('[class*="sidebar-group-name__"]')
			.cloneNode(false);
		name.textContent = "fossantir";
		head.append(name);
		const list = group
			.querySelector('[class*="sidebar-group-tabs__"]')
			.cloneNode(false);
		for (const spec of SECTIONS) list.append(buildItem(template, spec));
		inner.append(head, list);
		wrapper.append(inner);
		wrapper.dataset.fossantirGroup = "";
		return wrapper;
	};

	const ensureGroup = () => {
		const sidebar = find("settings-sidebar");
		if (!sidebar) return undefined;
		const existing = sidebar.querySelector("[data-fossantir-group]");
		if (existing) return existing;
		const favorites = sidebar
			.querySelector('[class*="favorites-header__"]')
			?.closest('[class*="sidebar-tabs__"]');
		if (!favorites) return undefined;
		const group = buildGroup(sidebar);
		if (!group) return undefined;
		const divider = sidebar.querySelector(".bp6-divider");
		favorites.before(group);
		if (divider) favorites.before(divider.cloneNode(true));
		return group;
	};

	const mounted = () => document.querySelector("[data-fossantir-frame]");

	const unmount = () => {
		mounted()?.remove();
		for (const node of document.querySelectorAll("[data-fossantir-hidden]")) {
			node.style.removeProperty("display");
			node.removeAttribute("data-fossantir-hidden");
		}
	};

	const mount = (spec) => {
		const content = find("settings-content");
		if (!content?.parentElement) return;
		const existing = mounted();
		if (existing?.dataset.fossantirFrame === spec.id) return;
		existing?.remove();
		content.style.display = "none";
		content.dataset.fossantirHidden = "";
		const frame = document.createElement("iframe");
		frame.dataset.fossantirFrame = spec.id;
		frame.title = spec.label;
		frame.src = spec.src;
		frame.style.cssText =
			"flex:1 1 auto;width:100%;height:100%;min-height:0;border:0;display:block;background:transparent";
		content.after(frame);
	};

	const markSelected = (active) => {
		for (const item of document.querySelectorAll("[data-fossantir-section]")) {
			const selected = cls(item, "sidebar-link").replace(
				"sidebar-link",
				"sidebar-link-selected",
			);
			item.classList.toggle(
				selected,
				item.dataset.fossantirSection === active?.id,
			);
		}
		if (!active) return;
		const sidebar = find("settings-sidebar");
		for (const node of sidebar?.querySelectorAll(
			'[class*="sidebar-link-selected__"]:not([data-fossantir-section])',
		) ?? [])
			node.classList.remove(cls(node, "sidebar-link-selected"));
	};

	const reconcile = () => {
		const group = ensureGroup();
		const active = wanted();
		if (active && group) mount(active);
		else unmount();
		if (group) markSelected(active);
	};

	const wrap = (name) => {
		const original = history[name];
		history[name] = function (...args) {
			const result = original.apply(this, args);
			queueMicrotask(reconcile);
			return result;
		};
	};
	wrap("pushState");
	wrap("replaceState");
	window.addEventListener("popstate", () => queueMicrotask(reconcile));

	let queued = false;
	const schedule = () => {
		if (queued) return;
		queued = true;
		requestAnimationFrame(() => {
			queued = false;
			reconcile();
		});
	};
	const start = () => {
		reconcile();
		new MutationObserver(schedule).observe(document.body, {
			childList: true,
			subtree: true,
			attributes: true,
			attributeFilter: ["class"],
		});
	};
	if (document.readyState === "loading")
		document.addEventListener("DOMContentLoaded", start);
	else start();
})();
