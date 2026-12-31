import { Checkbox, FormGroup, H6, HTMLSelect } from "@blueprintjs/core";
import { useId } from "react";
import { type LayerAppearance, MAP_MARKER_SIZE_MAX, MAP_MARKER_SIZE_MIN } from "./gaia-appearance-model";

const defaultAppearance: LayerAppearance = { symbol: "default", labels: [] };
const symbols = [
	{ value: "default", label: "Default" },
	{ value: "circle", label: "Circle" },
	{ value: "square", label: "Square" },
	{ value: "cube", label: "Cube" },
] as const;
const sizes = Array.from({ length: MAP_MARKER_SIZE_MAX - MAP_MARKER_SIZE_MIN + 1 }, (_, index) => MAP_MARKER_SIZE_MIN + index);

export const AppearanceEditor = ({ value = defaultAppearance, properties, onChange }: {
	value?: LayerAppearance;
	properties: { key: string; label: string }[];
	onChange(value: LayerAppearance): void;
}) => {
	const id = useId();
	const symbolId = `${id}-symbol`;
	const sizeId = `${id}-size`;
	const textId = `${id}-text`;
	return <div className="gx-sel-body">
		<H6>Icon</H6>
		<FormGroup label="Symbol" labelFor={symbolId}>
			<HTMLSelect id={symbolId} fill value={value.symbol} onChange={(event) => {
				const symbol = symbols.find((option) => option.value === event.currentTarget.value)?.value;
				if (symbol) onChange({ ...value, symbol });
			}}>
				{symbols.map((symbol) => <option key={symbol.value} value={symbol.value}>{symbol.label}</option>)}
			</HTMLSelect>
		</FormGroup>
		<FormGroup label="Size" labelFor={sizeId}>
			<HTMLSelect id={sizeId} fill value={value.size ?? ""} onChange={(event) => {
				const { symbol, labels } = value;
				const selection = event.currentTarget.value;
				if (selection === "") onChange({ symbol, labels });
				else onChange({ symbol, labels, size: Number(selection) });
			}}>
				<option value="">Unset</option>
				{value.size !== undefined && !sizes.includes(value.size) && <option value={value.size}>{value.size} px</option>}
				{sizes.map((size) => <option key={size} value={size}>{size} px</option>)}
			</HTMLSelect>
		</FormGroup>
		<H6>Text label</H6>
		<fieldset style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
			<legend id={textId}>Select properties to display</legend>
			{properties.length === 0 && <p className="gx-faint">No properties available</p>}
			{properties.map(({ key, label }) => <Checkbox key={key} label={label} checked={value.labels.includes(key)} onChange={(event) => onChange({
				...value,
				labels: event.currentTarget.checked ? [...value.labels, key] : value.labels.filter((selected) => selected !== key),
			})} />)}
		</fieldset>
	</div>;
};
