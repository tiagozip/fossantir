import { Button, InputGroup, Menu, MenuItem, Popover, Spinner } from "@blueprintjs/core";
import { type KeyboardEvent, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type Obj, type ObjectType, searchAll, titleOf } from "./api";
import { IconFor, visualOf } from "./ui";

const availableMenuHeight = (field: DOMRect) =>
	Math.max(0, Math.min(360, innerHeight - 8, Math.max(field.top - 8, innerHeight - field.bottom - 8)));

export const ObjectSearch = ({ placeholder, onPick, menuClassName }: { placeholder: string; onPick: (o: Obj) => void; menuClassName?: string; showFeedback?: boolean }) => {
	const [search, setSearch] = useState({ query: "" });
	const { query } = search;
	const [hits, setHits] = useState<{ obj: Obj; type: ObjectType }[]>([]);
	const [status, setStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
	const [active, setActive] = useState(0);
	const [hasMenuSpace, setHasMenuSpace] = useState(true);
	const input = useRef<HTMLInputElement | null>(null);
	const previousMaxHeight = useRef("");
	const listId = useId();
	const generation = useRef(0);
	const dismiss = () => {
		generation.current++;
		setHits([]);
		setStatus("idle");
		setActive(0);
	};
	const changeQuery = (next: string) => {
		dismiss();
		if (next.trim().length >= 2) setStatus("loading");
		setSearch({ query: next });
	};
	useEffect(() => {
		const { query } = search;
		if (query.trim().length < 2) return;
		const request = generation.current;
		setStatus("loading");
		const timer = setTimeout(() => {
			searchAll(query, true).then((r) => {
				if (generation.current !== request) return;
				const next = r.slice(0, 12);
				setHits(next);
				setStatus("ready");
				setActive(0);
			}).catch(() => {
				if (generation.current !== request) return;
				setHits([]);
				setStatus("error");
			});
		}, 200);
		return () => {
			clearTimeout(timer);
			generation.current++;
		};
	}, [search]);
	useLayoutEffect(() => {
		const measure = () => {
			const field = input.current?.getBoundingClientRect();
			setHasMenuSpace(!field || availableMenuHeight(field) >= 38);
		};
		measure();
		addEventListener("resize", measure);
		addEventListener("scroll", measure, true);
		return () => {
			removeEventListener("resize", measure);
			removeEventListener("scroll", measure, true);
		};
	}, []);
	useLayoutEffect(() => {
		const option = document.getElementById(`${listId}-${active}`);
		const menu = option?.closest<HTMLElement>(".gx-search-menu");
		if (!option || !menu) return;
		if (option.offsetTop < menu.scrollTop) menu.scrollTop = option.offsetTop;
		else if (option.offsetTop + option.offsetHeight > menu.scrollTop + menu.clientHeight)
			menu.scrollTop = option.offsetTop + option.offsetHeight - menu.clientHeight + 1;
	}, [active, listId]);
	const customModifiers = useMemo(() => [{
		name: "searchAvailableHeight",
		enabled: true,
		phase: "beforeRead" as const,
		fn: ({ state }: { state: { elements: { popper: HTMLElement; reference: Element }; rects: { popper: { height: number } } } }) => {
			const menu = state.elements.popper.querySelector<HTMLElement>(".gx-search-menu");
			if (!menu) return;
			const field = state.elements.reference.getBoundingClientRect();
			const nextMaxHeight = `${availableMenuHeight(field)}px`;
			const resized = previousMaxHeight.current !== nextMaxHeight;
			previousMaxHeight.current = nextMaxHeight;
			menu.style.maxHeight = nextMaxHeight;
			state.rects.popper.height = state.elements.popper.offsetHeight;
			if (!resized) return;
			const option = menu.querySelector<HTMLElement>("[aria-selected=true]");
			if (!option) return;
			requestAnimationFrame(() => {
				if (option.offsetTop < menu.scrollTop) menu.scrollTop = option.offsetTop;
				else if (option.offsetTop + option.offsetHeight > menu.scrollTop + menu.clientHeight)
					menu.scrollTop = option.offsetTop + option.offsetHeight - menu.clientHeight + 1;
			});
		},
	}], []);
	const pick = (obj: Obj) => {
		onPick(obj);
		changeQuery("");
	};
	const menuOpen = hasMenuSpace && (hits.length > 0 || status === "loading" || status === "ready" || status === "error");
	const key = (event: KeyboardEvent<HTMLInputElement>) => {
		if (event.key === "Escape") {
			dismiss();
			return;
		}
		if (!hits.length || !hasMenuSpace) return;
		if (event.key === "ArrowDown" || event.key === "ArrowUp") {
			event.preventDefault();
			setActive((index) => (index + (event.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length);
			return;
		}
		if (event.key === "Enter") {
			const hit = hits[active];
			if (!hit) return;
			event.preventDefault();
			pick(hit.obj);
		}
	};
	return (
		<Popover
			minimal
			placement="bottom-start"
			portalClassName="gx-object-search-portal"
			modifiers={{
				flip: { options: { fallbackPlacements: ["top-start"] } },
				offset: { enabled: true, options: { offset: [0, 8] } },
				preventOverflow: { options: { altAxis: true, tether: false, padding: 4 } },
			}}
			modifiersCustom={customModifiers}
			isOpen={menuOpen}
			autoFocus={false}
			enforceFocus={false}
			onInteraction={(open) => {
				if (!open) dismiss();
			}}
			content={hits.length > 0 ? (
				<Menu className={`gx-search-menu${menuClassName ? ` ${menuClassName}` : ""}`} role="listbox" id={listId}>
					{hits.map(({ obj, type }, index) => (
						<MenuItem
							active={index === active}
							roleStructure="none"
							role="option"
							id={`${listId}-${index}`}
							aria-selected={index === active}
							key={`${obj.__apiName}:${obj.__primaryKey}`}
							icon={<IconFor name={visualOf(type?.apiName, type).icon} color={visualOf(type?.apiName, type).color} />}
							text={titleOf(obj, type)}
							label={type.displayName}
							onClick={() => pick(obj)}
						/>
					))}
				</Menu>
			) : (
				<div className={`gx-search-menu${menuClassName ? ` ${menuClassName}` : ""}`}>
					{status === "loading" && <output className="gx-search-state" aria-label="Searching objects"><Spinner size={16} /> <span>Searching objects</span></output>}
					{status === "ready" && <div className="gx-search-state">No matching objects</div>}
					{status === "error" && <div className="gx-search-state gx-search-error" role="alert"><span>Could not search objects</span><Button size="small" text="Retry" aria-label="Retry object search" onClick={() => { input.current?.focus(); changeQuery(query); }} /></div>}
				</div>
			)}
		>
			<InputGroup
				inputRef={input}
				small
				leftIcon="search"
				placeholder={placeholder}
				aria-label={placeholder}
				role="combobox"
				aria-expanded={menuOpen}
				aria-controls={hits.length > 0 && hasMenuSpace ? listId : undefined}
				aria-activedescendant={hits.length > 0 && hasMenuSpace ? `${listId}-${active}` : undefined}
				value={query}
				onValueChange={changeQuery}
				onFocus={() => {
					if (query.trim().length >= 2 && !hits.length) setSearch({ query });
				}}
				onBlur={() => {
					generation.current++;
					setStatus((current) => (current === "loading" ? "idle" : current));
				}}
				onKeyDown={key}
				className="gx-object-search"
			/>
		</Popover>
	);
};
