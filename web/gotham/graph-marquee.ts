type Point = { x: number; y: number };

export const marqueeBounds = (start: Point, end: Point) => ({
	x: Math.min(start.x, end.x),
	y: Math.min(start.y, end.y),
	width: Math.abs(start.x - end.x),
	height: Math.abs(start.y - end.y),
});

export const marqueeContains = (box: ReturnType<typeof marqueeBounds>, point: Point) =>
	point.x >= box.x && point.x <= box.x + box.width && point.y >= box.y && point.y <= box.y + box.height;
