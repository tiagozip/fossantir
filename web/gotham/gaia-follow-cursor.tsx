import type { Projector } from "./map-view";

export const FollowCursor = ({ p, lon, lat, name }: { p: Pick<Projector, "project" | "width" | "height">; lon: number; lat: number; name: string }) => {
	const [x, y] = p.project(lon, lat);
	if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x >= p.width || y < 0 || y >= p.height) return null;
	const width = Math.min(128, Math.max(0, p.width - 24));
	const alignLeft = x + 10 + width > p.width && x >= width + 4;
	const labelX = alignLeft ? x - width - 4 : Math.min(x + 10, p.width - width);
	const labelY = y + 29 <= p.height ? y + 11 : Math.max(0, y - 20);
	return <g className="gx-follow-cursor" data-lon={lon} data-lat={lat} transform={`translate(${x},${y})`}>
		<title>{`${name}’s cursor`}</title>
		<path d="M0 0 V8 L2.4 6.2 L4.7 10.4 L6 9.6 L3.9 5.8 L6.8 5.8 Z" stroke="#102031" strokeWidth="1" />
		{width > 0 && p.height >= 18 && (
			<foreignObject x={labelX - x} y={labelY - y} width={width} height={18} style={{ textAlign: alignLeft ? "right" : "left" }}>
				<span className="gx-follow-cursor-label">{name}</span>
			</foreignObject>
		)}
	</g>;
};
