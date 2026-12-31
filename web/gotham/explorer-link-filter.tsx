import { Button, Checkbox, Classes, Dialog, DialogBody, DialogFooter, HTMLSelect, InputGroup, NonIdealState, Spinner } from "@blueprintjs/core";
import { useEffect, useMemo, useState } from "react";
import { type LinkType, type Obj, type ObjectType, titleOf } from "./api";
import { explorerLoaders } from "./explorer-loaders";
import { cellText, linkMap } from "./explorer-path";

type Row = { key: string; title: string; count: number };

export const LinkFilterDialog = ({ from, objs, link, target, onApply, onClose }: { from: string; objs: Obj[]; link: LinkType; target?: ObjectType; onApply: (keys: string[], titles: string[], exclude: boolean, property?: { key: string; label: string }) => void; onClose: () => void }) => {
	const [map, setMap] = useState<Awaited<ReturnType<typeof linkMap>> | null>();
	const [property, setProperty] = useState("");
	const [attempt, setAttempt] = useState(0);
	const [selected, setSelected] = useState<string[]>([]);
	const [exclude, setExclude] = useState(false);
	const [query, setQuery] = useState("");
	useEffect(() => {
		if (attempt < 0) return;
		const controller = new AbortController();
		setMap(undefined);
		linkMap(from, objs, link.apiName, explorerLoaders, controller.signal)
			.then((loaded) => {
				if (!controller.signal.aborted) setMap(loaded);
			})
			.catch(() => {
				if (!controller.signal.aborted) setMap(null);
			});
		return () => controller.abort();
	}, [from, objs, link.apiName, attempt]);
	const rows = useMemo<Row[] | null | undefined>(() => {
		if (!map) return map;
		const counts = new Map<string, { title: string; sources: Set<string> }>();
		for (const [source, keys] of map.bySource) {
			for (const key of keys) {
				const object = map.targets.get(key) as Obj;
				const value = property ? cellText(object[property]) : key;
				const entry = counts.get(value) ?? { title: property ? value : titleOf(object, target), sources: new Set<string>() };
				entry.sources.add(source);
				counts.set(value, entry);
			}
		}
		return [...counts].map(([key, { title, sources }]) => ({ key, title, count: sources.size })).sort((a, b) => b.count - a.count || a.title.localeCompare(b.title));
	}, [map, property, target]);
	const propertyOptions = Object.entries(target?.properties ?? {}).map(([key, def]) => ({ value: key, label: def.displayName ?? key }));
	const shown = useMemo(() => (rows ?? []).filter((row) => row.title.toLowerCase().includes(query.trim().toLowerCase())), [rows, query]);
	const max = Math.max(1, ...(rows ?? []).map((row) => row.count));
	const toggle = (key: string) => setSelected((current) => (current.includes(key) ? current.filter((k) => k !== key) : [...current, key]));
	return (
		<Dialog isOpen className={`gx-xp-linkfilter ${Classes.DARK}`} title={`Filter by ${link.displayName}`} icon="filter" onClose={onClose}>
			<DialogBody>
				{propertyOptions.length > 0 && (
					<HTMLSelect
						aria-label="Filter on"
						value={property}
						onChange={(event) => {
							setProperty(event.currentTarget.value);
							setSelected([]);
						}}
						options={[{ value: "", label: `${link.displayName} objects` }, ...propertyOptions]}
					/>
				)}
				<InputGroup small leftIcon="search" placeholder={`Search ${link.displayName}`} aria-label={`Search ${link.displayName}`} value={query} onValueChange={setQuery} />
				{rows === undefined && <Spinner size={20} aria-label="Loading linked objects" />}
				{rows === null && <NonIdealState icon="error" title="Could not load linked objects" action={<Button text="Try again" onClick={() => setAttempt((n) => n + 1)} />} />}
				{rows && !rows.length && <NonIdealState icon="search" title="No linked objects" />}
				{rows && rows.length > 0 && (
					<fieldset className="gx-xp-linkfilter-rows" aria-label={`${link.displayName} values`}>
						{shown.map((row) => (
							<div key={row.key} className="gx-xp-linkfilter-row">
								<Checkbox checked={selected.includes(row.key)} label={row.title} onChange={() => toggle(row.key)} />
								<span className="gx-xp-linkfilter-bar" style={{ width: `${(row.count / max) * 100}%` }} />
								<span className="gx-xp-linkfilter-count">{row.count}</span>
							</div>
						))}
					</fieldset>
				)}
			</DialogBody>
			<DialogFooter
				actions={
					<>
						<HTMLSelect aria-label="Filter selected linked objects" value={exclude ? "exclude" : "keep"} onChange={(event) => setExclude(event.currentTarget.value === "exclude")} options={[{ value: "keep", label: "Keep selected" }, { value: "exclude", label: "Exclude selected" }]} />
						<Button text="Cancel" onClick={onClose} />
						<Button
							intent="primary"
							text="Apply filter"
							disabled={!selected.length}
							onClick={() => {
								const picked = (rows ?? []).filter((row) => selected.includes(row.key));
								onApply(
									picked.map((row) => row.key),
									picked.map((row) => row.title),
									exclude,
									property ? { key: property, label: propertyOptions.find((o) => o.value === property)?.label ?? property } : undefined,
								);
							}}
						/>
					</>
				}
			/>
		</Dialog>
	);
};
