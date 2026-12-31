import { degreesLat, degreesLong, ecfToLookAngles, eciToEcf, eciToGeodetic, gstime, json2satrec, propagate, type SatRec } from "satellite.js";

type Elements = (string | number)[];
type Load = { type: "load"; sats: { id: number; name: string; e: Elements }[] };
type Tick = { type: "tick"; time: number };
type Track = { type: "track"; id: number; time: number; key: string };
type Passes = { type: "passes"; lat: number; lon: number; km: number; start: number; end: number; minElevation: number; ids: number[]; req: number };

const EARTH_KM = 6371;
const DEG = Math.PI / 180;
let recs: (SatRec | undefined)[] = [];
let index = new Map<number, number>();

const toSatrec = (id: number, name: string, e: Elements) => {
	try {
		return json2satrec({
			OBJECT_NAME: name,
			NORAD_CAT_ID: id,
			EPOCH: String(e[0]),
			MEAN_MOTION: Number(e[1]),
			ECCENTRICITY: Number(e[2]),
			INCLINATION: Number(e[3]),
			RA_OF_ASC_NODE: Number(e[4]),
			ARG_OF_PERICENTER: Number(e[5]),
			MEAN_ANOMALY: Number(e[6]),
			BSTAR: Number(e[7]),
			MEAN_MOTION_DOT: Number(e[8]),
			MEAN_MOTION_DDOT: Number(e[9]),
		} as Parameters<typeof json2satrec>[0]);
	} catch {
		return undefined;
	}
};

const eciAt = (rec: SatRec, date: Date) => {
	const out = propagate(rec, date);
	const p = out?.position;
	const v = out?.velocity;
	if (!p || typeof p === "boolean" || !v || typeof v === "boolean") return undefined;
	if (Number.isNaN(p.x) || Number.isNaN(v.x)) return undefined;
	return { p, v };
};

const tick = ({ time }: Tick) => {
	const pos = new Float32Array(recs.length * 3);
	const vel = new Float32Array(recs.length * 3);
	const date = new Date(time);
	for (let i = 0; i < recs.length; i++) {
		const rec = recs[i];
		const state = rec && eciAt(rec, date);
		if (!state) continue;
		pos[i * 3] = state.p.x;
		pos[i * 3 + 1] = state.p.y;
		pos[i * 3 + 2] = state.p.z;
		vel[i * 3] = state.v.x;
		vel[i * 3 + 1] = state.v.y;
		vel[i * 3 + 2] = state.v.z;
	}
	postMessage({ type: "state", time, pos, vel }, { transfer: [pos.buffer, vel.buffer] });
};

const track = ({ id, time, key }: Track) => {
	const rec = recs[index.get(id) ?? -1];
	if (!rec) return;
	const periodMin = (2 * Math.PI) / rec.no;
	const steps = 240;
	const orbit = new Float32Array(steps * 3);
	const groundTrack = new Float32Array((steps + 1) * 3);
	let o = 0;
	let g = 0;
	for (let k = 0; k < steps; k++) {
		const date = new Date(time + (k / steps) * periodMin * 60_000);
		const state = eciAt(rec, date);
		if (!state) continue;
		orbit[o++] = state.p.x / EARTH_KM;
		orbit[o++] = state.p.y / EARTH_KM;
		orbit[o++] = state.p.z / EARTH_KM;
	}
	for (let k = 0; k <= steps; k++) {
		const date = new Date(time + ((k - steps / 2) / steps) * periodMin * 60_000);
		const state = eciAt(rec, date);
		if (!state) continue;
		const geo = eciToGeodetic(state.p, gstime(date));
		const r = 1.002;
		groundTrack[g++] = r * Math.cos(geo.latitude) * Math.cos(geo.longitude);
		groundTrack[g++] = r * Math.cos(geo.latitude) * Math.sin(geo.longitude);
		groundTrack[g++] = r * Math.sin(geo.latitude);
	}
	postMessage({ type: "track", id, key, time, orbit: orbit.slice(0, o), ground: groundTrack.slice(0, g), inclination: rec.inclo / DEG });
};

const distanceKm = (lat1: number, lon1: number, lat2: number, lon2: number) => {
	const a = Math.sin(((lat2 - lat1) * DEG) / 2) ** 2 + Math.cos(lat1 * DEG) * Math.cos(lat2 * DEG) * Math.sin(((lon2 - lon1) * DEG) / 2) ** 2;
	return EARTH_KM * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

const computePasses = ({ lat, lon, km, start, end, minElevation, ids }: Passes) => {
	const observer = { latitude: lat * DEG, longitude: lon * DEG, height: 0 };
	const span = end - start;
	const step = span > 12 * 3_600_000 ? 60_000 : 30_000;
	const found: { id: number; start: number; end: number; peak: number; elevation: number; distance: number }[] = [];
	for (const id of ids) {
		const rec = recs[index.get(id) ?? -1];
		if (!rec) continue;
		let open: (typeof found)[number] | undefined;
		for (let t = start; t <= end; t += step) {
			const date = new Date(t);
			const state = eciAt(rec, date);
			if (!state) break;
			const g = gstime(date);
			const geo = eciToGeodetic(state.p, g);
			const d = distanceKm(lat, lon, degreesLat(geo.latitude), degreesLong(geo.longitude));
			const elevation = ecfToLookAngles(observer, eciToEcf(state.p, g)).elevation / DEG;
			const inside = d <= km && elevation >= minElevation;
			if (inside) {
				if (!open) open = { id, start: t, end: t, peak: t, elevation, distance: d };
				open.end = t;
				if (elevation > open.elevation) {
					open.elevation = elevation;
					open.peak = t;
					open.distance = d;
				}
			} else if (open) {
				found.push(open);
				open = undefined;
			}
		}
		if (open) found.push(open);
	}
	found.sort((a, b) => a.start - b.start);
	return found;
};

const passes = (msg: Passes) => {
	try {
		const found = computePasses(msg);
		postMessage({ type: "passes", req: msg.req, passes: found.slice(0, 1000), total: found.length });
	} catch {
		postMessage({ type: "passes-error", req: msg.req });
	}
};

addEventListener("message", (event: MessageEvent<Load | Tick | Track | Passes>) => {
	const msg = event.data;
	if (msg.type === "load") {
		recs = msg.sats.map((s) => toSatrec(s.id, s.name, s.e));
		index = new Map(msg.sats.map((s, i) => [s.id, i]));
		postMessage({ type: "loaded", count: recs.length });
		return;
	}
	if (msg.type === "tick") return tick(msg);
	if (msg.type === "track") return track(msg);
	if (msg.type === "passes") return passes(msg);
});
