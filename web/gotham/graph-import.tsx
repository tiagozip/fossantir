import { Button, InputGroup, Popover, Spinner } from "@blueprintjs/core";
import { type DragEvent, useEffect, useRef, useState } from "react";
import { titleOf } from "./api";
import { finderPayload, type GraphImportPayload, searchGraphFinder } from "./graph-finder";
import "./graph-import.css";
import { fitBelowTrigger } from "./graph-popover-fit";
import { selectResult } from "./graph-result-selection";
import { PropertyList } from "./property-list";

export const graphImportType = "application/vnd.fossantir.graph-import";

type Results = Awaited<ReturnType<typeof searchGraphFinder>>;
const maxHeightModifier = fitBelowTrigger("--gg-import-max-height");

export const GraphImport = ({ disabled, onImport, onDragObjects }: { disabled: boolean; onImport: (payload: GraphImportPayload) => void; onDragObjects: (payload: GraphImportPayload) => void }) => {
	const [query, setQuery] = useState("");
	const [open, setOpen] = useState(false);
	const [results, setResults] = useState<Results>();
	const [pending, setPending] = useState(true);
	const [failed, setFailed] = useState(false);
	const [attempt, setAttempt] = useState(0);
	const [selection, setSelection] = useState<Set<number>>(new Set());
	const [preview, setPreview] = useState<number>();
	const anchor = useRef<number>(undefined);
	const input = useRef<HTMLInputElement>(null);
	const rows = useRef<HTMLFieldSetElement>(null);
	const picked = preview === undefined ? undefined : results?.[preview];

	useEffect(() => {
		if (!open) return;
		const popped = () => { setOpen(false); };
		window.addEventListener("popstate", popped);
		return () => window.removeEventListener("popstate", popped);
	}, [open]);

	useEffect(() => {
		if (disabled) {
			setOpen(false);
			return;
		}
		if (!open || query.trim().length < 2) return;
		const request = new AbortController();
		setPending(true);
		setResults(undefined);
		setSelection(new Set());
		setPreview(undefined);
		anchor.current = undefined;
		setFailed(false);
		const timer = setTimeout(() => {
			searchGraphFinder(query, undefined, request.signal, (partial) => {
				if (!request.signal.aborted) setResults(partial);
			}).then((hits) => {
				if (!request.signal.aborted) setResults(hits);
			}).catch(() => {
				if (!request.signal.aborted) setFailed(true);
			}).finally(() => {
				if (!request.signal.aborted) setPending(false);
			});
		}, attempt ? 0 : 200);
		return () => {
			clearTimeout(timer);
			request.abort();
		};
	}, [disabled, open, query, attempt]);

	const changeQuery = (text: string) => {
		setQuery(text);
		setAttempt(0);
		setPending(true);
		setResults(undefined);
		setFailed(false);
		setSelection(new Set());
		setPreview(undefined);
		anchor.current = undefined;
		setOpen(true);
	};

	const payloadFor = (indexes: ReadonlySet<number>) => finderPayload(results?.filter((_, i) => indexes.has(i)) ?? []);
	const hasImportable = payloadFor(selection).objects.length > 0;
	const dragFrom = (event: DragEvent, row: number) => {
		const indexes = selection.has(row) ? selection : new Set([row]);
		if (!payloadFor(indexes).objects.length) {
			event.preventDefault();
			return;
		}
		setSelection(indexes);
		setPreview(row);
		anchor.current = row;
		onDragObjects(payloadFor(indexes));
		event.dataTransfer.effectAllowed = "copy";
		event.dataTransfer.setData(graphImportType, "selected objects");
	};

	return (
		<Popover
			minimal
			placement="bottom-start"
			isOpen={!disabled && open && query.trim().length >= 2}
			autoFocus={false}
			enforceFocus={false}
			modifiers={{ preventOverflow: { options: { altAxis: true, tether: false, padding: 8 } } }}
			modifiersCustom={[maxHeightModifier]}
			onOpening={(surface) => { surface.inert = false; }}
			onClosing={(surface) => { surface.inert = true; }}
			onInteraction={(next) => {
				if (!next) setOpen(false);
			}}
			content={
				<section className="gg-import" aria-label="Object search results" onKeyDown={(event) => {
					if (event.key !== "Escape") return;
					event.preventDefault();
					event.stopPropagation();
					input.current?.focus();
					setOpen(false);
				}}>
					{!failed && pending && <output className="gg-import-loading"><Spinner size={14} /> {results?.length ? "Searching for more results…" : "Searching…"}</output>}
					{failed ? (
						<div>
							<output>Could not search for objects.</output>{" "}
							<Button
								size="small"
								text="Retry"
								onClick={() => {
									input.current?.focus();
									setAttempt((current) => current + 1);
								}}
							/>
						</div>
					) : !results?.length ? (!pending && <output>No matching objects.</output>) : (
						<>
							<fieldset
								ref={rows}
								className="gg-import-results"
								aria-label="Select objects to import"
								onKeyDown={(event) => {
									if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") {
										event.preventDefault();
										setSelection(new Set(results.map((_, i) => i)));
										return;
									}
									if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
									event.preventDefault();
									const buttons = [...(rows.current?.querySelectorAll('button') ?? [])];
									const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
									const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : event.key === 'ArrowDown' ? Math.min(buttons.length - 1, current + 1) : Math.max(0, current - 1);
									buttons[next]?.focus();
								}}
							>
								{results.map((hit, i) => (
									<Button
										key={hit.id}
										variant="minimal"
										active={selection.has(i)}
										aria-pressed={selection.has(i)}
										alignText="left"
										fill
										draggable={hit.kind === "object" || hit.payload.objects.length > 0}
										onDragStart={(event) => dragFrom(event, i)}
										onDragEnd={() => onDragObjects({ objects: [], links: [] })}
										onClick={(event) => {
											setSelection(selectResult(selection, i, anchor.current, event.ctrlKey || event.metaKey, event.shiftKey));
											if (!event.shiftKey || anchor.current === undefined) anchor.current = i;
											setPreview(i);
										}}
									>
										<span title={hit.kind === "object" ? titleOf(hit.obj, hit.type) : hit.label}>{hit.kind === "object" ? titleOf(hit.obj, hit.type) : hit.label}</span>{" "}
										<small title={hit.typeLabel}>{hit.typeLabel}</small>
									</Button>
								))}
							</fieldset>
							{picked && <section className="gg-import-preview" aria-label="Finder preview">{picked.kind === "object" ? <PropertyList obj={picked.obj} type={picked.type} /> : <><strong>{picked.label}</strong><p>{picked.typeLabel}</p><p>{picked.payload.objects.length} linked objects · {picked.payload.links.length} links</p></>}</section>}
							<div className="gg-import-actions">
								<span>{selection.size} selected</span>
								<Button
									intent="primary"
									size="small"
									disabled={!hasImportable}
									onClick={() => {
										onImport(payloadFor(selection));
										changeQuery("");
										input.current?.focus();
									}}
								>Import</Button>
							</div>
						</>
					)}
				</section>
			}
		>
			<InputGroup
				small
				disabled={disabled}
				leftIcon="search"
				placeholder="Find artifacts, objects and links…"
				aria-label="Find objects to add"
				className="gx-object-search"
				inputRef={input}
				value={query}
				onFocus={() => setOpen(true)}
				onClick={(event) => {
					event.stopPropagation();
					setOpen(true);
				}}
				onValueChange={changeQuery}
				onKeyDown={(event) => {
					if (event.key === "Enter" || event.key === " " || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
						event.stopPropagation();
						return;
					}
					if (event.key !== "ArrowDown" || query.trim().length < 2) return;
					if (!open) {
						event.preventDefault();
						setOpen(true);
						return;
					}
					const first = rows.current?.querySelector("button");
					if (!first) return;
					event.preventDefault();
					first.focus();
				}}
			/>
		</Popover>
	);
};
