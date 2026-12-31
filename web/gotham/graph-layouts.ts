export type LayoutNode = { id: string; x: number; y: number };
export type LayoutEdge = { from: string; to: string };

const COLUMN = 180;
const ROW = 130;

export const hierarchyLayout = <T extends LayoutNode>(nodes: T[], edges: LayoutEdge[], horizontal: boolean, reverse: boolean, root?: string) => {
	const incoming = new Map<string, number>();
	for (const node of nodes) incoming.set(node.id, 0);
	for (const edge of edges) if (incoming.has(edge.to)) incoming.set(edge.to, (incoming.get(edge.to) ?? 0) + 1);
	const known = new Set(nodes.map((node) => node.id));
	const roots = root && known.has(root) ? [root] : nodes.filter((node) => (incoming.get(node.id) ?? 0) === 0).map((node) => node.id);
	const depth = new Map<string, number>();
	let frontier = roots.length ? roots : nodes.slice(0, 1).map((node) => node.id);
	for (const id of frontier) depth.set(id, 0);
	let level = 0;
	while (frontier.length) {
		const next: string[] = [];
		for (const id of frontier) {
			for (const edge of edges) {
				const other = edge.from === id ? edge.to : edge.to === id ? edge.from : undefined;
				if (!other || !known.has(other) || depth.has(other)) continue;
				depth.set(other, level + 1);
				next.push(other);
			}
		}
		frontier = next;
		level += 1;
	}
	let orphan = level;
	for (const node of nodes) {
		if (depth.has(node.id)) continue;
		depth.set(node.id, orphan);
		orphan += 1;
	}
	const rows = new Map<number, T[]>();
	for (const node of nodes) {
		const at = depth.get(node.id) ?? 0;
		rows.set(at, [...(rows.get(at) ?? []), node]);
	}
	const deepest = Math.max(0, ...rows.keys());
	return nodes.map((node) => {
		const at = depth.get(node.id) ?? 0;
		const peers = rows.get(at) ?? [];
		const index = peers.indexOf(node);
		const across = (index - (peers.length - 1) / 2) * (horizontal ? ROW : COLUMN);
		const along = (reverse ? deepest - at : at) * (horizontal ? COLUMN : ROW);
		return { ...node, x: horizontal ? along : across, y: horizontal ? across : along };
	});
};

export const lineLayout = <T extends LayoutNode>(nodes: T[], vertical: boolean, order: (node: T) => string | number | undefined, reverse: boolean) => {
	const keyed = nodes.map((node, index) => ({ node, index, key: order(node) }));
	const missing = keyed.filter((entry) => entry.key === undefined || entry.key === "");
	const present = keyed.filter((entry) => !missing.includes(entry));
	present.sort((a, b) => {
		const [x, y] = [a.key as string | number, b.key as string | number];
		const compared = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
		return compared !== 0 ? compared : a.index - b.index;
	});
	if (reverse) present.reverse();
	const ordered = reverse ? [...present, ...missing] : [...missing, ...present];
	const placed = new Map(ordered.map((entry, slot) => [entry.node.id, slot]));
	return nodes.map((node) => {
		const slot = placed.get(node.id) ?? 0;
		const offset = (slot - (nodes.length - 1) / 2) * (vertical ? ROW : COLUMN);
		return { ...node, x: vertical ? 0 : offset, y: vertical ? offset : 0 };
	});
};

export const radialLayout = <T extends LayoutNode>(nodes: T[], center?: string, density = 3) => {
	if (!nodes.length) return nodes.map((node) => ({ ...node }));
	const middle = nodes.find((node) => node.id === center) ?? nodes[0];
	const ring = nodes.filter((node) => node.id !== middle.id);
	const radius = Math.max(140, ring.length * (34 - Math.max(1, Math.min(5, density)) * 4));
	const places = new Map(ring.map((node, index) => [node.id, index]));
	return nodes.map((node) => {
		if (node.id === middle.id) return { ...node, x: 0, y: 0 };
		const index = places.get(node.id) ?? 0;
		const angle = (index / Math.max(1, ring.length)) * 2 * Math.PI;
		return { ...node, x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
	});
};

export const clusterLayout = <T extends LayoutNode>(nodes: T[], groupOf: (node: T) => string) => {
	const groups = new Map<string, T[]>();
	for (const node of nodes) {
		const key = groupOf(node) || "Other";
		groups.set(key, [...(groups.get(key) ?? []), node]);
	}
	const names = [...groups.keys()].sort((a, b) => (a === "Other" ? 1 : b === "Other" ? -1 : a.localeCompare(b)));
	const spread = Math.max(1, names.length);
	const apart = Math.max(320, spread * 90);
	const centers = new Map(names.map((name, index) => {
		const angle = (index / spread) * 2 * Math.PI;
		return [name, names.length === 1 ? { x: 0, y: 0 } : { x: Math.cos(angle) * apart, y: Math.sin(angle) * apart }];
	}));
	const slots = new Map<string, number>();
	return nodes.map((node) => {
		const key = groupOf(node) || "Other";
		const members = groups.get(key) ?? [];
		const slot = slots.get(key) ?? 0;
		slots.set(key, slot + 1);
		const base = centers.get(key) ?? { x: 0, y: 0 };
		const cols = Math.max(1, Math.ceil(Math.sqrt(members.length)));
		return { ...node, x: base.x + (slot % cols) * 110 - ((cols - 1) * 110) / 2, y: base.y + Math.floor(slot / cols) * 95 };
	});
};

export const cartesianLayout = <T extends LayoutNode>(nodes: T[], xOf: (node: T) => number | undefined, yOf: (node: T) => number | undefined, width = 900, height = 600, reverse = false) => {
	const xs = nodes.map(xOf).filter((value): value is number => typeof value === "number" && Number.isFinite(value));
	const ys = nodes.map(yOf).filter((value): value is number => typeof value === "number" && Number.isFinite(value));
	if (!xs.length && !ys.length) return nodes.map((node) => ({ ...node }));
	const scale = (values: number[], value: number, span: number) => {
		const [low, high] = [Math.min(...values), Math.max(...values)];
		return high === low ? 0 : ((value - low) / (high - low) - 0.5) * span;
	};
	return nodes.map((node) => {
		const [x, y] = [xOf(node), yOf(node)];
		const hasX = typeof x === "number" && Number.isFinite(x);
		const hasY = typeof y === "number" && Number.isFinite(y);
		if (!hasX && !hasY) return { ...node };
		const px = hasX && xs.length ? scale(xs, x, width) : node.x;
		const py = hasY && ys.length ? -scale(ys, y, height) : node.y;
		return { ...node, x: reverse && hasX ? -px : px, y: reverse && hasY ? -py : py };
	});
};

export const gridLayout = <T extends LayoutNode>(nodes: T[], staggered: boolean, dimension?: { rows?: number; columns?: number }) => {
	const cols = dimension?.columns ?? (dimension?.rows ? Math.ceil(nodes.length / dimension.rows) : Math.ceil(Math.sqrt(nodes.length)));
	return nodes.map((node, index) => {
		const row = Math.floor(index / Math.max(1, cols));
		const col = index % Math.max(1, cols);
		const offset = staggered && row % 2 === 1 ? COLUMN / 2 : 0;
		return { ...node, x: col * COLUMN + offset, y: row * ROW };
	});
};
