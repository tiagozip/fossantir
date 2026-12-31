import { Button, FormGroup, InputGroup, Menu, MenuItem, NonIdealState, Popover, Spinner } from "@blueprintjs/core";
import { XSmallIcon } from "@blueprintjs/icons/next";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { useSlideTriggerKeys } from "./slides-trigger-keys";
import { addRelatedItem, type RelatedItem, relatedItemHref, relationLabels, removeRelatedItem, type SlideRelation, type SlideTemplate } from "./slides-template";

const ResourceSearch = ({ relation, added, onPick }: { relation: SlideRelation; added: string[]; onPick: (item: RelatedItem) => void }) => {
	const [query, setQuery] = useState("");
	const [items, setItems] = useState<RelatedItem[]>();
	const [failure, setFailure] = useState("");
	const [attempt, setAttempt] = useState(0);
	const [active, setActive] = useState<number>();
	const listId = useId();
	const searchInput = useRef<HTMLInputElement>(null);
	const retryKeys = useSlideTriggerKeys();
	const armedPick = useRef<RelatedItem | undefined>(undefined);
	const activeId = active === undefined || !items?.[active] ? undefined : `${listId}-${active}`;
	const label = `Search ${relationLabels[relation].label.toLowerCase()}`;
	useEffect(() => {
		if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: "nearest" });
	}, [activeId]);
	useEffect(() => {
		const controller = new AbortController();
		setItems(undefined);
		setActive(undefined);
		setFailure("");
		const timer = setTimeout(async () => {
			try {
				const type = relationLabels[relation].type;
				const response = await fetch("/compass/api/search?limit=100", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ text: query.trim(), filter: { and: [...(type ? [{ type }] : []), { trashStatus: "NOT_TRASHED" }] } }),
					signal: controller.signal,
				});
				if (!response.ok) throw new Error("Could not search resources.");
				const results = await response.json() as { result: RelatedItem }[];
				if (!controller.signal.aborted) setItems(results.map((entry) => entry.result).filter((item) => !["folder", "project", "compass-folder", "compass-project"].includes(item.type)));
			} catch (error) {
				if (controller.signal.aborted) return;
				setFailure((error as Error).message);
				setItems([]);
			}
		}, 150);
		return () => { clearTimeout(timer); controller.abort(); };
	}, [query, relation, attempt]);
	const keyDown = (event: KeyboardEvent<HTMLInputElement>) => {
		if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
			armedPick.current = undefined;
			return;
		}
		if (!items?.length) return;
		if (event.key === "ArrowDown" || event.key === "ArrowUp") {
			event.preventDefault();
			const step = event.key === "ArrowDown" ? 1 : -1;
			setActive((index) => {
				let next = index ?? (step === 1 ? -1 : 0);
				for (let tries = 0; tries < items.length; tries++) {
					next = (next + step + items.length) % items.length;
					if (!added.includes(items[next].rid)) return next;
				}
				return index;
			});
			return;
		}
		if (event.key !== "Enter" || active === undefined) return;
		const item = items[active];
		if (!item || added.includes(item.rid)) return;
		event.preventDefault();
		if (!event.repeat) armedPick.current = item;
	};
	const keyUp = (event: KeyboardEvent<HTMLInputElement>) => {
		if (event.key !== "Enter") return;
		const item = armedPick.current;
		armedPick.current = undefined;
		if (!item || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || active === undefined || items?.[active] !== item) return;
		event.preventDefault();
		onPick(item);
	};
	return (
		<div className="gx-sl-picker">
			<InputGroup inputRef={searchInput} autoFocus leftIcon="search" placeholder={label} aria-label={label} role="combobox" aria-expanded={Boolean(items?.length)} aria-controls={items?.length ? listId : undefined} aria-activedescendant={activeId} value={query} onValueChange={(next) => { setItems(undefined); setActive(undefined); setQuery(next); }} onKeyDown={keyDown} onKeyUp={keyUp} onBlur={() => { armedPick.current = undefined; }} />
			{!items && <output aria-label={`Loading ${relationLabels[relation].label.toLowerCase()}`}><Spinner size={20} /></output>}
			{failure && (
				<div>
					<p role="alert">{failure}</p>
					<Button {...retryKeys} size="small" icon="refresh" text="Retry" onClick={() => { searchInput.current?.focus(); setAttempt((value) => value + 1); }} />
				</div>
			)}
			{items?.length === 0 && !failure && <NonIdealState icon="search" description="No resources found" />}
			{Boolean(items?.length) && <Menu id={listId} role="listbox" aria-label={label} onKeyDownCapture={(event) => {
				if (event.key !== "Enter" && event.key !== " ") return;
				if (!event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) return;
				event.preventDefault();
				event.stopPropagation();
			}} onKeyUpCapture={(event) => {
				if (event.key !== "Enter" && event.key !== " ") return;
				if (!event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) return;
				event.preventDefault();
				event.stopPropagation();
			}}>{items?.map((item, index) => <MenuItem key={item.rid} id={`${listId}-${index}`} roleStructure="none" role="option" active={active === index} aria-selected={active === index} aria-disabled={added.includes(item.rid) || undefined} disabled={added.includes(item.rid)} text={item.name} label={added.includes(item.rid) ? "Added" : item.type} onClick={() => { if (!added.includes(item.rid)) onPick(item); }} />)}</Menu>}
		</div>
	);
};

export const SlideRelatedFields = ({ template, onChange, onOpen }: { template?: SlideTemplate; onChange: (next: SlideTemplate) => void; onOpen?: (item: RelatedItem) => void }) => {
	const [picker, setPicker] = useState<SlideRelation>();
	const triggers = useRef<Partial<Record<SlideRelation, HTMLButtonElement | null>>>({});
	const triggerKeys = useSlideTriggerKeys();
	const armedRemove = useRef<HTMLButtonElement | null>(null);
	const pickerContent = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (!picker) return;
		const dismiss = (event: globalThis.KeyboardEvent) => {
			if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
			event.preventDefault();
			if (pickerContent.current?.contains(document.activeElement)) triggers.current[picker]?.focus();
			setPicker(undefined);
		};
		document.addEventListener("keydown", dismiss);
		return () => document.removeEventListener("keydown", dismiss);
	}, [picker]);
	const relations: SlideRelation[] = ["maps", "sheets", "products"];
	return (
		<div className="gx-sl-template-fields">
			{relations.map((relation) => {
				const config = relationLabels[relation];
				const items = template?.related?.[relation] ?? [];
				return (
					<FormGroup key={relation} label={config.label} helperText={`Attach any additional relevant ${relation === "products" ? "products (GRGs, PDFs, etc.)" : relation}`}>
						<div className="gx-sl-relations">
							{items.length === 0 && <span>None added.</span>}
							{items.map((item) => (
								<span className="bp6-tag" key={item.rid}>
									<span className="bp6-fill bp6-text-overflow-ellipsis"><a href={relatedItemHref(item)} title={item.name} onClick={(event) => { if (!onOpen || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); onOpen(item); }}>{item.name}</a></span>
									<button className="bp6-tag-remove" type="button" aria-label={`Remove ${item.name}`} onKeyDown={(event) => {
										if (event.key !== "Enter") return;
										event.preventDefault();
										if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) armedRemove.current = null;
										else if (!event.repeat) armedRemove.current = event.currentTarget;
									}} onKeyUp={(event) => {
										if (event.key !== "Enter" || armedRemove.current !== event.currentTarget) return;
										armedRemove.current = null;
										if (!event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) event.currentTarget.click();
									}} onBlur={() => { armedRemove.current = null; }} onClick={(event) => {
										if (document.activeElement === event.currentTarget) triggers.current[relation]?.focus();
										onChange(removeRelatedItem(template, relation, item.rid));
									}}><XSmallIcon size={16} /></button>
								</span>
							))}
						</div>
						<Popover isOpen={picker === relation} onInteraction={(open) => setPicker(open ? relation : undefined)} canEscapeKeyClose={false} autoFocus={false} enforceFocus={false} onClosed={() => { if (document.activeElement === document.body) triggers.current[relation]?.focus(); }} onOpening={(surface) => { surface.inert = false; }} onClosing={(surface) => { if (surface.contains(document.activeElement)) triggers.current[relation]?.focus(); surface.inert = true; }} placement="bottom-start" content={picker === relation ? <div ref={pickerContent}><ResourceSearch relation={relation} added={items.map((entry) => entry.rid)} onPick={(item) => { triggers.current[relation]?.focus(); onChange(addRelatedItem(template, relation, item)); setPicker(undefined); }} /></div> : <span />}>
							<Button ref={(button) => { triggers.current[relation] = button; }} {...triggerKeys} variant="minimal" size="small" icon="plus" text={config.action} />
						</Popover>
					</FormGroup>
				);
			})}
		</div>
	);
};
