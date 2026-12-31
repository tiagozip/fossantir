(() => {
	const ONTOLOGY = "/api/v2/ontologies/fossantir";
	const STATE = "/fossantir/apps/api/investigations/state";
	const DATE = /^\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?$/;
	const $ = (id) => document.getElementById(id);
	const svg = $("graph");
	const NS = "http://www.w3.org/2000/svg";

	const types = new Map();
	const links = new Map();
	const nodes = new Map();
	const edges = new Map();
	const view = { selected: null, caseId: null, notes: {}, frame: 0, heat: 0 };

	const el = (tag, attrs = {}, ...children) => {
		const node = document.createElement(tag);
		for (const [key, value] of Object.entries(attrs)) {
			if (key === "on") for (const [event, fn] of Object.entries(value)) node.addEventListener(event, fn);
			else if (key === "style") Object.assign(node.style, value);
			else node.setAttribute(key, value);
		}
		for (const child of children.flat()) if (child != null) node.append(child);
		return node;
	};

	const svgEl = (tag, attrs = {}) => {
		const node = document.createElementNS(NS, tag);
		for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
		return node;
	};

	const say = (text) => {
		$("status").textContent = text;
	};

	const api = async (path, init) => {
		const response = await fetch(path, {
			credentials: "same-origin",
			...init,
			headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
		});
		if (!response.ok) throw new Error(`${response.status} ${path}`);
		return response.status === 204 ? null : response.json();
	};

	const keyOf = (type, pk) => `${type}:${pk}`;
	const colorOf = (type) => `var(--node-${[...types.keys()].indexOf(type) % 5})`;
	const titleOf = (object) => {
		const type = types.get(object.__apiName);
		return String(object.__title ?? object[type?.titleProperty] ?? object.__primaryKey);
	};
	const typeLabel = (type) => types.get(type)?.displayName ?? type;

	const loadTypes = async () => {
		const { data } = await api(`${ONTOLOGY}/objectTypes`);
		for (const type of data) types.set(type.apiName, type);
	};

	const linkTypesOf = async (type) => {
		if (!links.has(type)) {
			const response = await api(`${ONTOLOGY}/objectTypes/${encodeURIComponent(type)}/outgoingLinkTypes`).catch(() => ({ data: [] }));
			links.set(type, response.data ?? []);
		}
		return links.get(type);
	};

	const search = async (query) => {
		const results = $("results");
		results.replaceChildren(el("p", { class: "empty" }, "Searching"));
		const where = query ? { type: "containsAnyTerm", value: query } : undefined;
		const groups = await Promise.all(
			[...types.keys()].map(async (type) => {
				const response = await api(`${ONTOLOGY}/objects/${encodeURIComponent(type)}/search`, {
					method: "POST",
					body: JSON.stringify({ where, pageSize: 6 }),
				}).catch(() => ({ data: [] }));
				return { type, data: response.data ?? [] };
			}),
		);
		const found = groups.filter((group) => group.data.length);
		if (!found.length) {
			results.replaceChildren(el("p", { class: "empty" }, `Nothing matches "${query}". Try a shorter term.`));
			return;
		}
		results.replaceChildren(
			...found.map((group) =>
				el(
					"div",
					{ class: "group" },
					el("h2", {}, typeLabel(group.type)),
					group.data.map((object) =>
						el(
							"button",
							{
								type: "button",
								class: "result",
								title: titleOf(object),
								on: { click: () => openEntity(object.__apiName, object.__primaryKey) },
							},
							el("span", { class: "dot", style: { background: colorOf(group.type) } }),
							el("span", { class: "label" }, titleOf(object)),
						),
					),
				),
			),
		);
	};

	const fetchObject = (type, pk) => api(`${ONTOLOGY}/objects/${encodeURIComponent(type)}/${encodeURIComponent(pk)}`);

	const fetchLinked = async (type, pk) => {
		const linkTypes = await linkTypesOf(type);
		return Promise.all(
			linkTypes.map(async (link) => {
				const response = await api(
					`${ONTOLOGY}/objects/${encodeURIComponent(type)}/${encodeURIComponent(pk)}/links/${encodeURIComponent(link.apiName)}?pageSize=50`,
				).catch(() => ({ data: [] }));
				return { link, data: response.data ?? [] };
			}),
		);
	};

	const addNode = (type, pk, title, near) => {
		const key = keyOf(type, pk);
		if (nodes.has(key)) return nodes.get(key);
		const box = svg.getBoundingClientRect();
		const origin = near ?? { x: box.width / 2, y: box.height / 2 };
		const angle = Math.random() * Math.PI * 2;
		const node = {
			key,
			type,
			pk: String(pk),
			title,
			x: origin.x + Math.cos(angle) * 60,
			y: origin.y + Math.sin(angle) * 60,
			vx: 0,
			vy: 0,
			fixed: false,
		};
		nodes.set(key, node);
		return node;
	};

	const addEdge = (from, to, label) => {
		const key = [from, to].sort().join("|");
		if (!edges.has(key)) edges.set(key, { from, to, label });
	};

	const expand = async (key) => {
		const node = nodes.get(key);
		if (!node) return;
		say(`Following links from ${node.title}`);
		const linked = await fetchLinked(node.type, node.pk);
		let added = 0;
		for (const { link, data } of linked) {
			for (const object of data) {
				const before = nodes.size;
				const other = addNode(object.__apiName ?? link.objectTypeApiName, object.__primaryKey, titleOf(object), node);
				added += nodes.size - before;
				addEdge(key, other.key, link.displayName ?? link.apiName);
			}
		}
		say(added ? `Added ${added} linked ${added === 1 ? "entity" : "entities"}` : `${node.title} has no new links`);
		render();
	};

	const openEntity = async (type, pk) => {
		const dossier = $("dossier");
		const key = keyOf(type, pk);
		view.selected = key;
		$("expand-selected").disabled = !nodes.has(key);
		drawSelection();
		dossier.replaceChildren(el("p", { class: "empty" }, "Loading"));
		const [object, linked] = await Promise.all([fetchObject(type, pk), fetchLinked(type, pk)]);
		const title = titleOf({ ...object, __apiName: type });
		const props = Object.entries(object).filter(([name]) => !name.startsWith("__"));
		const events = [];
		for (const [name, value] of props) {
			if (DATE.test(String(value))) events.push({ date: String(value), text: `${types.get(type)?.properties?.[name]?.displayName ?? name}`, subject: title });
		}
		for (const { link, data } of linked) {
			for (const other of data) {
				for (const [name, value] of Object.entries(other)) {
					if (!name.startsWith("__") && DATE.test(String(value)))
						events.push({ date: String(value), text: `${titleOf(other)}`, subject: `${link.displayName ?? link.apiName}, ${name}` });
				}
			}
		}
		events.sort((a, b) => a.date.localeCompare(b.date));
		const notes = el("textarea", { id: "entity-notes", "aria-label": `Notes on ${title}`, placeholder: "What you know, what to check next" });
		notes.value = view.notes[key] ?? "";
		notes.addEventListener("input", () => {
			view.notes[key] = notes.value;
		});
		const inGraph = nodes.has(key);
		dossier.replaceChildren(
			el(
				"div",
				{ class: "dossier-head" },
				el("span", { class: "meta" }, typeLabel(type)),
				el("h3", {}, title),
			),
			el(
				"div",
				{ class: "dossier-actions" },
				el(
					"button",
					{
						type: "button",
						class: inGraph ? "ghost" : "solid",
						id: "add-to-graph",
						on: {
							click: async () => {
								const added = addNode(type, pk, title);
								render();
								await expand(added.key);
								openEntity(type, pk);
							},
						},
					},
					inGraph ? "Expand links" : "Add to graph",
				),
				inGraph
					? el(
							"button",
							{
								type: "button",
								class: "ghost",
								on: {
									click: () => {
										removeNode(key);
										openEntity(type, pk);
									},
								},
							},
							"Remove from graph",
						)
					: null,
			),
			el(
				"section",
				{},
				el("h2", {}, "Properties"),
				el("dl", { class: "props" }, props.flatMap(([name, value]) => [el("dt", {}, types.get(type)?.properties?.[name]?.displayName ?? name), el("dd", {}, String(value))])),
			),
			el(
				"section",
				{},
				el("h2", {}, "Linked objects"),
				linked.some((group) => group.data.length)
					? linked
							.filter((group) => group.data.length)
							.map((group) =>
								el(
									"div",
									{ class: "group" },
									el("span", { class: "meta" }, `${group.link.displayName ?? group.link.apiName}, ${group.data.length}`),
									group.data.map((other) =>
										el(
											"button",
											{
												type: "button",
												class: "linked-item",
												title: titleOf(other),
												on: { click: () => openEntity(other.__apiName ?? group.link.objectTypeApiName, other.__primaryKey) },
											},
											el("span", { class: "dot", style: { background: colorOf(other.__apiName ?? group.link.objectTypeApiName) } }),
											el("span", { class: "label" }, titleOf(other)),
										),
									),
								),
							)
					: el("p", { class: "empty" }, "No linked objects."),
			),
			el(
				"section",
				{},
				el("h2", {}, "Timeline"),
				events.length
					? el(
							"ol",
							{ class: "timeline" },
							events.map((event) => el("li", {}, el("time", { datetime: event.date }, event.date), event.text, el("span", { class: "meta" }, ` ${event.subject}`))),
						)
					: el("p", { class: "empty" }, "No dated properties on this entity or its links."),
			),
			el("section", {}, el("h2", {}, el("label", { for: "entity-notes" }, "Notes")), notes),
		);
	};

	const removeNode = (key) => {
		nodes.delete(key);
		for (const [edgeKey, edge] of edges) if (edge.from === key || edge.to === key) edges.delete(edgeKey);
		render();
	};

	const drawSelection = () => {
		for (const group of svg.querySelectorAll(".node")) group.classList.toggle("selected", group.dataset.key === view.selected);
	};

	const render = () => {
		$("graph-empty").hidden = nodes.size > 0;
		$("expand-selected").disabled = !nodes.has(view.selected);
		svg.replaceChildren();
		const edgeLayer = svgEl("g");
		const nodeLayer = svgEl("g");
		svg.append(edgeLayer, nodeLayer);
		for (const edge of edges.values()) {
			edge.line = svgEl("line", { class: "edge" });
			edge.text = svgEl("text", { class: "edge-label", "text-anchor": "middle" });
			edge.text.textContent = edge.label;
			edgeLayer.append(edge.line, edge.text);
		}
		for (const node of nodes.values()) {
			const group = svgEl("g", { class: "node", tabindex: "0", role: "button", "aria-label": `${typeLabel(node.type)} ${node.title}` });
			group.dataset.key = node.key;
			const circle = svgEl("circle", { r: "11", fill: colorOf(node.type) });
			const label = svgEl("text", { x: "15", y: "4" });
			label.textContent = node.title;
			group.append(circle, label);
			group.addEventListener("pointerdown", (event) => startDrag(event, node));
			group.addEventListener("dblclick", () => expand(node.key));
			group.addEventListener("keydown", (event) => {
				if (event.key === "Enter") openEntity(node.type, node.pk);
				if (event.key === "e") expand(node.key);
			});
			node.group = group;
			nodeLayer.append(group);
		}
		drawSelection();
		view.heat = 1;
		if (!view.frame) view.frame = requestAnimationFrame(tick);
	};

	const tick = () => {
		const box = svg.getBoundingClientRect();
		const list = [...nodes.values()];
		for (let i = 0; i < list.length; i++) {
			for (let j = i + 1; j < list.length; j++) {
				const a = list[i];
				const b = list[j];
				const dx = b.x - a.x || 0.1;
				const dy = b.y - a.y || 0.1;
				const distance = Math.max(Math.hypot(dx, dy), 1);
				const force = 5000 / (distance * distance);
				a.vx -= (dx / distance) * force;
				a.vy -= (dy / distance) * force;
				b.vx += (dx / distance) * force;
				b.vy += (dy / distance) * force;
			}
		}
		for (const edge of edges.values()) {
			const a = nodes.get(edge.from);
			const b = nodes.get(edge.to);
			const dx = b.x - a.x;
			const dy = b.y - a.y;
			const distance = Math.max(Math.hypot(dx, dy), 1);
			const pull = (distance - 140) * 0.02;
			a.vx += (dx / distance) * pull;
			a.vy += (dy / distance) * pull;
			b.vx -= (dx / distance) * pull;
			b.vy -= (dy / distance) * pull;
		}
		for (const node of list) {
			node.vx += (box.width / 2 - node.x) * 0.003;
			node.vy += (box.height / 2 - node.y) * 0.003;
			if (node.fixed) {
				node.vx = 0;
				node.vy = 0;
				continue;
			}
			node.vx *= 0.82;
			node.vy *= 0.82;
			node.x = Math.min(Math.max(node.x + node.vx * view.heat, 16), box.width - 16);
			node.y = Math.min(Math.max(node.y + node.vy * view.heat, 16), box.height - 16);
		}
		for (const edge of edges.values()) {
			const a = nodes.get(edge.from);
			const b = nodes.get(edge.to);
			edge.line.setAttribute("x1", a.x);
			edge.line.setAttribute("y1", a.y);
			edge.line.setAttribute("x2", b.x);
			edge.line.setAttribute("y2", b.y);
			edge.text.setAttribute("x", (a.x + b.x) / 2);
			edge.text.setAttribute("y", (a.y + b.y) / 2 - 3);
		}
		for (const node of list) node.group.setAttribute("transform", `translate(${node.x},${node.y})`);
		view.heat *= 0.985;
		view.frame = view.heat > 0.02 ? requestAnimationFrame(tick) : 0;
	};

	const startDrag = (event, node) => {
		const box = svg.getBoundingClientRect();
		const start = { x: event.clientX, y: event.clientY };
		let moved = false;
		node.fixed = true;
		svg.setPointerCapture(event.pointerId);
		const move = (moveEvent) => {
			moved ||= Math.hypot(moveEvent.clientX - start.x, moveEvent.clientY - start.y) > 3;
			node.x = moveEvent.clientX - box.left;
			node.y = moveEvent.clientY - box.top;
			view.heat = Math.max(view.heat, 0.3);
			if (!view.frame) view.frame = requestAnimationFrame(tick);
		};
		const up = () => {
			node.fixed = false;
			svg.removeEventListener("pointermove", move);
			svg.removeEventListener("pointerup", up);
			if (!moved) openEntity(node.type, node.pk);
		};
		svg.addEventListener("pointermove", move);
		svg.addEventListener("pointerup", up);
	};

	const snapshot = () => ({
		name: $("case-name").value.trim() || "Untitled investigation",
		entities: [...nodes.values()].map(({ type, pk, title, x, y }) => ({ type, pk, title, x: Math.round(x), y: Math.round(y) })),
		links: [...edges.values()].map(({ from, to, label }) => ({ from, to, label })),
		notes: Object.fromEntries(Object.entries(view.notes).filter(([, text]) => text.trim())),
		savedAt: new Date().toISOString(),
	});

	const save = async () => {
		view.caseId ??= `case-${Date.now().toString(36)}`;
		const value = snapshot();
		say("Saving");
		try {
			await api(`${STATE}/${view.caseId}`, { method: "PUT", body: JSON.stringify({ value }) });
			say(`Saved ${value.name} with ${value.entities.length} entities`);
			loadSaved();
		} catch (error) {
			say(`Could not save: ${error.message}`);
		}
	};

	const restore = async (id) => {
		const { value } = await api(`${STATE}/${id}`);
		view.caseId = id;
		nodes.clear();
		edges.clear();
		view.notes = value.notes ?? {};
		$("case-name").value = value.name;
		for (const entity of value.entities ?? []) {
			const node = addNode(entity.type, entity.pk, entity.title);
			node.x = entity.x ?? node.x;
			node.y = entity.y ?? node.y;
		}
		for (const link of value.links ?? []) if (nodes.has(link.from) && nodes.has(link.to)) addEdge(link.from, link.to, link.label);
		render();
		say(`Opened ${value.name}`);
		const first = value.entities?.[0];
		if (first) openEntity(first.type, first.pk);
	};

	const loadSaved = async () => {
		const list = $("saved-list");
		const { data } = await api(STATE).catch(() => ({ data: [] }));
		if (!data.length) {
			list.replaceChildren(el("li", { class: "empty" }, "Saved investigations show up here."));
			return;
		}
		list.replaceChildren(
			...data.map((row) =>
				el(
					"li",
					{},
					el(
						"button",
						{ type: "button", on: { click: () => restore(row.key) } },
						el("span", { class: "label" }, row.value?.name ?? row.key),
						el("span", { class: "meta" }, `${row.value?.entities?.length ?? 0} entities`),
					),
				),
			),
		);
	};

	$("search-form").addEventListener("submit", (event) => {
		event.preventDefault();
		search($("search-input").value.trim());
	});
	$("save-case").addEventListener("click", save);
	$("new-case").addEventListener("click", () => {
		view.caseId = null;
		view.notes = {};
		nodes.clear();
		edges.clear();
		$("case-name").value = "Untitled investigation";
		render();
		say("Started a new investigation");
	});
	$("clear-graph").addEventListener("click", () => {
		nodes.clear();
		edges.clear();
		render();
	});
	$("expand-selected").addEventListener("click", () => expand(view.selected));

	loadTypes()
		.then(() => Promise.all([search(""), loadSaved()]))
		.then(() => say(`${types.size} object types`))
		.catch((error) => say(`Could not load the ontology: ${error.message}`));
	render();
})();
