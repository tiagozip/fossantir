export type Omm = {
	OBJECT_NAME: string;
	OBJECT_ID?: string;
	NORAD_CAT_ID: number;
	EPOCH: string;
	MEAN_MOTION: number;
	ECCENTRICITY: number;
	INCLINATION: number;
	RA_OF_ASC_NODE: number;
	ARG_OF_PERICENTER: number;
	MEAN_ANOMALY: number;
	BSTAR: number;
	MEAN_MOTION_DOT: number;
	MEAN_MOTION_DDOT: number;
};

export type Satcat = { NORAD_CAT_ID: number; OWNER?: string; LAUNCH_DATE?: string; OBJECT_TYPE?: string };

export const celestrakGroups = ["stations", "starlink", "oneweb", "weather", "gnss", "resource", "science", "active"] as const;
export type CelestrakGroup = (typeof celestrakGroups)[number];

export const objectTypes = ["Starlink", "OneWeb", "Space stations", "Earth imaging", "Weather", "Navigation", "Science", "Other"] as const;
export type ObjectType = (typeof objectTypes)[number];

export const orbitClasses = ["LEO", "SSO", "MEO", "GEO", "HEO"] as const;
export type OrbitClass = (typeof orbitClasses)[number];

const MU = 398600.4418;
const EARTH_RADIUS = 6378.137;

export const orbitOf = (omm: Pick<Omm, "MEAN_MOTION" | "ECCENTRICITY" | "INCLINATION">) => {
	const n = (omm.MEAN_MOTION * 2 * Math.PI) / 86400;
	const a = (MU / (n * n)) ** (1 / 3);
	const perigee = a * (1 - omm.ECCENTRICITY) - EARTH_RADIUS;
	const apogee = a * (1 + omm.ECCENTRICITY) - EARTH_RADIUS;
	const period = 1440 / omm.MEAN_MOTION;
	return { perigee, apogee, period, inclination: omm.INCLINATION };
};

export const classifyOrbit = (omm: Pick<Omm, "MEAN_MOTION" | "ECCENTRICITY" | "INCLINATION">): OrbitClass => {
	const { perigee, apogee, period, inclination } = orbitOf(omm);
	if (omm.ECCENTRICITY > 0.25) return "HEO";
	if (Math.abs(period - 1436.1) < 30 && omm.ECCENTRICITY < 0.05) return "GEO";
	if (apogee < 2000) return inclination > 95 && inclination < 105 && perigee > 150 ? "SSO" : "LEO";
	if (perigee >= 2000 && apogee < 35000) return "MEO";
	return "HEO";
};

const stationNames = /^(ISS \(|CSS \(|TIANGONG|TIANHE|WENTIAN|MENGTIAN)/;

export const groupFor = (name: string, groups: string[]): ObjectType => {
	const upper = name.toUpperCase();
	if (groups.includes("stations") && stationNames.test(upper)) return "Space stations";
	if (groups.includes("starlink") || upper.startsWith("STARLINK")) return "Starlink";
	if (groups.includes("oneweb") || upper.startsWith("ONEWEB")) return "OneWeb";
	if (groups.includes("gnss")) return "Navigation";
	if (imagingFor(name) || groups.includes("resource")) return "Earth imaging";
	if (groups.includes("weather")) return "Weather";
	if (groups.includes("science")) return "Science";
	return "Other";
};

export type Imaging = { sensor: "MSI" | "SAR" | "HSI" | "EO"; resolution: number; operator: string; mission: string };

const imagingTable: [RegExp, Imaging][] = [
	[/^LANDSAT [89]/, { sensor: "MSI", resolution: 30, operator: "NASA / USGS", mission: "Landsat" }],
	[/^SENTINEL-1/, { sensor: "SAR", resolution: 5, operator: "ESA", mission: "Sentinel-1" }],
	[/^SENTINEL-2/, { sensor: "MSI", resolution: 10, operator: "ESA", mission: "Sentinel-2" }],
	[/^SENTINEL-3/, { sensor: "MSI", resolution: 300, operator: "ESA / EUMETSAT", mission: "Sentinel-3" }],
	[/^SENTINEL-6/, { sensor: "SAR", resolution: 300, operator: "ESA / NASA", mission: "Sentinel-6" }],
	[/^FLOCK/, { sensor: "MSI", resolution: 3.3, operator: "Planet", mission: "PlanetScope" }],
	[/^SKYSAT/, { sensor: "EO", resolution: 0.5, operator: "Planet", mission: "SkySat" }],
	[/^PELICAN/, { sensor: "EO", resolution: 0.3, operator: "Planet", mission: "Pelican" }],
	[/^TANAGER/, { sensor: "HSI", resolution: 30, operator: "Planet", mission: "Tanager" }],
	[/^WORLDVIEW-3/, { sensor: "MSI", resolution: 0.3, operator: "Maxar", mission: "WorldView-3" }],
	[/^WORLDVIEW-2/, { sensor: "MSI", resolution: 0.5, operator: "Maxar", mission: "WorldView-2" }],
	[/^WORLDVIEW LEGION|^WV LEGION/, { sensor: "MSI", resolution: 0.3, operator: "Maxar", mission: "WorldView Legion" }],
	[/^GEOEYE/, { sensor: "MSI", resolution: 0.5, operator: "Maxar", mission: "GeoEye-1" }],
	[/^PLEIADES NEO/, { sensor: "MSI", resolution: 0.3, operator: "Airbus", mission: "Pleiades Neo" }],
	[/^PLEIADES/, { sensor: "MSI", resolution: 0.5, operator: "CNES / Airbus", mission: "Pleiades" }],
	[/^SPOT [67]/, { sensor: "MSI", resolution: 1.5, operator: "Airbus", mission: "SPOT" }],
	[/^ICEYE/, { sensor: "SAR", resolution: 1, operator: "ICEYE", mission: "ICEYE" }],
	[/^CAPELLA/, { sensor: "SAR", resolution: 0.5, operator: "Capella Space", mission: "Capella" }],
	[/^UMBRA/, { sensor: "SAR", resolution: 0.25, operator: "Umbra", mission: "Umbra" }],
	[/^RADARSAT-2/, { sensor: "SAR", resolution: 3, operator: "MDA", mission: "Radarsat-2" }],
	[/^RCM-/, { sensor: "SAR", resolution: 3, operator: "CSA", mission: "Radarsat Constellation" }],
	[/^TERRASAR-X|^TANDEM-X/, { sensor: "SAR", resolution: 1, operator: "DLR", mission: "TerraSAR-X" }],
	[/^ALOS-[24]/, { sensor: "SAR", resolution: 3, operator: "JAXA", mission: "ALOS" }],
	[/^NISAR/, { sensor: "SAR", resolution: 3, operator: "NASA / ISRO", mission: "NISAR" }],
	[/^SAOCOM/, { sensor: "SAR", resolution: 10, operator: "CONAE", mission: "SAOCOM" }],
	[/^NOVASAR/, { sensor: "SAR", resolution: 6, operator: "SSTL", mission: "NovaSAR" }],
	[/^PRISMA/, { sensor: "HSI", resolution: 30, operator: "ASI", mission: "PRISMA" }],
	[/^ENMAP/, { sensor: "HSI", resolution: 30, operator: "DLR", mission: "EnMAP" }],
	[/^FIREFLY|^PIXXEL/, { sensor: "HSI", resolution: 5, operator: "Pixxel", mission: "Firefly" }],
	[/^WYVERN|^DRAGONETTE/, { sensor: "HSI", resolution: 5, operator: "Wyvern", mission: "Dragonette" }],
	[/^KOMPSAT-3/, { sensor: "MSI", resolution: 0.5, operator: "KARI", mission: "KOMPSAT-3" }],
	[/^KOMPSAT-5/, { sensor: "SAR", resolution: 1, operator: "KARI", mission: "KOMPSAT-5" }],
	[/^CARTOSAT-3/, { sensor: "MSI", resolution: 0.25, operator: "ISRO", mission: "Cartosat-3" }],
	[/^RESOURCESAT/, { sensor: "MSI", resolution: 5, operator: "ISRO", mission: "Resourcesat" }],
	[/^GAOFEN-1/, { sensor: "MSI", resolution: 2, operator: "CNSA", mission: "Gaofen-1" }],
	[/^GAOFEN-2/, { sensor: "MSI", resolution: 0.9, operator: "CNSA", mission: "Gaofen-2" }],
	[/^JILIN-1/, { sensor: "EO", resolution: 0.75, operator: "Chang Guang", mission: "Jilin-1" }],
	[/^SUPERVIEW/, { sensor: "MSI", resolution: 0.5, operator: "Siwei", mission: "SuperView" }],
	[/^NUSAT|^NEWSAT/, { sensor: "MSI", resolution: 1, operator: "Satellogic", mission: "NewSat" }],
	[/^BLACKSKY/, { sensor: "EO", resolution: 1, operator: "BlackSky", mission: "BlackSky Global" }],
	[/^TERRA$/, { sensor: "MSI", resolution: 250, operator: "NASA", mission: "Terra" }],
	[/^AQUA$/, { sensor: "MSI", resolution: 250, operator: "NASA", mission: "Aqua" }],
	[/^DMC3|^TRIPLESAT/, { sensor: "MSI", resolution: 0.9, operator: "21AT", mission: "TripleSat" }],
	[/^DEIMOS-2/, { sensor: "MSI", resolution: 0.75, operator: "Deimos", mission: "Deimos-2" }],
];

export const imagingFor = (name: string) => imagingTable.find(([pattern]) => pattern.test(name.toUpperCase()))?.[1];

export const parseTle = (text: string): Omm[] => {
	const lines = text
		.split(/\r?\n/)
		.map((l) => l.trimEnd())
		.filter(Boolean);
	const out: Omm[] = [];
	for (let i = 0; i < lines.length; i++) {
		const l1 = lines[i];
		const l2 = lines[i + 1];
		if (!l1?.startsWith("1 ") || !l2?.startsWith("2 ")) continue;
		const name = i > 0 && !lines[i - 1].startsWith("1 ") && !lines[i - 1].startsWith("2 ") ? lines[i - 1].replace(/^0 /, "").trim() : l1.slice(2, 7).trim();
		const yy = Number(l1.slice(18, 20));
		const doy = Number(l1.slice(20, 32));
		const epoch = new Date(Date.UTC(yy < 57 ? 2000 + yy : 1900 + yy, 0, 1) + (doy - 1) * 86_400_000);
		const exp = (raw: string) => {
			const s = raw.trim();
			if (!s) return 0;
			const m = s.match(/^([+-]?)(\d+)([+-]\d)$/);
			return m ? Number(`${m[1]}0.${m[2]}e${m[3]}`) : Number(s);
		};
		out.push({
			OBJECT_NAME: name,
			NORAD_CAT_ID: Number(l1.slice(2, 7)),
			EPOCH: epoch.toISOString().replace("Z", ""),
			MEAN_MOTION_DOT: Number(l1.slice(33, 43)),
			MEAN_MOTION_DDOT: exp(l1.slice(44, 52)),
			BSTAR: exp(l1.slice(53, 61)),
			INCLINATION: Number(l2.slice(8, 16)),
			RA_OF_ASC_NODE: Number(l2.slice(17, 25)),
			ECCENTRICITY: Number(`0.${l2.slice(26, 33).trim()}`),
			ARG_OF_PERICENTER: Number(l2.slice(34, 42)),
			MEAN_ANOMALY: Number(l2.slice(43, 51)),
			MEAN_MOTION: Number(l2.slice(52, 63)),
		});
		i++;
	}
	return out;
};

const ommKeys = ["NORAD_CAT_ID", "EPOCH", "MEAN_MOTION", "ECCENTRICITY", "INCLINATION", "RA_OF_ASC_NODE", "ARG_OF_PERICENTER", "MEAN_ANOMALY"] as const;

export const cleanOmm = (raw: unknown): Omm | undefined => {
	if (!raw || typeof raw !== "object") return undefined;
	const o = raw as Record<string, unknown>;
	if (ommKeys.some((k) => o[k] === undefined || o[k] === "")) return undefined;
	const num = (k: string) => Number(o[k] ?? 0);
	const omm: Omm = {
		OBJECT_NAME: String(o.OBJECT_NAME ?? o.NORAD_CAT_ID).trim(),
		OBJECT_ID: o.OBJECT_ID ? String(o.OBJECT_ID) : undefined,
		NORAD_CAT_ID: num("NORAD_CAT_ID"),
		EPOCH: String(o.EPOCH),
		MEAN_MOTION: num("MEAN_MOTION"),
		ECCENTRICITY: num("ECCENTRICITY"),
		INCLINATION: num("INCLINATION"),
		RA_OF_ASC_NODE: num("RA_OF_ASC_NODE"),
		ARG_OF_PERICENTER: num("ARG_OF_PERICENTER"),
		MEAN_ANOMALY: num("MEAN_ANOMALY"),
		BSTAR: num("BSTAR"),
		MEAN_MOTION_DOT: num("MEAN_MOTION_DOT"),
		MEAN_MOTION_DDOT: num("MEAN_MOTION_DDOT"),
	};
	if ([omm.NORAD_CAT_ID, omm.MEAN_MOTION, omm.ECCENTRICITY, omm.INCLINATION].some((v) => Number.isNaN(v)) || omm.MEAN_MOTION <= 0) return undefined;
	return omm;
};

export type CatalogEntry = {
	id: number;
	name: string;
	type: ObjectType;
	country: string;
	launched?: number;
	orbit: OrbitClass;
	perigee: number;
	apogee: number;
	period: number;
	sensor?: string;
	resolution?: number;
	operator?: string;
	omm: Omm;
};

export const catalogEntry = (omm: Omm, groups: string[], owner?: string, launchDate?: string): CatalogEntry | undefined => {
	const imaging = imagingFor(omm.OBJECT_NAME);
	const { perigee, apogee, period } = orbitOf(omm);
	const year = launchDate ? Number(launchDate.slice(0, 4)) : Number.NaN;
	return {
		id: omm.NORAD_CAT_ID,
		name: omm.OBJECT_NAME,
		type: groupFor(omm.OBJECT_NAME, groups),
		country: owner || "Unknown",
		launched: Number.isNaN(year) ? undefined : year,
		orbit: classifyOrbit(omm),
		perigee: Math.round(perigee),
		apogee: Math.round(apogee),
		period: Math.round(period * 10) / 10,
		sensor: imaging?.sensor,
		resolution: imaging?.resolution,
		operator: imaging?.operator,
		omm,
	};
};
