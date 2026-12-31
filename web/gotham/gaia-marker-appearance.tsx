import type { LayerAppearance } from "./gaia-appearance-model";

export const MarkerSymbol = ({ symbol, size, color }: { symbol: LayerAppearance["symbol"]; size: number; color: string }) => {
	const edge = size / 2;
	if (symbol === "cube") {
		return <path data-gaia-symbol="cube" d={`M0,${-edge} ${edge},${-edge / 2} ${edge},${edge / 2} 0,${edge} ${-edge},${edge / 2} ${-edge},${-edge / 2}Z M${-edge},${-edge / 2} 0,0 ${edge},${-edge / 2} M0,0 V${edge}`} fill={color} stroke="#111418" strokeLinejoin="round" />;
	}
	if (symbol === "square") {
		return <path data-gaia-symbol="square" d={`M${-edge},${-edge}h${size}v${size}h${-size}Z`} fill={color} stroke="#111418" />;
	}
	return <circle data-gaia-symbol="circle" r={edge} fill={color} stroke="#111418" />;
};

export const MarkerPropertyLabel = ({ label, size }: { label?: string; size: number }) => label ? (
	<text data-gaia-layer-label="" y={size / 2 + 13} textAnchor="middle" fill="var(--gx-text, white)" fontSize={12} fontWeight={600} paintOrder="stroke" stroke="#111418" strokeWidth={3} strokeLinejoin="round" pointerEvents="none">{label}</text>
) : null;
