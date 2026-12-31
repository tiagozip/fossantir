export type SharedCamera = { lon: number; lat: number; zoom: number; bearing: number; pitch: number; width: number; height: number };

export const wrappedLongitude = (degrees: number) => degrees >= -180 && degrees <= 180 ? degrees : ((degrees % 360 + 540) % 360) - 180;

export const fitFollowCamera = (camera: SharedCamera, width: number, height: number) => {
	const ratio = Math.min(Math.max(1, width) / camera.width, Math.max(1, height) / camera.height);
	return { center: [camera.lon, camera.lat] as [number, number], zoom: Math.max(-2, Math.min(21, camera.zoom - 1 + Math.log2(ratio))), pitch: camera.pitch, bearing: camera.bearing };
};
