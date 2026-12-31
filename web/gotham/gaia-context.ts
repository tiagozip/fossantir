export const mapContextPoint = (lon: number, lat: number): [number, number] | undefined => {
	if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lat) > 90) return;
	return [((lon + 180) % 360 + 360) % 360 - 180, lat];
};
