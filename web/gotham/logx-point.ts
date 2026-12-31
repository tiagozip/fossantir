import { type Obj, pointOf } from "./api";

export const storePoint = (store: Obj) => {
	const latitude = store.lat ?? store.latitude;
	const longitude = store.lon ?? store.longitude;
	if (latitude === undefined || latitude === null || latitude === "" || longitude === undefined || longitude === null || longitude === "") return undefined;
	const point = pointOf(store);
	if (!point) return undefined;
	const [lon, lat] = point;
	return Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lon) <= 180 && Math.abs(lat) <= 90 ? point : undefined;
};
