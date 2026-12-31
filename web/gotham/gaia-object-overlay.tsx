import { type PointerEvent as ReactPointerEvent, useEffect, useRef } from "react";
import type { LayerAppearance } from "./gaia-appearance-model";
import { MarkerPropertyLabel, MarkerSymbol } from "./gaia-marker-appearance";
import { type EditableGeometry, type GeometryVertex, moveGeometryVertex, moveObjectGeometry } from "./gaia-object-geometry";
import type { Projector } from "./map-view";

type Drag = { start: GeometryVertex; original: EditableGeometry; vertex?: number; ring: number; pointer: number };

export const ObjectShape = ({ geometry, p, color, appearance, label, onChange, onSelect, onEdit }: {
	geometry: EditableGeometry; p: Projector; color: string; appearance?: LayerAppearance; label?: string;
	onChange?: (geometry: EditableGeometry) => void; onSelect?: () => void; onEdit?: () => void;
}) => {
	const root = useRef<SVGGElement>(null);
	const drag = useRef<Drag>();
	const vertexIds = useRef(new Map<string, string>());
	const handlers = useRef<{ onChange?: typeof onChange; onSelect?: typeof onSelect; onEdit?: typeof onEdit; start: (e: MouseEvent, vertex?: number, ring?: number) => void }>({ onChange, onSelect, onEdit, start: () => {} });
	const rings = [geometry.vertices, ...(geometry.holes ?? [])].map(ring => ring.map(v => p.project(...v)));
	const visible = !!rings[0].length && rings.every(ring => ring.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y)));
	useEffect(() => {
		if (!visible) return;
		const el = root.current;
		if (!el) return;
		const click = () => handlers.current.onSelect?.();
		const dbl = () => handlers.current.onEdit?.();
		const down = (e: MouseEvent) => {
			if (e.target instanceof SVGCircleElement) handlers.current.start(e, Number(e.target.dataset.vertex), Number(e.target.dataset.ring));
			else handlers.current.start(e);
		};
		el.addEventListener("click", click);
		el.addEventListener("dblclick", dbl);
		el.addEventListener("pointerdown", down);
		return () => {
			el.removeEventListener("click", click);
			el.removeEventListener("dblclick", dbl);
			el.removeEventListener("pointerdown", down);
		};
	}, [visible]);
	if (!visible) return null;
	const coordinate = (e: { clientX: number; clientY: number }) => {
		const svg = root.current?.ownerSVGElement;
		if (!svg) throw new Error("The geometry editor is detached from its map.");
		const rect = svg.getBoundingClientRect();
		return p.unproject(e.clientX - rect.left, e.clientY - rect.top);
	};
	handlers.current = {
		onChange,
		onSelect,
		onEdit,
		start: (e: MouseEvent, vertex?: number, ring = 0) => {
			if (!onChange || e.button !== 0 || !(e instanceof PointerEvent) || !root.current) return;
			e.stopPropagation();
			root.current.setPointerCapture(e.pointerId);
			drag.current = { start: coordinate(e), original: geometry, vertex, ring, pointer: e.pointerId };
		},
	};
	const move = (e: ReactPointerEvent<SVGGElement>) => {
		const d = drag.current;
		if (!d || e.pointerId !== d.pointer) return;
		const point = coordinate(e);
		const next = d.vertex === undefined ? moveObjectGeometry(d.original, [point[0] - d.start[0], point[1] - d.start[1]]) : moveGeometryVertex(d.original, d.vertex, point, d.ring);
		if (next) onChange?.(next);
	};
	const vertexId = (ring: number, vertex: number) => {
		const slot = `${ring}:${vertex}`;
		if (!vertexIds.current.has(slot)) vertexIds.current.set(slot, crypto.randomUUID());
		return vertexIds.current.get(slot);
	};
	const styledPoint = !onChange && geometry.kind === "point" && appearance;
	const size = appearance?.size ?? 10;
	return <g ref={root} style={{ pointerEvents: onChange || onSelect ? "visiblePainted" : "none", cursor: onChange ? "move" : onSelect ? "pointer" : undefined, touchAction: "none" }} onPointerMove={move} onLostPointerCapture={() => { drag.current = undefined; }}>
		{geometry.kind !== "point" && <path d={rings.map(ring => `M${ring.map(pt => pt.join(",")).join("L")}${geometry.kind === "polygon" ? "Z" : ""}`).join("")} stroke={color} strokeWidth={3} fill={geometry.kind === "polygon" ? color : "none"} fillOpacity={0.25} fillRule="evenodd" />}
		{styledPoint ? <g transform={`translate(${rings[0][0].join(",")})`}>
			{appearance.symbol === "default" ? <circle r={size / 2} fill={color} stroke="white" /> : <MarkerSymbol symbol={appearance.symbol} size={size} color={color} />}
			<MarkerPropertyLabel size={size} label={label} />
		</g> : (onChange || geometry.kind === "point" || rings[0].length === 1) && rings.map((ring, r) => ring.map(([x, y], i) => <circle key={vertexId(r, i)} data-ring={r} data-vertex={i} cx={x} cy={y} r={onChange ? 6 : 5} fill={color} stroke="white" />))}
	</g>;
};
