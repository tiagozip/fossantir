export const closestMapHit = <T extends { x: number; y: number; radius: number }>(items: T[], x: number, y: number) => {
	if (!Number.isFinite(x) || !Number.isFinite(y)) return undefined;
	let closest: T | undefined;
	let best = Infinity;
	for (const item of items) {
		const distance = Math.hypot(item.x - x, item.y - y);
		if (!Number.isFinite(distance) || !Number.isFinite(item.radius) || distance >= item.radius || distance >= best) continue;
		best = distance;
		closest = item;
	}
	return closest;
};
