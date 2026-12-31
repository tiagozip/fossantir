import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanSource } from "../lib/gotham-live";
import { normalizeCsv, normalizeGeoJson, normalizeOpenSky, normalizeOrbits, normalizeReadsb } from "../lib/gotham-live-normalize";
import { catalogEntry, classifyOrbit, groupFor, type Omm, parseTle } from "../lib/gotham-orbits";
import { login, startServer } from "./auth-server";

const dir = join(import.meta.dir, "fixtures", "gotham-live");
const text = (name: string) => readFileSync(join(dir, name), "utf8");
const fixture = (name: string) => JSON.parse(text(name));
const groups = fixture("celestrak-groups.json") as Record<string, Omm[]>;
const byName = (name: string) => groups.active.find((o) => o.OBJECT_NAME === name) as Omm;

describe("orbit classification", () => {
	test("derives LEO, SSO, MEO, GEO and HEO from the elements", () => {
		expect(classifyOrbit(byName("ISS (ZARYA)"))).toBe("LEO");
		expect(classifyOrbit(byName("STARLINK-1007"))).toBe("LEO");
		expect(classifyOrbit(byName("SENTINEL-2A"))).toBe("SSO");
		expect(classifyOrbit(byName("GPS BIIF-1  (PRN 25)"))).toBe("MEO");
		expect(classifyOrbit(byName("GOES 16"))).toBe("GEO");
		expect(classifyOrbit(byName("MOLNIYA 1-93"))).toBe("HEO");
	});

	test("groups by CelesTrak group with stations limited to crewed stations", () => {
		expect(groupFor("ISS (ZARYA)", ["stations", "active"])).toBe("Space stations");
		expect(groupFor("SOME CUBESAT", ["stations"])).toBe("Other");
		expect(groupFor("STARLINK-1007", ["active"])).toBe("Starlink");
		expect(groupFor("FLOCK 4Y-1", ["active"])).toBe("Earth imaging");
		expect(groupFor("GOES 16", ["weather"])).toBe("Weather");
		expect(groupFor("GPS BIIF-1  (PRN 25)", ["gnss"])).toBe("Navigation");
	});

	test("adds imaging metadata", () => {
		const s2 = catalogEntry(byName("SENTINEL-2A"), ["resource", "active"], "ESA", "2015-06-23");
		expect(s2).toMatchObject({ type: "Earth imaging", sensor: "MSI", resolution: 10, operator: "ESA", launched: 2015, orbit: "SSO", country: "ESA" });
		expect(s2?.perigee).toBeGreaterThan(700);
		expect(s2?.perigee).toBeLessThan(820);
	});

	test("parses three-line TLEs", () => {
		const list = parseTle(text("stations.tle"));
		expect(list.map((o) => o.OBJECT_NAME)).toEqual(["ISS (ZARYA)", "CSS (TIANHE)"]);
		expect(list[0]).toMatchObject({ NORAD_CAT_ID: 25544, INCLINATION: 51.6313, ECCENTRICITY: 0.0007434, MEAN_MOTION: 15.49647047 });
		expect(list[0].BSTAR).toBeCloseTo(9.3977e-5, 9);
		expect(list[0].EPOCH.startsWith("2026-11-28T21:05")).toBe(true);
	});
});

describe("source normalizers", () => {
	test("readsb aircraft.json", () => {
		const list = normalizeReadsb(fixture("readsb-aircraft.json"), "receiver");
		expect(list).toEqual([
			{ hex: "40788c", callsign: "AUR78B", lat: 51.31, lon: -1.22, alt: 3962, track: 20.44, speed: 280.7, source: "receiver" },
			{ hex: "4ca1d3", callsign: undefined, lat: 53.4, lon: -6.27, alt: 0, track: undefined, speed: undefined, source: "receiver" },
		]);
	});

	test("adsb.lol v2", () => {
		expect(normalizeReadsb(fixture("adsblol-v2.json"), "adsb.lol")).toEqual([{ hex: "a1b2c3", callsign: "DAL12", lat: 40.6, lon: -73.8, alt: 10668, track: 270, speed: 450, source: "adsb.lol" }]);
	});

	test("OpenSky states", () => {
		expect(normalizeOpenSky(fixture("opensky-states.json"))).toEqual([
			{ hex: "3c6444", callsign: "DLH9LF", lat: 50.03, lon: 8.55, alt: 11278, track: 90.5, speed: 449.6, source: "opensky" },
			{ hex: "4b1806", callsign: "SWR1", lat: 47.45, lon: 8.56, alt: 0, track: 180, speed: 0, source: "opensky" },
		]);
	});

	test("GeoJSON keeps valid geometry and scalar properties", () => {
		const list = normalizeGeoJson(fixture("features.geojson"), "places");
		expect(list.map((f) => f.geometry.type)).toEqual(["Point", "LineString", "Polygon"]);
		expect(list[0]).toMatchObject({ id: "a", name: "Paris", geometry: { type: "Point", coordinates: [2.35, 48.85] }, props: { name: "Paris", pop: 2100000 } });
		expect(list[0].props?.nested).toBeUndefined();
		expect(list[1].name).toBe("Line");
		expect(normalizeGeoJson({ type: "Point", coordinates: [1, 2] }, "bare")).toHaveLength(1);
	});

	test("CSV with lat and lon columns", () => {
		const list = normalizeCsv(text("points.csv"), "cities");
		expect(list.map((f) => [f.id, f.name, f.geometry.coordinates])).toEqual([
			["1", "Lisbon", [-9.14, 38.72]],
			["3", "Oslo", [10.75, 59.91]],
		]);
		expect(list[0].props?.note).toBe("capital, Portugal");
		expect(normalizeCsv("a,b\n1,2\n", "none")).toEqual([]);
	});

	test("orbits from OMM JSON or TLE text", () => {
		expect(normalizeOrbits(JSON.stringify(groups.stations)).map((o) => o.NORAD_CAT_ID)).toEqual([25544, 48274]);
		expect(normalizeOrbits(JSON.stringify([{ OBJECT_NAME: "broken" }]))).toEqual([]);
		expect(normalizeOrbits(text("stations.tle"))).toHaveLength(2);
	});

	test("only admins can allow private addresses", () => {
		const input = { kind: "adsb", url: "http://192.168.1.20/data/aircraft.json", allowPrivate: true, refreshSeconds: 2, color: "red", icon: "Bad Icon" };
		expect(cleanSource(input, undefined, false)).toMatchObject({ allowPrivate: false, refreshSeconds: 10, color: "#4C90F0", icon: "layer" });
		expect(cleanSource(input, undefined, true).allowPrivate).toBe(true);
		const prior = cleanSource(input, undefined, true);
		expect(cleanSource({ title: "renamed" }, prior, false).allowPrivate).toBe(true);
		expect(cleanSource({ url: "http://10.0.0.1/x" }, prior, false).allowPrivate).toBe(false);
		expect(cleanSource({ url: "file:///etc/passwd" }, undefined, true).url).toBe("");
	});
});

describe("live endpoints", () => {
	const scratch = mkdtempSync(join(tmpdir(), "fossantir-gotham-live-"));
	const hits: string[] = [];
	let upstream: ReturnType<typeof Bun.serve>;
	let server: Awaited<ReturnType<typeof startServer>>;
	let admin: (path: string, init?: RequestInit) => Promise<Response>;
	let user: (path: string, init?: RequestInit) => Promise<Response>;

	beforeAll(async () => {
		upstream = Bun.serve({
			port: 0,
			fetch: (req) => {
				const url = new URL(req.url);
				hits.push(url.pathname);
				if (url.pathname === "/NORAD/elements/gp.php") return Response.json(groups[url.searchParams.get("GROUP") ?? ""] ?? []);
				if (url.pathname === "/satcat/records.php") return Response.json(fixture("satcat.json"));
				if (url.pathname.startsWith("/v2/lat/")) return Response.json(fixture("adsblol-v2.json"));
				if (url.pathname === "/api/states/all") return Response.json(fixture("opensky-states.json"));
				if (url.pathname === "/receiver/aircraft.json") return Response.json(fixture("readsb-aircraft.json"));
				if (url.pathname === "/stations.tle") return new Response(text("stations.tle"));
				return new Response("nope", { status: 404 });
			},
		});
		const base = `http://127.0.0.1:${upstream.port}`;
		server = await startServer("fossantir_test_gotham_live", {
			FOSSANTIR_ADMIN_USERNAME: "admin",
			FOSSANTIR_ADMIN_PASSWORD: "gotham-live-pass",
			FOSSANTIR_GOTHAM_STATE: scratch,
			FOSSANTIR_CELESTRAK_URL: base,
			FOSSANTIR_ADSBLOL_URL: base,
			FOSSANTIR_OPENSKY_URL: base,
		});
		const as = (cookie: string) => (path: string, init: RequestInit = {}) => fetch(`${server.origin}${path}`, { ...init, headers: { cookie, origin: server.origin, "content-type": "application/json", ...(init.headers ?? {}) } });
		admin = as((await login(server.origin, "admin", "gotham-live-pass")).cookie);
		await admin("/fossantir/api/admin/users", { method: "POST", body: JSON.stringify({ username: "ana", displayName: "ana", email: "ana@example.com", password: "ana password 1" }) });
		user = as((await login(server.origin, "ana", "ana password 1")).cookie);
	}, 200_000);

	afterAll(async () => {
		await server?.stop();
		upstream?.stop(true);
		rmSync(scratch, { recursive: true, force: true });
	});

	test("the catalog is classified and cached", async () => {
		const body = await user("/gotham/api/satellites").then((r) => r.json());
		const names = body.satellites.map((s: { name: string }) => s.name);
		expect(body.count).toBe(11);
		const iss = body.satellites.find((s: { id: number }) => s.id === 25544);
		expect(iss).toMatchObject({ type: "Space stations", country: "ISS", launched: 1998, orbit: "LEO" });
		expect(iss.e).toHaveLength(10);
		const before = hits.filter((h) => h === "/NORAD/elements/gp.php").length;
		await user("/gotham/api/satellites");
		expect(hits.filter((h) => h === "/NORAD/elements/gp.php").length).toBe(before);
	});

	test("built-in sources normalize and cache", async () => {
		const list = await user("/gotham/api/live/sources").then((r) => r.json());
		expect(list.data.map((s: { id: string }) => s.id)).toEqual(expect.arrayContaining(["adsb-lol", "opensky", "iss", "celestrak-starlink"]));
		const planes = await user("/gotham/api/live/sources/adsb-lol/data?lat=40.6&lon=-73.8&km=300").then((r) => r.json());
		expect(planes.features[0]).toMatchObject({ id: "a1b2c3", name: "DAL12", alt: 10668, geometry: { type: "Point", coordinates: [-73.8, 40.6] } });
		const count = hits.filter((h) => h.startsWith("/v2/lat/")).length;
		await user("/gotham/api/live/sources/adsb-lol/data?lat=40.7&lon=-73.9&km=300");
		expect(hits.filter((h) => h.startsWith("/v2/lat/")).length).toBe(count);
		const iss = await user("/gotham/api/live/sources/iss/data").then((r) => r.json());
		expect(iss.orbits.map((o: Omm) => o.NORAD_CAT_ID)).toEqual([25544]);
		const sky = await user("/gotham/api/live/sources/opensky/data?lat=50&lon=8&km=300").then((r) => r.json());
		expect(sky.features).toHaveLength(2);
	});

	test("custom sources are guarded unless an admin allows the LAN", async () => {
		const url = `http://127.0.0.1:${upstream.port}/receiver/aircraft.json`;
		const mine = await user("/gotham/api/v1/sources", { method: "POST", body: JSON.stringify({ title: "My receiver", kind: "adsb", url, allowPrivate: true }) }).then((r) => r.json());
		expect(mine.allowPrivate).toBe(false);
		const blocked = await user(`/gotham/api/live/sources/${mine.id}/data`).then((r) => r.json());
		expect(blocked.features).toEqual([]);
		expect(blocked.error).toContain("not allowed");
		const lan = await admin("/gotham/api/v1/sources", { method: "POST", body: JSON.stringify({ title: "LAN receiver", kind: "adsb", url, allowPrivate: true }) }).then((r) => r.json());
		expect(lan.allowPrivate).toBe(true);
		const ok = await user(`/gotham/api/live/sources/${lan.id}/data`).then((r) => r.json());
		expect(ok.features.map((f: { id: string }) => f.id)).toEqual(["40788c", "4ca1d3"]);
		const tle = await admin("/gotham/api/v1/sources", { method: "POST", body: JSON.stringify({ title: "Stations", kind: "tle", url: `http://127.0.0.1:${upstream.port}/stations.tle`, allowPrivate: true }) }).then((r) => r.json());
		const orbits = await user(`/gotham/api/live/sources/${tle.id}/data`).then((r) => r.json());
		expect(orbits.orbits).toHaveLength(2);
		const listed = await user("/gotham/api/live/sources").then((r) => r.json());
		const lanListed = listed.data.find((s: { id: string }) => s.id === lan.id);
		expect(lanListed.allowPrivate).toBeUndefined();
		expect((await user("/gotham/api/live/sources/nope/data")).status).toBe(404);
	});
});
