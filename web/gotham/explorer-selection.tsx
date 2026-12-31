import { Button, HTMLSelect } from "@blueprintjs/core";
import { useState } from "react";
import { type Obj, type ObjectType, titleOf } from "./api";
import { formatValue, humanize } from "./ui";

export const ExplorerSelection = ({ selection, active, type, choose, collapse }: { selection: Obj[]; active: Obj; type?: ObjectType; choose: (key: string) => void; collapse: (trigger: HTMLElement) => void }) => {
	const [compare, setCompare] = useState(false);
	const [secondKey, setSecondKey] = useState<string>();
	const cards = selection.slice(0, 20);
	const comparing = compare && cards.length > 1;
	const second = cards.find((o) => String(o.__primaryKey) === secondKey) ?? cards.find((o) => o !== active) ?? cards[0];
	const view = (object: Obj, pick: (key: string) => void) => <>
		{cards.length > 1 && <fieldset className="gx-xp-preview-cards" aria-label="Selected objects">{cards.map((card) => <Button key={String(card.__primaryKey)} variant="minimal" active={card === object} aria-pressed={card === object} text={titleOf(card, type)} onClick={() => pick(String(card.__primaryKey))} />)}</fieldset>}
		<div className="gx-xp-preview-details"><h3>{titleOf(object, type)}</h3>{Object.entries(type?.properties ?? {}).map(([key, property]) => <div key={key} className="gx-xp-preview-property"><span>{property.displayName ?? humanize(key)}</span><span>{formatValue(object[key])}</span></div>)}</div>
	</>;
	return <aside className={`gx-xp-selection-preview${comparing ? " gx-xp-comparing" : ""}`} aria-label="Selection preview">
		<div className="gx-section-title"><span>Selection preview ({selection.length})</span><Button size="small" variant="minimal" icon="double-chevron-right" aria-label="Collapse selection preview" onClick={(event) => collapse(event.currentTarget)} /></div>
		{cards.length > 1 && <HTMLSelect aria-label="Preview mode" value={comparing ? "compare" : "single"} onChange={(event) => {
			setCompare(event.currentTarget.value === "compare");
			setSecondKey(String((cards.find((card) => card !== active) ?? cards[0]).__primaryKey));
		}} options={[{ value: "single", label: "Object view" }, { value: "compare", label: "Compare objects" }]} />}
		{comparing ? <div className="gx-xp-comparison"><section aria-label="First object view">{view(active, choose)}</section><section aria-label="Second object view">{view(second, setSecondKey)}</section></div> : view(active, choose)}
	</aside>;
};
