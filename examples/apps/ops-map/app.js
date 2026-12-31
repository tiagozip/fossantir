const api = "/api/v2/ontologies/fossantir";
const windowMinutes = 360;
const storageKey = "ops-map-views";
const status = document.querySelector("#status");
const filters = document.querySelector("#filters");
const slider = document.querySelector("#slider");
const clock = document.querySelector("#clock");
const drawButton = document.querySelector("#draw");
const assetList = document.querySelector("#assets");
const viewList = document.querySelector("#views");
const saveForm = document.querySelector("#save");

const state = { assets: [], areas: [], polygons: [], draft: null, end: Date.now() };

const search = async (type) => {
	const res = await fetch(`${api}/objects/${type}/search`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ pageSize: 1000 }),
	});
	const data = await res.json();
	if (!res.ok) throw new Error(data.errorName ?? `request failed with ${res.status}`);
	return data.data;
};

const inside = ([x, y], ring) => {
	let hit = false;
	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
		const [xi, yi] = ring[i];
		const [xj, yj] = ring[j];
		if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
	}
	return hit;
};

const positionAt = (asset, minute) => {
	const t = minute / windowMinutes;
	return [asset.from[0] + (asset.to[0] - asset.from[0]) * t, asset.from[1] + (asset.to[1] - asset.from[1]) * t];
};

const readViews = () => {
	try {
		return JSON.parse(localStorage.getItem(storageKey) ?? "[]");
	} catch {
		return [];
	}
};

const writeViews = (views) => {
	try {
		localStorage.setItem(storageKey, JSON.stringify(views));
	} catch {
		status.textContent = "This browser blocks storage, so views are not saved";
	}
};

const map = new maplibregl.Map({
	container: "map",
	style: "https://demotiles.maplibre.org/style.json",
	center: [4, 47],
	zoom: 3.6,
});

const collection = (features) => ({ type: "FeatureCollection", features });

const visible = () => {
	const form = new FormData(filters);
	const kind = form.get("kind");
	const assetStatus = form.get("status");
	const minute = Number(slider.value);
	return state.assets
		.map((asset) => ({ asset, at: positionAt(asset, minute) }))
		.filter(({ asset }) => !kind || asset.kind === kind)
		.filter(({ asset }) => !assetStatus || asset.status === assetStatus)
		.filter(({ at }) => !state.polygons.length || state.polygons.some((ring) => inside(at, ring)));
};

const render = () => {
	const minute = Number(slider.value);
	clock.textContent = new Date(state.end - (windowMinutes - minute) * 60000).toLocaleTimeString([], {
		hour: "2-digit",
		minute: "2-digit",
	});
	const shown = visible();
	map.getSource("tracks")?.setData(
		collection(
			shown.map(({ asset, at }) => ({
				type: "Feature",
				properties: { kind: asset.kind },
				geometry: { type: "LineString", coordinates: [asset.from, at] },
			})),
		),
	);
	map.getSource("assets")?.setData(
		collection(
			shown.map(({ asset, at }) => ({
				type: "Feature",
				properties: { name: asset.name, kind: asset.kind, status: asset.status },
				geometry: { type: "Point", coordinates: at },
			})),
		),
	);
	const rings = state.draft ? [...state.polygons, state.draft] : state.polygons;
	map.getSource("drawn")?.setData(
		collection(
			rings
				.filter((ring) => ring.length > 2)
				.map((ring) => ({ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [[...ring, ring[0]]] } })),
		),
	);
	status.textContent = state.draft
		? `Drawing area, ${state.draft.length} points. Click Finish area when done`
		: `${shown.length} of ${state.assets.length} assets`;
	assetList.replaceChildren(
		...shown.slice(0, 50).map(({ asset }) => {
			const li = document.createElement("li");
			const small = document.createElement("small");
			small.textContent = asset.status;
			li.append(asset.name, small);
			li.dataset.asset = asset.id;
			return li;
		}),
	);
};

const renderViews = () => {
	viewList.replaceChildren(
		...readViews().map((view, index) => {
			const li = document.createElement("li");
			const name = document.createElement("span");
			name.textContent = view.name;
			const open = document.createElement("button");
			open.type = "button";
			open.textContent = "Open";
			open.addEventListener("click", () => applyView(view));
			const remove = document.createElement("button");
			remove.type = "button";
			remove.textContent = "Delete";
			remove.addEventListener("click", () => {
				writeViews(readViews().filter((_, i) => i !== index));
				renderViews();
			});
			li.append(name, open, remove);
			return li;
		}),
	);
};

const applyView = (view) => {
	filters.elements.kind.value = view.kind;
	filters.elements.status.value = view.status;
	slider.value = String(view.minute);
	state.polygons = view.polygons;
	state.draft = null;
	drawButton.textContent = "Draw area";
	drawButton.setAttribute("aria-pressed", "false");
	map.jumpTo({ center: view.center, zoom: view.zoom });
	render();
};

const areaFeatures = () =>
	collection(
		state.areas.map((area) => ({ type: "Feature", properties: { name: area.name }, geometry: { type: "Point", coordinates: [area.lon, area.lat] } })),
	);

const loadData = async () => {
	const [assets, areas] = await Promise.all([search("tracked_assets"), search("areas_of_interest")]);
	const airports = new Map(areas.map((area) => [area.airport, [area.lon, area.lat]]));
	state.areas = areas;
	state.assets = assets.map((asset) => ({
		id: asset.asset_id,
		name: asset.name,
		kind: asset.kind,
		status: asset.status,
		from: airports.get(asset.airport) ?? [asset.lon, asset.lat],
		to: [asset.lon, asset.lat],
	}));
	map.getSource("areas")?.setData(areaFeatures());
	document.body.dataset.ready = "true";
	render();
};

map.on("load", () => {
	map.addSource("areas", { type: "geojson", data: collection([]) });
	map.addSource("drawn", { type: "geojson", data: collection([]) });
	map.addSource("tracks", { type: "geojson", data: collection([]) });
	map.addSource("assets", { type: "geojson", data: collection([]) });
	map.addSource("isochrones", { type: "geojson", data: collection([]) });
	map.addSource("route", { type: "geojson", data: collection([]) });
	map.addLayer({ id: "isochrones", type: "fill", source: "isochrones", paint: { "fill-color": "#30a46c", "fill-opacity": 0.14 } });
	map.addLayer({ id: "route", type: "line", source: "route", paint: { "line-color": "#e5484d", "line-width": 3 } });
	map.addLayer({ id: "areas", type: "circle", source: "areas", paint: { "circle-radius": 10, "circle-color": "#f2b134", "circle-opacity": 0.35 } });
	map.addLayer({ id: "drawn-fill", type: "fill", source: "drawn", paint: { "fill-color": "#2f6fdb", "fill-opacity": 0.15 } });
	map.addLayer({ id: "drawn-line", type: "line", source: "drawn", paint: { "line-color": "#2f6fdb", "line-width": 2 } });
	map.addLayer({
		id: "tracks",
		type: "line",
		source: "tracks",
		paint: { "line-color": ["match", ["get", "kind"], "Vessel", "#1f9e89", "#7a5af8"], "line-width": 1.5, "line-opacity": 0.6 },
	});
	map.addLayer({
		id: "assets",
		type: "circle",
		source: "assets",
		paint: {
			"circle-radius": 4,
			"circle-color": ["match", ["get", "status"], "Alert", "#e5484d", "Monitoring", "#f2b134", "#30a46c"],
			"circle-stroke-width": 1,
			"circle-stroke-color": "#fff",
		},
	});
	map.on("click", "assets", (event) => {
		const { name, kind, status: assetStatus } = event.features[0].properties;
		new maplibregl.Popup().setLngLat(event.lngLat).setText(`${name}, ${kind}, ${assetStatus}`).addTo(map);
	});
	map.getSource("areas").setData(areaFeatures());
	render();
});

map.on("click", (event) => {
	if (!state.draft) return;
	state.draft.push([event.lngLat.lng, event.lngLat.lat]);
	render();
});

drawButton.addEventListener("click", () => {
	if (!state.draft) {
		state.draft = [];
		drawButton.textContent = "Finish area";
		drawButton.setAttribute("aria-pressed", "true");
		render();
		return;
	}
	if (state.draft.length > 2) state.polygons = [...state.polygons, state.draft];
	state.draft = null;
	drawButton.textContent = "Draw area";
	drawButton.setAttribute("aria-pressed", "false");
	render();
});

document.querySelector("#clear").addEventListener("click", () => {
	state.polygons = [];
	state.draft = null;
	drawButton.textContent = "Draw area";
	drawButton.setAttribute("aria-pressed", "false");
	render();
});

filters.addEventListener("change", render);
slider.addEventListener("input", render);

saveForm.addEventListener("submit", (event) => {
	event.preventDefault();
	const name = String(new FormData(saveForm).get("name")).trim();
	const form = new FormData(filters);
	const { lng, lat } = map.getCenter();
	const view = {
		name,
		kind: form.get("kind"),
		status: form.get("status"),
		minute: Number(slider.value),
		polygons: state.polygons,
		center: [lng, lat],
		zoom: map.getZoom(),
	};
	writeViews([...readViews().filter((v) => v.name !== name), view]);
	saveForm.reset();
	renderViews();
});

document.querySelector("#routing").addEventListener("submit", async (event) => {
	event.preventDefault();
	if (!map.getSource("route")) return;
	const form = new FormData(event.currentTarget);
	const origin = String(form.get("origin")).trim().toUpperCase();
	const destination = String(form.get("destination")).trim().toUpperCase();
	const post = async (path, body) => {
		const res = await fetch(`/fossantir/api/routing/${path}`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(body),
		});
		const data = await res.json();
		if (!res.ok) throw new Error(data.errorName ?? `request failed with ${res.status}`);
		return data;
	};
	try {
		const [route, isochrones] = await Promise.all([
			post("route", { origin, destination, profile: "aircraft" }),
			post("isochrones", { origin, profile: "aircraft", contoursMinutes: [180, 360] }),
		]);
		map.getSource("isochrones").setData(isochrones);
		map.getSource("route").setData(route.geometry ? collection([{ type: "Feature", properties: {}, geometry: route.geometry }]) : collection([]));
		if (route.geometry?.type === "LineString") {
			const bounds = new maplibregl.LngLatBounds();
			for (const point of route.geometry.coordinates) bounds.extend(point);
			map.fitBounds(bounds, { padding: 40, maxZoom: 8 });
		}
		status.textContent = route.reachable ? `${route.nodes.join(" → ")} (${Math.round(route.distanceKm)} km)` : `No route from ${origin} to ${destination}`;
	} catch (error) {
		status.textContent = `Could not compute route: ${error.message}`;
	}
});

renderViews();
loadData().catch((error) => {
	status.textContent = `Could not load assets: ${error.message}`;
});
