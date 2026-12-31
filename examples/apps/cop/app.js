import { followPicture } from "./live.js";

const api = "/api/v2/ontologies/fossantir";
const svgNs = "http://www.w3.org/2000/svg";
const map = document.querySelector("#map");
const alertsList = document.querySelector("#alerts");
const tasksList = document.querySelector("#tasks");
const selection = document.querySelector("#selection");
const summary = document.querySelector("#summary");

const state = { assets: [], areas: [], airports: [], selected: undefined, busy: false };

const call = async (path, body) => {
	const res = await fetch(`${api}${path}`, {
		method: body ? "POST" : "GET",
		headers: body ? { "content-type": "application/json" } : {},
		body: body ? JSON.stringify(body) : undefined,
	});
	const data = await res.json();
	if (!res.ok) throw new Error(data.errorName ?? `request failed with ${res.status}`);
	return data;
};

const listAll = async (type) => {
	const out = [];
	let pageToken;
	do {
		const page = await call(`/objects/${type}/search`, { pageSize: 500, ...(pageToken && { pageToken }) });
		out.push(...page.data);
		pageToken = page.nextPageToken;
	} while (pageToken);
	return out;
};

const apply = (action, parameters) => call(`/actions/${action}/apply`, { parameters });

const distanceKm = (a, b) => {
	const rad = Math.PI / 180;
	const dLat = (b.lat - a.lat) * rad;
	const dLon = (b.lon - a.lon) * rad;
	const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
	return 2 * 6371 * Math.asin(Math.sqrt(h));
};

const alertKey = (item) => `${item.type}:${item.id}`;

const alerts = () => [
	...state.areas
		.filter((area) => area.status === "Alert")
		.map((area) => ({ type: "areas_of_interest", id: area.area_id, label: area.name, kind: "Area", ...pick(area) })),
	...state.assets
		.filter((asset) => asset.status === "Alert")
		.map((asset) => ({ type: "tracked_assets", id: asset.asset_id, label: asset.name, kind: asset.kind, ...pick(asset) })),
];

const pick = ({ lat, lon, airport }) => ({ lat, lon, airport });

const tasks = () =>
	state.assets
		.filter((asset) => asset.status === "Tasked")
		.map((asset) => ({
			asset,
			target: [...state.areas, ...state.assets].find(
				(item) => item !== asset && item.status === "Monitoring" && item.lat === asset.lat && item.lon === asset.lon,
			),
		}));

const el = (tag, attrs = {}, ...children) => {
	const node = document.createElement(tag);
	for (const [key, value] of Object.entries(attrs)) {
		if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
		else node.setAttribute(key, value);
	}
	node.append(...children);
	return node;
};

const svg = (tag, attrs = {}) => {
	const node = document.createElementNS(svgNs, tag);
	for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
	return node;
};

const drawMap = () => {
	const points = [...state.assets, ...state.areas].filter(
		(p) => Number.isFinite(p.lat) && Number.isFinite(p.lon),
	);
	if (!points.length) return map.replaceChildren();
	const lons = points.map((p) => p.lon);
	const lats = points.map((p) => p.lat);
	const pad = 2;
	const minLon = Math.min(...lons) - pad;
	const maxLon = Math.max(...lons) + pad;
	const minLat = Math.min(...lats) - pad;
	const maxLat = Math.max(...lats) + pad;
	const width = 1000;
	const scale = width / (maxLon - minLon);
	const height = Math.max(300, (maxLat - minLat) * scale * 1.3);
	const x = (lon) => (lon - minLon) * scale;
	const y = (lat) => ((maxLat - lat) / (maxLat - minLat)) * height;
	map.setAttribute("viewBox", `0 0 ${width} ${height}`);
	const selectedKey = state.selected && alertKey(state.selected);
	const layer = [svg("rect", { width, height, class: "sea" })];
	for (let lon = Math.ceil(minLon / 10) * 10; lon < maxLon; lon += 10)
		layer.push(svg("line", { x1: x(lon), x2: x(lon), y1: 0, y2: height, class: "grid" }));
	for (let lat = Math.ceil(minLat / 10) * 10; lat < maxLat; lat += 10)
		layer.push(svg("line", { x1: 0, x2: width, y1: y(lat), y2: y(lat), class: "grid" }));
	for (const area of state.areas) {
		const r = (area.radius_km / 111) * scale;
		const circle = svg("circle", {
			cx: x(area.lon),
			cy: y(area.lat),
			r,
			class: `area ${area.status.toLowerCase()}${selectedKey === `areas_of_interest:${area.area_id}` ? " selected" : ""}`,
		});
		circle.append(Object.assign(svg("title"), { textContent: `${area.name} (${area.status})` }));
		layer.push(circle);
	}
	const inView = (p) => p.lon >= minLon && p.lon <= maxLon && p.lat >= minLat && p.lat <= maxLat;
	for (const airport of state.airports.filter(inView)) {
		const label = svg("text", { x: x(airport.lon) + 6, y: y(airport.lat) - 6, class: "airport" });
		label.textContent = airport.code;
		layer.push(svg("rect", { x: x(airport.lon) - 3, y: y(airport.lat) - 3, width: 6, height: 6, class: "airport-mark" }), label);
	}
	for (const asset of state.assets) {
		const dot = svg("circle", {
			cx: x(asset.lon),
			cy: y(asset.lat),
			r: asset.status === "Operational" ? 3 : 5,
			class: `asset ${asset.status.toLowerCase()}${selectedKey === `tracked_assets:${asset.asset_id}` ? " selected" : ""}`,
			"data-asset": asset.asset_id,
		});
		dot.append(Object.assign(svg("title"), { textContent: `${asset.name} (${asset.status})` }));
		layer.push(dot);
	}
	map.replaceChildren(...layer);
};

const drawAlerts = () => {
	const items = alerts();
	alertsList.replaceChildren(
		...items.map((item) =>
			el(
				"li",
				{ "data-alert": alertKey(item), class: state.selected && alertKey(state.selected) === alertKey(item) ? "active" : "" },
				el(
					"button",
					{ type: "button", class: "alert-open", onclick: () => select(item) },
					el("strong", {}, item.label),
					el("span", { class: "muted" }, `${item.kind} near ${item.airport}`),
				),
				el("button", { type: "button", onclick: () => acknowledge(item) }, "Acknowledge"),
			),
		),
	);
	if (!items.length) alertsList.replaceChildren(el("li", { class: "muted" }, "No open alerts."));
};

const drawSelection = () => {
	const item = state.selected;
	if (!item) return selection.replaceChildren(el("p", { class: "muted" }, "Select an alert to see nearby assets."));
	const nearby = state.assets
		.filter((asset) => asset.status === "Operational")
		.map((asset) => ({ asset, km: distanceKm(asset, item) }))
		.sort((a, b) => a.km - b.km)
		.slice(0, 5);
	selection.replaceChildren(
		el("p", {}, el("strong", {}, item.label), ` at ${item.lat.toFixed(2)}, ${item.lon.toFixed(2)}`),
		el(
			"ol",
			{ class: "nearby" },
			...nearby.map(({ asset, km }) =>
				el(
					"li",
					{},
					el("span", {}, `${asset.name} `, el("span", { class: "muted" }, `${Math.round(km)} km`)),
					el("button", { type: "button", class: "primary", onclick: () => dispatch(asset, item) }, "Dispatch"),
				),
			),
		),
	);
};

const drawTasks = () => {
	const open = tasks();
	tasksList.replaceChildren(
		...open.map(({ asset, target }) =>
			el(
				"li",
				{ "data-task": asset.asset_id },
				el("span", {}, `${asset.name} `, el("span", { class: "muted" }, `to ${target?.name ?? asset.airport}`)),
				el("button", { type: "button", onclick: () => complete(asset, target) }, "Complete"),
			),
		),
	);
	if (!open.length) tasksList.replaceChildren(el("li", { class: "muted" }, "No open tasks."));
};

const draw = () => {
	drawMap();
	drawAlerts();
	drawSelection();
	drawTasks();
	const open = alerts().length;
	const tasked = tasks().length;
	summary.textContent = `${state.assets.length} assets, ${open} open ${open === 1 ? "alert" : "alerts"}, ${tasked} open ${tasked === 1 ? "task" : "tasks"}`;
};

const load = async () => {
	const [assets, areas, airports] = await Promise.all([
		listAll("tracked_assets"),
		listAll("areas_of_interest"),
		listAll("airports"),
	]);
	Object.assign(state, { assets, areas, airports });
	if (state.selected && !alerts().some((item) => alertKey(item) === alertKey(state.selected))) state.selected = undefined;
	draw();
};

const select = (item) => {
	state.selected = item;
	draw();
};

const run = async (message, work) => {
	if (state.busy) return;
	state.busy = true;
	document.body.setAttribute("aria-busy", "true");
	try {
		await work();
		await load();
		summary.textContent = message;
	} catch (error) {
		summary.textContent = `Could not finish: ${error.message}`;
	} finally {
		state.busy = false;
		document.body.removeAttribute("aria-busy");
	}
};

const setStatus = (type, id, status) => apply(`modify-${type}`, { objectRid: id, status });

const acknowledge = (item) =>
	run(`${item.label} acknowledged`, () => setStatus(item.type, item.id, "Monitoring"));

const dispatch = (asset, item) =>
	run(`${asset.name} dispatched to ${item.label}`, async () => {
		await apply("modify-tracked_assets", {
			objectRid: asset.asset_id,
			status: "Tasked",
			lat: item.lat,
			lon: item.lon,
			airport: item.airport,
		});
		await setStatus(item.type, item.id, "Monitoring");
		state.selected = undefined;
	});

const complete = (asset, target) =>
	run(`${asset.name} finished its task`, async () => {
		await setStatus("tracked_assets", asset.asset_id, "Operational");
		if (target) await setStatus(target.area_id ? "areas_of_interest" : "tracked_assets", target.area_id ?? target.asset_id, "Operational");
	});

followPicture(load, () => state.busy, (error) => {
	summary.textContent = `Could not load the picture: ${error.message}`;
});
