import { type KeyboardEvent, useId, useRef, useState } from "react";
import type { Obj, ObjectType } from "./api";
import { propertyIcon } from "./explorer-icons";
import { humanize, IconFor } from "./ui";

const isComposing = (event: KeyboardEvent) => event.nativeEvent.isComposing || event.keyCode === 229;

export const ExplorerPropertyTree = ({ type, objects, query = "", selected, select }: { type: ObjectType; objects?: Obj[]; query?: string; selected?: string; select: (key: string) => void }) => {
	const [expanded, setExpanded] = useState(true);
	const [focused, setFocused] = useState<string | null>();
	const groupId = useId();
	const root = useRef<HTMLDivElement>(null);
	const allProperties = Object.entries(type.properties);
	const needle = query.trim().toLowerCase();
	const matchedProperties = needle ? allProperties.filter(([key, property]) => `${property.displayName ?? humanize(key)} ${key} ${property.dataType.type}`.toLowerCase().includes(needle)) : allProperties;
	const properties = matchedProperties.length ? matchedProperties : allProperties;
	const active = properties.some(([key]) => key === selected) ? selected : undefined;
	const focus = (index: number) => root.current?.querySelectorAll<HTMLElement>('[role="treeitem"]')[index]?.focus();
	const tabStop = focused === null || properties.some(([key]) => key === focused) ? focused : active ?? null;
	return <div className="gx-property-tree" role="tree" aria-label="Object properties" ref={root} onKeyDown={(event) => {
		if (event.altKey || event.ctrlKey || event.metaKey || isComposing(event)) return;
		const items = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="treeitem"]')];
		const index = items.indexOf(document.activeElement as HTMLElement);
		if (index < 0) return;
		if (event.key === "ArrowDown") { event.preventDefault(); focus(Math.min(items.length - 1, index + 1)); }
		if (event.key === "ArrowUp") { event.preventDefault(); focus(Math.max(0, index - 1)); }
		if (event.key === "Home") { event.preventDefault(); focus(0); }
		if (event.key === "End") { event.preventDefault(); focus(items.length - 1); }
		if (event.key === "ArrowLeft") { event.preventDefault(); if (index === 0) setExpanded(false); else focus(0); }
		if (event.key === "ArrowRight" && index === 0) { event.preventDefault(); if (expanded) focus(1); else setExpanded(true); }
		if (event.key.length === 1 && event.key.trim()) {
			const char = event.key.toLowerCase();
			const ordered = [...items.slice(index + 1), ...items.slice(0, index)];
			const hit = ordered.find((item) => (item.textContent ?? "").trim().toLowerCase().startsWith(char));
			if (hit) { event.preventDefault(); hit.focus(); }
		}
	}}>
		<div role="treeitem" aria-label="Object properties" aria-level={1} aria-expanded={properties.length ? expanded : undefined} aria-owns={expanded && properties.length ? groupId : undefined} tabIndex={!expanded || !properties.length || tabStop === null ? 0 : -1} onFocus={() => setFocused(null)} className="gx-property-root" onClick={() => properties.length && setExpanded(!expanded)} onKeyDown={(event) => {
			if (event.altKey || event.ctrlKey || event.metaKey || isComposing(event)) return;
			if (properties.length && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); setExpanded(!expanded); }
		}}>
			<span>Object properties</span>{properties.length > 0 && <IconFor name={expanded ? "chevron-down" : "chevron-right"} size={10} />}
		</div>
		{expanded && properties.length > 0 && <div role="group" id={groupId} className="gx-property-group">{properties.map(([key, property]) => {
			const label = property.displayName ?? humanize(key);
			const populated = objects?.filter((object) => object[key] !== null && object[key] !== undefined && object[key] !== "").length;
			const coverage = populated === undefined ? undefined : `${populated} of ${objects?.length} loaded objects have a value`;
			return <div key={key} role="treeitem" aria-level={2} aria-selected={active === key} aria-label={`${label}, ${property.dataType.type}`} aria-description={coverage} tabIndex={tabStop === key ? 0 : -1} onFocus={() => setFocused(key)} className={`gx-property-row${active === key ? " gx-property-selected" : ""}`} title={`${label} (${property.dataType.type})`} onClick={() => select(key)} onKeyDown={(event) => {
				if (event.altKey || event.ctrlKey || event.metaKey || isComposing(event)) return;
				if (event.key === "Enter" || event.key === " ") { event.preventDefault(); select(key); }
			}}>
				<IconFor name={propertyIcon(property.dataType.type)} size={10} /><span className="gx-property-label">{label}</span>{populated !== undefined && <><span className="gx-property-count" title={coverage}>{populated.toLocaleString()}</span><span className="gx-property-coverage" aria-hidden="true"><span style={{ width: `${objects?.length ? populated / objects.length * 100 : 0}%` }} /></span></>}
			</div>;
		})}</div>}
		{!properties.length && <p className="gx-xp-hint">No properties</p>}
	</div>;
};
