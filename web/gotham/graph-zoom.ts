export type Camera = { x: number; y: number; k: number };

export const zoomCamera = (camera: Camera, factor: number, min = 0.2, max = 3): Camera => {
	const k = Math.max(min, Math.min(max, camera.k * factor));
	if (k === camera.k) return camera;
	const applied = k / camera.k;
	return { x: camera.x * applied, y: camera.y * applied, k };
};
