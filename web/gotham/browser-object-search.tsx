import { Button, InputGroup, Menu, MenuItem, Popover } from "@blueprintjs/core";
import { useEffect, useId, useRef, useState } from "react";
import { type Obj, type ObjectType, titleOf } from "./api";
import { queryBrowserObjects } from "./browser-object-query";
import { IconFor, visualOf } from "./ui";

export const BrowserObjectSearch = ({ onPick, onCancel }: { onPick: (object: Obj) => void; onCancel?: () => void }) => {
	const [request, setRequest] = useState({ query: "" });
	const { query } = request;
	const [hits, setHits] = useState<{ obj: Obj; type: ObjectType }[]>([]);
	const [index, setIndex] = useState(0);
	const [open, setOpen] = useState(false);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState("");
	const [partial, setPartial] = useState(false);
	const dismissed = useRef(false);
	const composing = useRef(false);
	const input = useRef<HTMLInputElement | null>(null);
	const id = useId();
	useEffect(() => {
		if (!open) return;
		document.getElementById(`${id}-${index}`)?.scrollIntoView({ block: "nearest" });
	}, [id, index, open]);
	useEffect(() => {
		const { query } = request;
		let active = true;
		dismissed.current = false;
		setHits([]);
		setIndex(0);
		setError("");
		setPartial(false);
		const searchable = query.trim().length >= 2;
		setLoading(searchable);
		if (!searchable) return;
		if (!dismissed.current) setOpen(true);
		const timer = setTimeout(() => {
			queryBrowserObjects(query).then((results) => {
				if (!active) return;
				setLoading(false);
				setHits(results.hits.slice(0, 12));
				setPartial(results.partial);
				if (!dismissed.current) setOpen(true);
			}).catch(() => {
				if (!active) return;
				setLoading(false);
				setError("Could not search objects. Try again.");
				if (!dismissed.current) setOpen(true);
			});
		}, 200);
		return () => { active = false; clearTimeout(timer); };
	}, [request]);
	const pick = (obj: Obj) => {
		setOpen(false);
		onPick(obj);
	};
	return (
		<Popover minimal placement="bottom-start" popoverClassName="gx-br-object-menu" isOpen={open && (hits.length > 0 || !!error || loading || query.trim().length >= 2)} autoFocus={false} enforceFocus={false} onInteraction={(value) => { dismissed.current = !value; setOpen(value); }} content={
			<Menu id={id} role="listbox" className="gx-search-menu">
				{loading && <MenuItem disabled text="Searching objects…" />}
				{error && <MenuItem disabled text={error} />}
				{partial && <MenuItem disabled text="Some object types could not be searched" />}
				{error && <li><Button small text="Retry" aria-disabled={loading} onClick={() => { if (loading) return; input.current?.focus(); setRequest({ query }); }} /></li>}
				{!loading && !error && hits.length === 0 && <MenuItem disabled text="No matching objects" />}
				{hits.map(({ obj, type }, i) => {
					const visual = visualOf(type.apiName, type);
					return <MenuItem id={`${id}-${i}`} key={`${obj.__apiName}:${obj.__primaryKey}`} role="option" active={i === index} aria-selected={i === index} icon={<IconFor name={visual.icon} color={visual.color} />} text={titleOf(obj, type)} htmlTitle={titleOf(obj, type)} labelElement={<span title={type.displayName}>{type.displayName}</span>} labelClassName="gx-br-object-type" onClick={() => pick(obj)} />;
				})}
			</Menu>
		}>
			<InputGroup inputRef={input} small autoFocus leftIcon="search" placeholder="Search objects to link" aria-label="Search objects to link" role="combobox" aria-autocomplete="list" aria-expanded={open && (hits.length > 0 || !!error || loading || query.trim().length >= 2)} aria-controls={id} aria-activedescendant={open && hits[index] ? `${id}-${index}` : undefined} value={query} onValueChange={(query) => setRequest({ query })} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} onKeyDown={(event) => {
				if (composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) { event.stopPropagation(); return; }
				if (event.key === " ") { event.stopPropagation(); return; }
				if (event.key === "Escape") {
					event.stopPropagation();
					if (!open) { onCancel?.(); return; }
					dismissed.current = true;
					setOpen(false);
					return;
				}
				if (event.key === "Enter" && !open) { event.preventDefault(); event.stopPropagation(); return; }
				if (event.key === "Enter" && error) {
					event.preventDefault();
					event.stopPropagation();
					if (!loading) setRequest({ query });
					return;
				}
				if (!hits.length) return;
				if (event.key === "ArrowDown" || event.key === "ArrowUp") {
					event.preventDefault();
					dismissed.current = false;
					setOpen(true);
					setIndex((current) => (current + (event.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length);
				}
				if (event.key === "Enter" && open && hits[index]) { event.preventDefault(); event.stopPropagation(); pick(hits[index].obj); }
			}} className="gx-object-search" />
		</Popover>
	);
};
