import { Button, Checkbox, ContextMenu, HTMLTable, Icon, InputGroup, Menu, MenuDivider, MenuItem, NonIdealState, NumericInput, Popover, Spinner, Tab, Tabs, Tag } from "@blueprintjs/core";
import { ExplorerTooltip } from "./explorer-tooltip";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type LinkType, linkTypes, listObjects, type Obj, type ObjectType, objectTypes, type Saved, saved, titleOf } from "./api";
import { aggregates, type Aggregate, chartStatistic } from "./explorer-statistic";
import { explorationPathError, listSnapshotError } from "./explorer-list";
import { explorerLoaders } from "./explorer-loaders";
import { rememberExplorerPath } from "./explorer-history";
import { ExplorerSelection } from "./explorer-selection";
import { GroupedStats } from "./explorer-grouped-stats";
import { ChartValueFilter } from "./explorer-chart-filter";
import { ExplorerHome } from "./explorer-home";
import { KeywordStep } from "./explorer-keyword-step";
import { LinkFilterDialog } from "./explorer-link-filter";
import { ExplorerPropertyTree } from "./explorer-property-tree";
import { replaceExplorerRoute } from "./explorer-route";
import { cellText, decodePath, describeStep, encodePath, keywordMatch, multiSortRows, numericBuckets, type PathResult, removeStep, runPath, type Sort, type Step, typeAt, updateSorts } from "./explorer-path";
import { isPlainKeywordQuery, parseExplorerSyntax } from "./explorer-search-syntax";
import { propertyIcon } from "./explorer-icons";
import { useArtifactFile } from "./files";
import { moveMenuFocus, useMenuExit } from "./menu-exit";
import { Subscribe } from "./subscribe";
import { assetBase, readOnly } from "./public-mode";
import { formatValue, humanize, IconFor, navigate, sendTo, useArtifactTitle, useCommands, useMe, visualOf } from "./ui";

type Facet = { key: string; values: [string, number][] };
const explorationGlyphSha = "6077167f36d78b85f89c3daa5b85c19bb92b149b3573f4c602d8c7bebfc11ed2";
const explorationGlyph = readOnly ? `${assetBase}/glyphs/${explorationGlyphSha}.svg` : `/assets/content-addressable-storage/frontend/${explorationGlyphSha}.svg`;
const escapedPopoverTriggers = new WeakSet<HTMLButtonElement>();
const focusAfterPopoverEscape = (trigger: HTMLButtonElement | null | undefined) => {
	if (!trigger) return;
	trigger.focus();
	escapedPopoverTriggers.add(trigger);
};
const clearPopoverEscape = (event: React.SyntheticEvent<HTMLButtonElement>) => {
	escapedPopoverTriggers.delete(event.currentTarget);
};
const suppressPopoverActivation = (event: React.KeyboardEvent<HTMLButtonElement>, closing: boolean) => {
	if (event.key !== "Enter" && event.key !== " ") return;
	if (!escapedPopoverTriggers.delete(event.currentTarget) && !closing) return;
	event.preventDefault();
	event.stopPropagation();
};
const listOrders = ["Count descending", "Count ascending", "Value ascending", "Value descending"] as const;
type ListOrder = (typeof listOrders)[number];

const facetsOf = (objs: Obj[], type: ObjectType, keep: Set<string>) =>
	Object.entries(type.properties)
		.filter(([, def]) => ["string", "boolean", "date"].includes(def.dataType.type))
		.map(([key]) => {
			const counts = new Map<string, number>();
			for (const o of objs) {
				const v = formatValue(o[key]);
				counts.set(v, (counts.get(v) ?? 0) + 1);
			}
			return { key, values: [...counts.entries()].sort((a, b) => b[1] - a[1]) };
		})
		.filter((f) => keep.has(f.key) || (f.values.length > 1 && f.values.length < objs.length));

const facetFor = (objs: Obj[], key: string): Facet => {
	const counts = new Map<string, number>();
	for (const o of objs) {
		const v = formatValue(o[key]);
		counts.set(v, (counts.get(v) ?? 0) + 1);
	}
	return { key, values: [...counts.entries()].sort((a, b) => b[1] - a[1]) };
};

const readLayout = (key: string) => {
	try {
		const raw = JSON.parse(localStorage.getItem(key) ?? "null");
		return Array.isArray(raw) ? raw.filter((k): k is string => typeof k === "string") : undefined;
	} catch {
		return undefined;
	}
};

const numericKeysOf = (type: ObjectType) => Object.entries(type.properties).filter(([, def]) => ["integer", "double", "long", "float", "decimal"].includes(def.dataType.type)).map(([key]) => key);

const RangePopover = ({ label, active, onApply, onUnmountFocus }: { label: string; active?: Extract<Step, { kind: "range" }>; onApply: (min?: number, max?: number, maxExclusive?: boolean) => void; onUnmountFocus?: () => void }) => {
	const [open, setOpen] = useState(false);
	const [min, setMin] = useState("");
	const [max, setMax] = useState("");
	const trigger = useRef<HTMLButtonElement>(null);
	const closing = useRef(false);
	const restoreFocus = useRef(false);
	const unmountFocus = useRef(onUnmountFocus);
	unmountFocus.current = onUnmountFocus;
	useEffect(() => () => {
		if (!restoreFocus.current) return;
		if (document.activeElement === document.body || document.activeElement?.closest(".bp6-portal")) unmountFocus.current?.();
	}, []);
	const num = (v: string) => (v.trim() === "" || !Number.isFinite(Number(v)) ? undefined : Number(v));
	const lo = num(min);
	const hi = num(max);
	const invalid = (min.trim() !== "" && lo === undefined) || (max.trim() !== "" && hi === undefined) || (lo === undefined && hi === undefined) || (lo !== undefined && hi !== undefined && lo > hi);
	const submit = () => {
		if (!open || invalid) return;
		onApply(lo, hi, active?.maxExclusive && active.max === hi);
		restoreFocus.current = true;
		setOpen(false);
	};
	return (
		<Popover
			isOpen={open}
			shouldReturnFocusOnClose={false}
			enforceFocus={false}
			onClosing={(node) => { closing.current = true; node.inert = true; }}
			onOpening={(node) => { closing.current = false; node.inert = false; }}
			onInteraction={(next) => {
				if (next && !open) {
					restoreFocus.current = false;
					setMin(active?.min === undefined ? "" : String(active.min));
					setMax(active?.max === undefined ? "" : String(active.max));
				}
				setOpen(next);
			}}
			onClosed={(node) => {
				closing.current = false;
				if (restoreFocus.current && (document.activeElement === document.body || node.contains(document.activeElement))) trigger.current?.focus();
				restoreFocus.current = false;
			}}
			placement="bottom-end"
			modifiers={{ preventOverflow: { options: { altAxis: true, tether: false, padding: 8 } } }}
			content={
				<div className="gx-xp-range" onKeyDownCapture={(event) => {
					if (event.key === "Escape") {
						if (event.nativeEvent.isComposing || event.keyCode === 229) {
							event.stopPropagation();
							return;
						}
						event.preventDefault();
						event.stopPropagation();
						trigger.current?.focus();
						setOpen(false);
					}
					if (!open && event.key === "Tab") trigger.current?.focus();
				}}>
					<NumericInput size="small" fill placeholder="Min value" aria-label={`${label} min value`} value={min} onValueChange={(_, v) => setMin(v)} onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229) submit(); }} buttonPosition="none" />
					<NumericInput size="small" fill placeholder="Max value" aria-label={`${label} max value`} value={max} onValueChange={(_, v) => setMax(v)} onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229) submit(); }} buttonPosition="none" />
					<Button size="small" intent="primary" text="Apply filter" disabled={invalid} onClick={submit} />
				</div>
			}
		>
			<Button ref={trigger} size="small" variant="minimal" icon="filter" aria-label={`Filter ${label} by range`} onKeyDownCapture={(event) => suppressPopoverActivation(event, closing.current)} onClickCapture={(event) => { if (closing.current && event.detail === 0) { event.preventDefault(); event.stopPropagation(); } }} />
		</Popover>
	);
};

const resultPageSize = 300;

export const Explorer = () => {
	const params = new URLSearchParams(location.search);
	const [types, setTypes] = useState<ObjectType[]>([]);
	const [typeName, setTypeName] = useState(params.get("type") ?? "");
	const [path, setPath] = useState<Step[]>(decodePath(params.get("path")));
	const [result, setResult] = useState<PathResult>();
	const [resultError, setResultError] = useState(false);
	const [resultRetry, setResultRetry] = useState(0);
	const [linkResult, setLinkResult] = useState<{ type: string; attempt: number; data: LinkType[] | null }>();
	const [linkAttempt, setLinkAttempt] = useState(0);
	const [linkFilter, setLinkFilter] = useState<LinkType>();
	const [query, setQuery] = useState(params.get("q") ?? "");
	const [propertySelection, setPropertySelection] = useState<Record<string, string>>({});
	const filtersDisclosure = useRef<HTMLDetailsElement>(null);
	const [checked, setChecked] = useState<Set<string>>(new Set());
	const [previewKey, setPreviewKey] = useState<string>();
	const [previewOpen, setPreviewOpen] = useState(false);
	const [sorts, setSorts] = useState<NonNullable<Sort>[]>([]);
	const [tab, setTab] = useState<"table" | "charts">("table");
	const propertySearchRef = useRef<HTMLInputElement>(null);
	const resultsRef = useRef<HTMLElement>(null);
	const tableRef = useRef<HTMLDivElement>(null);
	const columnMenuExit = useMenuExit();
	const columnMenuClosing = useRef(new Set<string>());
	const columnMenuTriggers = useRef(new Map<string, HTMLButtonElement>());
	const columnContextTriggers = useRef(new Map<string, HTMLElement>());
	const columnMenuDismissTargets = useRef(new Map<string, HTMLElement>());
	const chartMenuClosing = useRef(new Set<string>());
	const chartMenuTriggers = useRef(new Map<string, HTMLElement>());
	const chartMenuDismissTargets = useRef(new Map<string, HTMLElement>());
	useEffect(() => {
		const switchColumnMenu = (event: MouseEvent) => {
			if (!(event.target instanceof Element) || !event.target.classList.contains("bp6-context-menu-backdrop")) return;
			if (!event.target.closest(".bp6-portal")?.querySelector(".gx-xp-column-context")) return;
			const table = tableRef.current;
			const { clientX, clientY, screenX, screenY } = event;
			const target = document.elementsFromPoint(clientX, clientY).find((element) => element.classList.contains("gx-xp-sort-target") && table?.contains(element));
			if (!target) return;
			event.preventDefault();
			requestAnimationFrame(() => {
				if (target.isConnected && table?.contains(target)) target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX, clientY, screenX, screenY }));
			});
		};
		document.addEventListener("contextmenu", switchColumnMenu, true);
		return () => document.removeEventListener("contextmenu", switchColumnMenu, true);
	}, []);
	useEffect(() => {
		const reopenFacetMenu = (event: globalThis.MouseEvent) => {
			if (!(event.target instanceof Element) || !event.target.classList.contains("bp6-context-menu-backdrop") || !event.target.closest(".bp6-portal")?.querySelector(".gx-explorer-facet-menu")) return;
			const row = document.elementsFromPoint(event.clientX, event.clientY).find((element) => element.matches(".gx-explorer .gx-facet-context .gx-hist-row"));
			if (!row) return;
			event.preventDefault();
			const { clientX, clientY, screenX, screenY } = event;
			requestAnimationFrame(() => {
				if (!row.isConnected) return;
				row.dispatchEvent(new globalThis.MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX, clientY, screenX, screenY }));
			});
		};
		document.addEventListener("contextmenu", reopenFacetMenu, true);
		return () => document.removeEventListener("contextmenu", reopenFacetMenu, true);
	}, []);
	const [file, setFile] = useState<Saved>();
	const fileRef = useRef<Saved>();
	fileRef.current = file;
	const [failedFile, setFailedFile] = useState<string>();
	const fileRetryRef = useRef<HTMLButtonElement>(null);
	const fileRetryFocus = useRef(false);
	const requestedFile = params.get("exploration");
	const [saving, setSaving] = useState(false);
	const [openable, setOpenable] = useState<Saved[]>();
	const [openError, setOpenError] = useState(false);
	const [openQuery, setOpenQuery] = useState("");
	const [openOwner, setOpenOwner] = useState<"all" | "mine" | "favorites">("all");
	const [starred, setStarred] = useState<string[]>([]);
	const me = useMe();
	const [opening, setOpening] = useState(false);
	const openRequest = useRef(0);
	const openMenuRef = useRef<HTMLUListElement>(null);
	const openTrigger = useRef<HTMLButtonElement>(null);
	const openFocusTarget = useRef<HTMLElement>();
	const openFocusAtClose = useRef<Element | null>();
	const openClosing = useRef(false);
	const loadOpenable = () => {
		const request = ++openRequest.current;
		setOpenable(undefined);
		setOpenError(false);
		saved
			.list("explorations")
			.then((items) => {
				if (openRequest.current !== request) return;
				setOpenable(items);
			})
			.catch(() => {
				if (openRequest.current !== request) return;
				setOpenError(true);
			});
	};
	const [saveName, setSaveName] = useState("");
	const [saveBusy, setSaveBusy] = useState(false);
	const [saveError, setSaveError] = useState("");
	const saveLock = useRef(false);
	const saveInput = useRef<HTMLInputElement>(null);
	const saveTrigger = useRef<HTMLButtonElement>(null);
	const saveClosing = useRef(false);
	const saveDismissTarget = useRef<HTMLElement>();
	const restoreSaveFocus = useRef(false);
	const explorationEpoch = useRef(0);
	const [counts, setCounts] = useState<Record<string, number>>({});
	const [ready, setReady] = useState(false);
	const [typesError, setTypesError] = useState(false);
	const [typesRetry, setTypesRetry] = useState(0);
	const typesRetryRef = useRef<HTMLButtonElement>(null);
	const refocusAfterTypesRetry = useRef(false);
	const typesFocusTimer = useRef<ReturnType<typeof setTimeout>>();
	useEffect(() => () => clearTimeout(typesFocusTimer.current), []);

	useEffect(() => {
		const sync = () => {
			explorationEpoch.current++;
			openClosing.current = false;
			setOpening(false);
			fileRetryFocus.current = false;
			setFailedFile(undefined);
			setSaving(false);
			const next = new URLSearchParams(location.search);
			setDone([]);
			setUndone([]);
			const rid = next.get("exploration");
			const saved = fileRef.current;
			const sameFile = rid && saved?.id === rid;
			setTypeName(next.get("type") ?? (sameFile ? String(saved.objectType ?? "") : ""));
			setPath(next.has("path") ? decodePath(next.get("path")) : sameFile ? decodePath(JSON.stringify(saved.path ?? [])) : []);
			setQuery(next.get("q") ?? "");
			if (!rid) setFile(undefined);
		};
		addEventListener("popstate", sync);
		return () => removeEventListener("popstate", sync);
	}, []);

	useEffect(() => {
		let live = true;
		setReady(false);
		if (typesRetry > 0) setTypesError(false);
		objectTypes().then(async (all) => {
			const sized = await Promise.all(all.map((t) => listObjects(t.apiName, 1).then((r) => [t.apiName, Number(r.totalCount ?? 0)] as const)));
			if (!live) return;
			setTypes(all);
			setCounts(Object.fromEntries(sized));
		})
			.catch(() => { if (live) setTypesError(true); })
			.finally(() => { if (live) setReady(true); });
		return () => { live = false; };
	}, [typesRetry]);

	useEffect(() => {
		if (!refocusAfterTypesRetry.current || !ready) return;
		clearTimeout(typesFocusTimer.current);
		const destination = () => typesError ? typesRetryRef.current : typeName ? resultsRef.current : document.querySelector<HTMLInputElement>(".gx-oe-input input");
		const restore = () => {
			if (!refocusAfterTypesRetry.current) return;
			if (document.activeElement !== document.body && document.activeElement !== typesRetryRef.current) {
				refocusAfterTypesRetry.current = false;
				return;
			}
			const next = destination();
			if (next) {
				next.focus();
				refocusAfterTypesRetry.current = false;
			}
		};
		typesFocusTimer.current = setTimeout(restore, 0);
		return () => clearTimeout(typesFocusTimer.current);
	}, [ready, typeName, typesError]);

	const listKeys = useMemo(() => (file?.mode === "list" && Array.isArray(file.objects) ? new Set((file.objects as unknown[]).filter((v): v is string => typeof v === "string")) : undefined), [file?.mode, file?.objects]);
	const walk = useCallback((start: string, steps: Step[]) => {
		if (!start) return;
		const controller = new AbortController();
		setResult(undefined);
		setResultError(false);
		setChecked(new Set());
		setPreviewKey(undefined);
		setPreviewOpen(false);
		runPath(start, steps, explorerLoaders, listKeys, controller.signal)
			.then((r) => !controller.signal.aborted && setResult(r))
			.catch(() => !controller.signal.aborted && setResultError(true));
		return () => controller.abort();
	}, [listKeys]);

	useEffect(() => {
		if (resultRetry > 0) setResultError(false);
		return walk(typeName, path);
	}, [typeName, path, walk, resultRetry]);

	const [undone, setUndone] = useState<Step[][]>([]);
	const [done, setDone] = useState<Step[][]>([]);
	const undoRef = useRef<HTMLButtonElement>(null);
	const redoRef = useRef<HTMLButtonElement>(null);
	const pendingHistoryFocus = useRef<"undo" | "redo">();
	useEffect(() => {
		const target = pendingHistoryFocus.current;
		if (!target) return;
		pendingHistoryFocus.current = undefined;
		if (document.activeElement !== document.body) return;
		(target === "redo" ? redoRef.current : undoRef.current)?.focus();
	});

	const commit = (steps: Step[], draft = query) => {
		if (saveLock.current) {
			explorationEpoch.current++;
			setSaving(false);
		}
		setPath(steps);
		const next = new URLSearchParams({ type: typeName });
		if (steps.length || (Array.isArray(file?.path) && file.path.length)) next.set("path", encodePath(steps) || "[]");
		if (draft) next.set("q", draft);
		if (file) next.set("exploration", file.id);
		replaceExplorerRoute(`/workspace/objectExplorer?${next}`);
	};

	const apply = (steps: Step[], draft = query) => {
		setDone((d) => rememberExplorerPath(d, path));
		setUndone([]);
		commit(steps, draft);
	};

	const undo = () => {
		const previous = done[done.length - 1];
		if (!previous) return;
		if (done.length === 1 && document.activeElement === undoRef.current) pendingHistoryFocus.current = "redo";
		setDone(done.slice(0, -1));
		setUndone((u) => [...u, path]);
		commit(previous);
	};

	const redo = () => {
		const next = undone[undone.length - 1];
		if (!next) return;
		if (undone.length === 1 && document.activeElement === redoRef.current) pendingHistoryFocus.current = "undo";
		setUndone(undone.slice(0, -1));
		setDone((d) => rememberExplorerPath(d, path));
		commit(next);
	};

	const openType = (name: string) => {
		explorationEpoch.current++;
		openClosing.current = false;
		setOpening(false);
		setSaving(false);
		setPath([]);
		setDone([]);
		setUndone([]);
		setFile(undefined);
		setTypeName(name);
		setQuery("");
		setSorts([]);
		replaceExplorerRoute(`/workspace/objectExplorer?type=${encodeURIComponent(name)}`);
	};
	useCommands({ new: () => { if (typeName) openType(typeName); }, save: () => { if (typeName && saveTrigger.current) { restoreSaveFocus.current = false; setSaving(true); } } });

	const renameSeq = useRef(0);
	const wasSaving = useRef(false);
	const saveNameRef = useRef(saveName);
	saveNameRef.current = saveName;
	const queryRef = useRef(query);
	queryRef.current = query;
	const { reload: reloadExploration } = useArtifactFile(
		"explorations",
		file?.id,
		(item) => {
			explorationEpoch.current++;
			openClosing.current = false;
			setOpening(false);
			setSaving(false);
			setFailedFile(undefined);
			setFile(item);
			const route = new URLSearchParams(location.search);
			const type = typeof item.objectType === "string" ? item.objectType : "";
			const path = route.get("path") ?? JSON.stringify(item.path ?? []);
			setQuery(route.get("q") ?? "");
			setTypeName(type);
			setPath(decodePath(path));
			setDone([]);
			setUndone([]);
		},
		(name) => {
			renameSeq.current++;
			setFile((f) => (f ? { ...f, title: name } : f));
		},
		() => setFailedFile(new URLSearchParams(location.search).get("exploration") ?? undefined),
	);

	useEffect(() => {
		if (!fileRetryFocus.current) return;
		const timer = setTimeout(() => {
			if (document.activeElement !== document.body && document.activeElement !== fileRetryRef.current) {
				fileRetryFocus.current = false;
				return;
			}
			if (failedFile) {
				fileRetryRef.current?.focus();
				fileRetryFocus.current = false;
				return;
			}
			if (requestedFile && file?.id === requestedFile && resultsRef.current) {
				resultsRef.current.focus();
				fileRetryFocus.current = false;
			}
		}, 0);
		return () => clearTimeout(timer);
	}, [failedFile, requestedFile, file?.id]);

	const save = async (mode: "exploration" | "list" = file?.mode === "list" ? "list" : "exploration") => {
		const title = saveName.trim();
		if (!saving || saveClosing.current || !title || saveLock.current || (mode === "list" && !objs)) return;
		const objects = mode === "list" ? (previewSelection.length ? previewSelection : filtered).map((o) => String(o.__primaryKey)) : undefined;
		const message = objects ? listSnapshotError(objects) : explorationPathError(path.length);
		if (message) {
			setSaveError(message);
			return;
		}
		saveLock.current = true;
		const epoch = explorationEpoch.current;
		const renamedBefore = renameSeq.current;
		const updating = file && file.mode === mode ? file.id : undefined;
		saveInput.current?.focus();
		setSaveBusy(true);
		setSaveError("");
		try {
			const body = { title, objectType: mode === "list" ? currentName : typeName, path: mode === "list" ? [] : path, mode, ...(objects ? { objects } : {}) };
			const next = updating ? await saved.update("explorations", updating, body) : await saved.create("explorations", body);
			if (epoch !== explorationEpoch.current) return;
			const latestTitle = updating && renamedBefore !== renameSeq.current && fileRef.current?.id === next.id && typeof fileRef.current.title === "string" ? fileRef.current.title : undefined;
			setFile(latestTitle === undefined ? next : { ...next, title: latestTitle });
			if (mode === "list") {
				setTypeName(currentName);
				setPath([]);
				setQuery("");
				setDone([]);
				setUndone([]);
				const nextParams = new URLSearchParams({ type: currentName, exploration: next.id });
				replaceExplorerRoute(`/workspace/objectExplorer?${nextParams}`);
			} else if (!updating) {
				const nextParams = new URLSearchParams({ type: typeName });
				if (path.length) nextParams.set("path", encodePath(path));
				if (queryRef.current) nextParams.set("q", queryRef.current);
				nextParams.set("exploration", next.id);
				replaceExplorerRoute(`/workspace/objectExplorer?${nextParams}`);
			}
			if (saveNameRef.current.trim() === title) {
				restoreSaveFocus.current = saveInput.current === document.activeElement;
				setSaving(false);
			}
		} catch {
			if (epoch === explorationEpoch.current) setSaveError("Could not save. Try again.");
		} finally {
			saveLock.current = false;
			setSaveBusy(false);
		}
	};

	useEffect(() => {
		if (saving && !wasSaving.current) {
			setSaveName(typeof file?.title === "string" ? file.title : "");
			setSaveError("");
		}
		wasSaving.current = saving;
	}, [saving, file]);

	const currentName = typeAt(typeName, path);
	const links = linkResult?.type === currentName && linkResult.attempt === linkAttempt ? linkResult.data : undefined;
	useEffect(() => {
		if (!currentName) return;
		let live = true;
		linkTypes(currentName, true)
			.catch(() => null)
			.then((data) => {
				if (!live) return;
				setLinkResult({ type: currentName, attempt: linkAttempt, data });
			});
		return () => {
			live = false;
		};
	}, [currentName, linkAttempt]);
	const type = types.find((t) => t.apiName === currentName);
	const startType = types.find((t) => t.apiName === typeName);
	const sourceText = listKeys ? `Source: ${String(file?.title ?? "Saved list")}` : `Source: all ${startType?.pluralDisplayName ?? startType?.displayName ?? "objects"}`;
	useArtifactTitle(type?.pluralDisplayName ?? type?.displayName ?? "Object Explorer");

	const objs = result?.type === currentName ? result.objs : undefined;
	const needle = query.trim().toLowerCase();
	const parsedQuery = useMemo(() => parseExplorerSyntax(query), [query]);
	const onlyStep = path.length === 1 ? path[0] : undefined;
	const rawWatch = listKeys ? "" : path.length === 0 ? query.trim() : !needle && onlyStep?.kind === "keyword" && !onlyStep.not && !onlyStep.prefix && !onlyStep.exact && !onlyStep.more?.length ? onlyStep.text.trim() : "";
	const watchQuery = isPlainKeywordQuery(rawWatch) ? rawWatch.toLowerCase() : "";
	const filtered = useMemo(() => (objs ?? []).filter((o) => parsedQuery.empty || keywordMatch(o, query, parsedQuery)), [objs, parsedQuery, query]);
	const labelFor = (t: ObjectType | undefined, key: string) => t?.properties[key]?.displayName ?? humanize(key);
	const label = (key: string) => labelFor(type, key);
	const propertyHead = (key: string) => (
		<span className="gx-xp-prop" title={label(key)}>
			<span className="gx-explorer-property-icon">
				<IconFor name={propertyIcon(type?.properties[key]?.dataType.type ?? "string")} size={12} />
			</span>
			{label(key)}
		</span>
	);
	const tailStart = path.reduce((at, s, i) => (s.kind === "link" ? i + 1 : at), 0);
	const tail = useMemo(() => path.slice(tailStart), [path, tailStart]);
	const pickedKeys = useMemo(() => new Set(tail.flatMap((s) => (s.kind === "values" && !s.exclude ? [s.key] : []))), [tail]);
	const selectedProperty = propertySelection[currentName] ?? tail.findLast((step) => step.kind === "values" || step.kind === "range")?.key;
	const valueHints = useMemo(() => {
		if (!type || needle.length < 2) return [];
		const out: { key: string; value: string }[] = [];
		const seen = new Set<string>();
		for (const [key, def] of Object.entries(type.properties)) {
			if (def.dataType.type !== "string") continue;
			for (const o of objs ?? []) {
				const value = o[key];
				if (typeof value !== "string" || !value.toLowerCase().includes(needle) || seen.has(`${key}\u0000${value}`)) continue;
				seen.add(`${key}\u0000${value}`);
				out.push({ key, value });
				if (out.length >= 5) return out;
			}
		}
		return out;
	}, [type, objs, needle]);
	const facets: Facet[] = useMemo(() => (type ? facetsOf(filtered, type, pickedKeys) : []), [filtered, type, pickedKeys]);
	const allKeys = type ? Object.keys(type.properties) : [];
	const columnStore = `gotham.explorer.columns.${currentName}`;
	const [columnMap, setColumnMap] = useState<Record<string, string[]>>({});
	const [wrapMap, setWrapMap] = useState<Record<string, boolean>>({});
	const wrapStore = `gotham.explorer.wrap.${currentName}`;
	const wrap = wrapMap[currentName] ?? localStorage.getItem(wrapStore) === "true";
	const toggleWrap = () => {
		setWrapMap((current) => ({ ...current, [currentName]: !wrap }));
		localStorage.setItem(wrapStore, String(!wrap));
	};
	const [columnQuery, setColumnQuery] = useState("");
	const draggedColumn = useRef<string | undefined>(undefined);
	const widthStore = `gotham.explorer.widths.${currentName}`;
	const [widthMap, setWidthMap] = useState<Record<string, Record<string, number>>>({});
	const freezeStore = `gotham.explorer.freeze.${currentName}`;
	const [freezeMap, setFreezeMap] = useState<Record<string, number>>({});
	const storedFreeze = Number(localStorage.getItem(freezeStore));
	const freeze = freezeMap[currentName] ?? (Number.isInteger(storedFreeze) && storedFreeze > 0 ? storedFreeze : 0);
	const setFreeze = (count: number) => {
		setFreezeMap((current) => ({ ...current, [currentName]: count }));
		localStorage.setItem(freezeStore, String(count));
	};
	const [columnOffsets, setColumnOffsets] = useState<number[]>([]);
	const widths = useMemo(() => {
		try {
			const stored = JSON.parse(localStorage.getItem(widthStore) ?? "{}");
			return Object.fromEntries(Object.entries(stored ?? {}).filter(([, value]) => typeof value === "number" && value >= 96 && value <= 1200)) as Record<string, number>;
		} catch {
			return {};
		}
	}, [widthStore]);
	const columnWidths = widthMap[currentName] ?? widths;
	const resizeStart = useRef<{ x: number; width: number } | undefined>(undefined);
	const [sizing, setSizing] = useState<{ key: string; width: number }>();
	const widthOf = (key: string) => sizing?.key === key ? sizing.width : columnWidths[key];
	const boundedWidth = (width: number) => Math.min(1200, Math.max(96, Math.round(width)));
	const resizeColumn = (key: string, width: number) => {
		const next = { ...columnWidths, [key]: boundedWidth(width) };
		setWidthMap((current) => ({ ...current, [currentName]: next }));
		localStorage.setItem(widthStore, JSON.stringify(next));
	};
	const columnStyle = (key: string) => {
		const width = widthOf(key);
		return width === undefined ? undefined : { width, minWidth: width, maxWidth: width };
	};
	const columns = (columnMap[currentName] ?? readLayout(columnStore) ?? allKeys.slice(0, 8)).filter((k) => allKeys.includes(k));
	const setColumns = (keys: string[]) => {
		requestAnimationFrame(() => {
			for (const closing of columnMenuClosing.current) {
				if (closing !== "__title" && !keys.includes(closing)) columnMenuClosing.current.delete(closing);
			}
		});
		setColumnMap((m) => ({ ...m, [currentName]: keys }));
		localStorage.setItem(columnStore, JSON.stringify(keys));
		setSorts((current) => {
			const remaining = current.filter((sort) => sort.key === "__title" || keys.includes(sort.key));
			return remaining.length === current.length ? current : remaining;
		});
	};
	const [headerRow, setHeaderRow] = useState<HTMLTableRowElement | null>(null);
	const [fittingFreeze, setFittingFreeze] = useState(0);
	useLayoutEffect(() => {
		if (!headerRow || !freeze) return;
		const update = () => {
			let left = 0;
			const widths = Array.from(headerRow.children, (cell) => {
				const width = cell.getBoundingClientRect().width;
				const offset = left;
				left += width;
				return { offset, width };
			});
			const available = Math.max(0, (tableRef.current?.getBoundingClientRect().width ?? 0) - 96);
			const fitting = widths.slice(0, freeze).filter(({ offset, width }) => offset + width <= available).length;
			setFittingFreeze(fitting);
			const offsets = widths.map(({ offset }) => offset);
			setColumnOffsets((previous) => (previous.length === offsets.length && previous.every((offset, index) => offset === offsets[index]) ? previous : offsets));
		};
		const resize = new ResizeObserver(update);
		const observeCells = () => {
			resize.disconnect();
			for (const cell of headerRow.children) resize.observe(cell);
			if (tableRef.current) resize.observe(tableRef.current);
			update();
		};
		const mutate = new MutationObserver(observeCells);
		mutate.observe(headerRow, { childList: true });
		observeCells();
		return () => {
			mutate.disconnect();
			resize.disconnect();
		};
	}, [headerRow, freeze]);
	const effectiveFreeze = Math.min(freeze, fittingFreeze);
	const frozenStyle = (index: number, header: boolean) => index < effectiveFreeze && columnOffsets[index] !== undefined
		? { position: "sticky" as const, left: columnOffsets[index], zIndex: header ? 3 : 1 }
		: undefined;
	const moveColumn = (key: string, target: string, drop = false) => {
		const from = columns.indexOf(key);
		const to = columns.indexOf(target);
		if (from < 0 || to < 0 || from === to) return;
		const next = columns.filter((column) => column !== key);
		next.splice(drop && from < to ? to - 1 : to, 0, key);
		setColumns(next);
	};
	const rows = useMemo(() => multiSortRows(filtered, sorts, (o) => titleOf(o, type)), [filtered, sorts, type]);
	const [rowPage, setRowPage] = useState<{ rows: Obj[]; limit: number }>();
	const rowLimit = rowPage?.rows === rows ? rowPage.limit : resultPageSize;
	const visibleRows = rows.slice(0, rowLimit);
	const visibleSelected = visibleRows.filter((o) => checked.has(String(o.__primaryKey))).length;
	const previewSelection = multiSortRows((objs ?? []).filter((o) => checked.has(String(o.__primaryKey))), sorts, (o) => titleOf(o, type));
	const previewObject = previewSelection.find((o) => String(o.__primaryKey) === previewKey) ?? previewSelection[0];
	const selectObject = (pk: string) => {
		setChecked((current) => {
			const next = new Set(current);
			next.has(pk) ? next.delete(pk) : next.add(pk);
			return next;
		});
		if (!checked.has(pk)) {
			setPreviewKey(pk);
			setPreviewOpen(true);
		}
	};
	const activeValues = (key: string) => tail.flatMap((s) => (s.kind === "values" && s.key === key && !s.exclude ? s.values : []));

	const activeRange = (key: string) => tail.find((s): s is Extract<Step, { kind: "range" }> => s.kind === "range" && s.key === key);
	const numericKeys = type ? numericKeysOf(type).filter((k) => Boolean(activeRange(k)) || numericBuckets(filtered, k).length > 1) : [];
	const setRange = (key: string, min?: number, max?: number, maxExclusive?: boolean) => {
		const rest = path.filter((s, i) => i < tailStart || !(s.kind === "range" && s.key === key));
		apply([...rest, { kind: "range", key, min, max, ...(maxExclusive ? { maxExclusive: true } : {}) }]);
	};

	const chartGrip = (key: string) => ({ draggable: true, onDragStart: (event: React.DragEvent) => {
		if (event.target instanceof Element && event.target.closest("button,input")) { event.preventDefault(); return; }
		setDragging(key);
	}, onDragEnd: () => setDragging(undefined) });
	const numericChart = (key: string, movable = false) => {
		const buckets = numericBuckets(filtered, key);
		const max = Math.max(1, ...buckets.map((b) => b.count));
		const active = activeRange(key);
		return (
			<div key={key} className="gx-facet gx-xp-numeric">
				<div className="gx-section-title" {...(movable ? chartGrip(key) : {})}>
					{propertyHead(key)}
					<span className="gx-xp-actions">
						{active ? <Button size="small" variant="minimal" text="Clear" onClick={() => {
							propertySearchRef.current?.focus();
							apply(path.filter((s) => s !== active));
						}} /> : null}
						<RangePopover label={label(key)} active={active} onApply={(lo, hi, exclusive) => setRange(key, lo, hi, exclusive)} onUnmountFocus={movable ? () => (propertySearchRef.current ?? resultsRef.current)?.focus() : undefined} />
					</span>
				</div>
				{buckets.map((b) => {
					const picked = active?.min === b.from && active.max === b.to && Boolean(active.maxExclusive);
					return (
						<Button variant="minimal" key={b.from} aria-pressed={picked} className={`gx-hist-row${picked ? " gx-active" : ""}`} onClick={(event) => { if (event.currentTarget === document.activeElement) (propertySearchRef.current ?? resultsRef.current)?.focus(); setRange(key, b.from, b.to, true); }}>
							<span className="gx-hist-label" title={`${b.from} to ${b.to}`}>{`${b.from} to ${b.to}`}</span>
							<span className="gx-hist-track">
								<span style={{ width: `${(b.count / max) * 100}%` }} />
							</span>
							<span className="gx-count">{b.count}</span>
						</Button>
					);
				})}
			</div>
		);
	};

	const chartStore = `gotham.explorer.charts.${currentName}`;
	const chartWidthStore = `gotham.explorer.chartWidths.${currentName}`;
	const [layout, setLayout] = useState<Record<string, string[]>>({});
	const [wideLayout, setWideLayout] = useState<Record<string, string[]>>({});
	const [dragging, setDragging] = useState<string>();
	const [addQuery, setAddQuery] = useState("");
	const addChartClosing = useRef(false);
	const addChartDismissTarget = useRef<HTMLElement>();
	const addChartTrigger = useRef<HTMLButtonElement>(null);
	const [expandedCharts, setExpandedCharts] = useState<Set<string>>(new Set());
	const [statistics, setStatistics] = useState<Record<string, Aggregate | { group: string } | undefined>>({});
	const [listOrder, setListOrder] = useState<Record<string, ListOrder>>({});
	const statisticKey = (key: string) => JSON.stringify([currentName, key]);
	const configureStatistic = (key: string, operation?: Aggregate | { group: string }) => setStatistics((previous) => ({ ...previous, [statisticKey(key)]: operation }));
	const defaultKeys = [...new Set([...facets.map((f) => f.key), ...numericKeys, ...allKeys.filter((key) => statistics[statisticKey(key)])])];
	const stored = layout[currentName] ?? readLayout(chartStore);
	const chartKeys = (stored ?? defaultKeys).filter((k) => allKeys.includes(k));
	const wideKeys = new Set((wideLayout[currentName] ?? readLayout(chartWidthStore) ?? []).filter((k) => chartKeys.includes(k)));
	const resizeChart = (key: string, wide: boolean) => {
		const next = wide ? [...new Set([...wideKeys, key])] : [...wideKeys].filter((k) => k !== key);
		setWideLayout((current) => ({ ...current, [currentName]: next }));
		localStorage.setItem(chartWidthStore, JSON.stringify(next));
	};
	const chartResize = useRef<{ x: number; pointer: number }>();
	useEffect(() => {
		const cancelResize = (event: KeyboardEvent) => {
			if (event.isComposing || event.keyCode === 229 || event.key !== "Escape" || (!chartResize.current && !resizeStart.current)) return;
			chartResize.current = undefined;
			resizeStart.current = undefined;
			setSizing(undefined);
			event.preventDefault();
			event.stopPropagation();
		};
		window.addEventListener("keydown", cancelResize, true);
		return () => window.removeEventListener("keydown", cancelResize, true);
	}, []);
	const setCharts = (keys: string[]) => {
		setLayout((l) => ({ ...l, [currentName]: keys }));
		localStorage.setItem(chartStore, JSON.stringify(keys));
	};
	const moveChart = (from: string, to: string) => {
		setDragging(undefined);
		const index = chartKeys.indexOf(to);
		if (index < 0 || from === to || !chartKeys.includes(from)) return;
		const rest = chartKeys.filter((k) => k !== from);
		rest.splice(index, 0, from);
		setCharts(rest);
	};
	const pendingChartFocus = useRef<{ key: string; dir: -1 | 1 }>();
	useEffect(() => {
		const pending = pendingChartFocus.current;
		if (!pending) return;
		pendingChartFocus.current = undefined;
		if (document.activeElement !== document.body) return;
		const nextLabel = `Move ${labelFor(types.find((t) => t.apiName === currentName), pending.key)} chart ${pending.dir < 0 ? "later" : "earlier"}`;
		resultsRef.current?.querySelector<HTMLButtonElement>(`button[aria-label="${CSS.escape(nextLabel)}"]`)?.focus();
	});
	const shiftChart = (key: string, by: number) => {
		const at = chartKeys.indexOf(key);
		const to = at + by;
		if (at < 0 || to < 0 || to >= chartKeys.length) return;
		if ((by < 0 && to === 0) || (by > 0 && to === chartKeys.length - 1)) {
			const active = document.activeElement;
			if (active instanceof HTMLButtonElement && active.getAttribute("aria-label") === `Move ${label(key)} chart ${by < 0 ? "earlier" : "later"}`) {
				pendingChartFocus.current = { key, dir: by < 0 ? -1 : 1 };
			}
		}
		const next = [...chartKeys];
		next.splice(to, 0, next.splice(at, 1)[0]);
		setCharts(next);
	};
	const addable = allKeys.filter((k) => !chartKeys.includes(k) && label(k).toLowerCase().includes(addQuery.trim().toLowerCase()));
	const chartBody = (key: string) => {
		if (type && numericKeysOf(type).includes(key)) {
			const operation = statistics[statisticKey(key)];
			if (!operation) return numericChart(key, true);
			if (typeof operation === "object") return <div className="gx-chart-card"><div className="gx-section-title" {...chartGrip(key)}>{propertyHead(key)}</div><GroupedStats objects={filtered} property={key} group={operation.group} label={label(operation.group)} filter={(value) => { if (document.activeElement?.closest(".gx-chart-card")) (propertySearchRef.current ?? resultsRef.current)?.focus(); apply([...path, { kind: "values", key: operation.group, values: [value] }]); }} /></div>;
			const value = chartStatistic(filtered, key, operation);
			return <div className="gx-chart-card"><div className="gx-section-title" {...chartGrip(key)}>{propertyHead(key)}</div><p>{operation}: <output aria-label={`${operation} of ${label(key)}`}>{value === undefined ? "No values" : formatValue(value)}</output></p></div>;
		}
		const facet = facets.find((f) => f.key === key) ?? facetFor(filtered, key);
		const expandedKey = `${currentName}:${key}`;
		const expanded = expandedCharts.has(expandedKey);
		const order = listOrder[statisticKey(key)];
		const values = !order || order === "Count descending" ? facet.values : [...facet.values].sort(([a, n], [b, m]) => order === "Count ascending" ? n - m : order === "Value ascending" ? a.localeCompare(b) : b.localeCompare(a));
		return (
			<div className="gx-chart-card">
				<div className="gx-section-title" {...chartGrip(key)}>
					{propertyHead(key)}
				</div>
				{facet.values.length ? <ChartValueFilter key={JSON.stringify([currentName, key, path, needle])} onApply={(selected, exclude) => { if (document.activeElement?.closest(".gx-chart-card .gx-xp-actions")) (propertySearchRef.current ?? resultsRef.current)?.focus(); apply([...path, { kind: "values", key, values: selected, exclude }]); }}>{(selected, toggle) => histogram({ key, values }, facet.values[0][1], expanded ? values.length : 5, selected, toggle)}</ChartValueFilter> : <p className="gx-xp-hint">No values</p>}
				{facet.values.length > 5 && (
					<Button
						size="small"
						variant="minimal"
						text={expanded ? "Show less" : "Show more"}
						aria-label={`${expanded ? "Show less" : "Show more"} ${label(key)} values`}
						aria-expanded={expanded}
						onClick={() => setExpandedCharts((current) => {
							const next = new Set(current);
							expanded ? next.delete(expandedKey) : next.add(expandedKey);
							return next;
						})}
					/>
				)}
			</div>
		);
	};

	const toggleValue = (key: string, value: string) => {
		if (document.activeElement?.closest(".gx-property-filters .gx-hist-row")) (propertySearchRef.current ?? resultsRef.current)?.focus();
		const at = path.findIndex((s, i) => i >= tailStart && s.kind === "values" && s.key === key && !s.exclude);
		if (at < 0) return apply([...path, { kind: "values", key, values: [value] }]);
		const step = path[at] as Extract<Step, { kind: "values" }>;
		const values = step.values.includes(value) ? step.values.filter((v) => v !== value) : [...step.values, value];
		return apply(values.length ? path.map((s, i) => (i === at ? { ...step, values } : s)) : removeStep(path, at));
	};

	const facetMenuClosing = useRef(false);
	const facetMenuTrigger = useRef<HTMLElement | null>(null);
	useEffect(() => {
		if (facetMenuTrigger.current?.isConnected) return;
		facetMenuClosing.current = false;
		facetMenuTrigger.current = null;
	});
	const rowMenu = (key: string, value: string) => (
		<Menu onKeyDownCapture={(event) => {
			if (event.key !== "Escape") return;
			if (event.nativeEvent.isComposing || event.keyCode === 229) {
				event.stopPropagation();
				return;
			}
			facetMenuClosing.current = true;
			facetMenuTrigger.current?.focus();
		}}>
			<MenuItem icon="filter-keep" text="Keep only this value" onClick={() => { if (!facetMenuClosing.current) apply([...path, { kind: "values", key, values: [value] }]); }} />
			<MenuItem icon="filter-remove" text="Remove this value" onClick={() => { if (!facetMenuClosing.current) apply([...path, { kind: "values", key, values: [value], exclude: true }]); }} />
			<MenuDivider />
			<MenuItem icon="graph" text="Add matching objects to graph" onClick={() => { if (!facetMenuClosing.current) sendTo("graph", filtered.filter((o) => cellText(o[key]) === value)); }} />
			<MenuItem icon="globe-network" text="Add matching objects to map" onClick={() => { if (!facetMenuClosing.current) sendTo("gaia", filtered.filter((o) => cellText(o[key]) === value)); }} />
		</Menu>
	);

	const histogram = (facet: Facet, max: number, limit: number, selected = activeValues(facet.key), toggle = (value: string) => toggleValue(facet.key, value)) =>
		facet.values.slice(0, limit).map(([value, count]) => (
			<ContextMenu key={value} className="gx-facet-context" onContextMenu={(event) => { facetMenuTrigger.current = event.currentTarget.querySelector<HTMLElement>(".gx-hist-row"); }} content={rowMenu(facet.key, value)} onClose={() => { facetMenuClosing.current = true; }} popoverProps={{ popoverClassName: "gx-explorer-facet-menu", onOpening: (node) => { facetMenuClosing.current = false; const portal = node.closest<HTMLElement>(".bp6-portal"); if (portal) portal.inert = false; }, onClosing: (node) => { const portal = node.closest<HTMLElement>(".bp6-portal"); if (portal) portal.inert = true; }, onClosed: (node) => { facetMenuClosing.current = false; const portal = node.closest<HTMLElement>(".bp6-portal"); if (portal) portal.inert = false; } }}>
				<Button variant="minimal" aria-pressed={selected.includes(value)} className={`gx-hist-row${selected.includes(value) ? " gx-active" : ""}`} onKeyDownCapture={(event) => { if (facetMenuClosing.current && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); event.stopPropagation(); } }} onClickCapture={(event) => { if (facetMenuClosing.current && event.detail === 0) { event.preventDefault(); event.stopPropagation(); } }} onClick={() => toggle(value)}>
					<span className="gx-hist-label" title={value}>{value}</span>
					<span className="gx-hist-track">
						<span style={{ width: `${(count / max) * 100}%` }} />
					</span>
					<span className="gx-count">{count}</span>
				</Button>
			</ContextMenu>
		));

	if (typesError) return <NonIdealState className="gx-oe-empty gx-explorer-error" icon="error" title="Could not load object types" action={<Button ref={typesRetryRef} icon="refresh" text="Try again" onClick={() => { refocusAfterTypesRetry.current = true; setReady(false); setTypesError(false); setTypesRetry((n) => n + 1); }} />} />;
	if (requestedFile && file?.id !== requestedFile) {
		if (failedFile === requestedFile) return <NonIdealState className="gx-oe-empty gx-explorer-error" icon="error" title="Could not load exploration" action={<Button ref={fileRetryRef} icon="refresh" text="Try again" onClick={() => { fileRetryFocus.current = true; setFailedFile(undefined); reloadExploration(); }} />} />;
		return <div className="gx-oe-loading" aria-busy="true" aria-live="polite"><Spinner size={24} /><span className="gx-oe-loading-text">Loading exploration</span></div>;
	}
	if (!typeName) return <ExplorerHome ready={ready} types={types} counts={counts} initialQuery={params.get("q") ?? ""} />;

	return (
		<div className="gx-explorer">
			<aside className="gx-panel gx-panel-left" aria-label="Object types and filters">
				{!readOnly && <div className="gx-panel-section">
					<InputGroup inputRef={propertySearchRef} small leftIcon="search" placeholder="Search properties, Enter adds a keyword filter" value={query} onValueChange={setQuery} aria-label="Search properties" onKeyDown={(e) => {
							if (e.key !== "Enter" || e.nativeEvent.isComposing || e.keyCode === 229 || !query.trim()) return;
							apply([...path, { kind: "keyword", text: query.trim() }], "");
							setQuery("");
						}} rightElement={
							query ? (
								<ExplorerTooltip compact placement="bottom" content="Clear search">
									<Button size="small" variant="minimal" icon="cross" aria-label="Clear search" onClick={() => {
										propertySearchRef.current?.focus();
										setQuery("");
										const url = new URL(location.href);
										if (!url.searchParams.has("q")) return;
										url.searchParams.delete("q");
										replaceExplorerRoute(`${url.pathname}${url.search}${url.hash}`);
									}} />
								</ExplorerTooltip>
							) : undefined
						} />
					{valueHints.length > 0 && (
						<Menu className="gx-xp-value-hints" aria-label="Matching property values">
							{valueHints.map((hint) => (
								<MenuItem
									key={`${hint.key}:${hint.value}`}
									icon="filter-keep"
									text={`where ${label(hint.key)} is ${hint.value}`}
									onClick={() => {
										propertySearchRef.current?.focus();
										setQuery("");
										apply([...path, { kind: "values", key: hint.key, values: [hint.value] }], "");
									}}
								/>
							))}
						</Menu>
					)}
				</div>}
				<div className="gx-panel-scroll gx-property-rail">
				{type && <ExplorerPropertyTree key={currentName} type={type} objects={objs ? filtered : undefined} query={needle} selected={selectedProperty} select={(key) => {
					setPropertySelection((current) => ({ ...current, [currentName]: key }));
					if (filtersDisclosure.current) filtersDisclosure.current.open = true;
				}} />}
				<details className="gx-property-types">
				<summary>Object types</summary>
				<div className="gx-type-list">
					{types
						.filter((t) => counts[t.apiName])
						.map((t) => (
							<Button variant="minimal" key={t.apiName} className={`gx-type-row${t.apiName === typeName ? " gx-active" : ""}`} aria-current={t.apiName === typeName ? "true" : undefined} onClick={() => openType(t.apiName)}>
								<IconFor name={visualOf(t?.apiName, t).icon} color={visualOf(t?.apiName, t).color} />
								<span title={t.pluralDisplayName ?? t.displayName}>{t.pluralDisplayName ?? t.displayName}</span>
								<span className="gx-muted">{counts[t.apiName]}</span>
							</Button>
						))}
				</div>
				</details>
				<details className="gx-property-filters" ref={filtersDisclosure}>
					<summary>Filter values</summary>
					{[
						...(type && selectedProperty && Object.hasOwn(type.properties, selectedProperty) && numericKeysOf(type).includes(selectedProperty) ? [numericChart(selectedProperty)] : []),
						...(type && selectedProperty && Object.hasOwn(type.properties, selectedProperty) && !numericKeysOf(type).includes(selectedProperty)
						? [facets.find((facet) => facet.key === selectedProperty) ?? facetFor(filtered, selectedProperty), ...facets.filter((facet) => facet.key !== selectedProperty)]
						: facets).map((facet) => {
						const max = facet.values[0]?.[1] ?? 1;
						const picked = activeValues(facet.key);
						return (
							<div key={facet.key} className="gx-facet">
								<div className="gx-section-title">
									{propertyHead(facet.key)}
									{picked.length ? <Button size="small" variant="minimal" text="Clear" onClick={() => {
										propertySearchRef.current?.focus();
										apply(path.filter((s, i) => i < tailStart || !(s.kind === "values" && s.key === facet.key && !s.exclude)));
									}} /> : null}
								</div>
								{facet.values.length ? histogram(facet, max, 8) : <p className="gx-xp-hint">No values</p>}
							</div>
						);
					}),
						...numericKeys.filter((key) => key !== selectedProperty).map((key) => numericChart(key)),
					]}
				</details>
				</div>
			</aside>
			<section ref={resultsRef} className="gx-results" tabIndex={-1} aria-label="Exploration results">
				<div className={`gx-toolbar${readOnly ? " gx-xp-toolbar-public" : ""}`}>
					{!readOnly && <ExplorerTooltip compact placement="bottom" content="Back to Explorer home">
						<Button variant="minimal" icon="chevron-left" aria-label="Back to Explorer home" onClick={() => navigate("/workspace/objectExplorer")} />
					</ExplorerTooltip>}
					{!readOnly && <Button variant="minimal" icon="add" text="New exploration" onClick={() => openType(typeName)} />}
					<span className="gx-object-title">
						{type && <IconFor name={visualOf(type?.apiName, type).icon} color={visualOf(type?.apiName, type).color} />}
						{type?.pluralDisplayName ?? type?.displayName}
					</span>
					<Tag round minimal>
						{filtered.length} results
					</Tag>
					<Tabs id="explorer-tabs" selectedTabId={tab} onChange={(id) => setTab(id as "table" | "charts")} className="gx-inline-tabs">
						<Tab id="table" title="Results" icon="th" />
						<Tab id="charts" title="Charts" icon="timeline-bar-chart" />
					</Tabs>
					<span className="gx-toolbar-spacer" />
					{!readOnly && <span className="gx-xp-commands">
						<ExplorerTooltip compact placement="bottom" disabled={previewSelection.length > 0} content="Select objects in the results first">
							<span className="gx-tip-target">
								<Button variant="minimal" icon="graph" text="Add to graph" disabled={!previewSelection.length} onClick={() => sendTo("graph", previewSelection)} />
							</span>
						</ExplorerTooltip>
						<ExplorerTooltip compact placement="bottom" disabled={previewSelection.length > 0} content="Select objects in the results first">
							<span className="gx-tip-target">
								<Button variant="minimal" icon="globe-network" text="Add to map" disabled={!previewSelection.length} onClick={() => sendTo("gaia", previewSelection)} />
							</span>
						</ExplorerTooltip>
						<Popover
							isOpen={opening}
							enforceFocus={false}
							portalClassName="gx-xp-open-portal"
							placement="bottom-end"
							modifiers={{ preventOverflow: { options: { altAxis: true, tether: false, padding: 8 } } }}
							onInteraction={(next, event) => {
								if (!next && !openClosing.current) {
									openClosing.current = true;
									const source = event?.nativeEvent ?? event;
									openFocusTarget.current = source instanceof KeyboardEvent ? openTrigger.current ?? undefined : source && "target" in source && source.target instanceof HTMLElement ? source.target : undefined;
									openFocusAtClose.current = document.activeElement;
								}
								setOpening(next);
							}}
							onOpening={(node) => {
								openClosing.current = false;
								setOpenQuery("");
								setOpenOwner("all");
								fetch("/gotham/api/users/me/prefs", { credentials: "same-origin", cache: "no-store" })
									.then((response) => (response.ok ? response.json() : { stars: [] }))
									.then((value: { stars?: unknown }) => setStarred(Array.isArray(value.stars) ? value.stars.map((star) => (typeof star === "string" ? star : String((star as { href?: unknown })?.href ?? ""))) : []))
									.catch(() => setStarred([]));
								const portal = node.closest<HTMLElement>(".gx-xp-open-portal");
								if (portal) portal.inert = false;
								loadOpenable();
							}}
							onClosing={(node) => {
								const portal = node.closest<HTMLElement>(".gx-xp-open-portal");
								if (portal) portal.inert = true;
							}}
							onClosed={(node) => {
								openClosing.current = false;
								const portal = node.closest<HTMLElement>(".gx-xp-open-portal");
								if (portal) portal.inert = false;
								const active = document.activeElement;
								if (!active || active === document.body || node.contains(active) || active.closest(".bp6-portal")) (openFocusTarget.current ?? openTrigger.current)?.focus();
								else if (active === openTrigger.current || active === openFocusAtClose.current) openFocusTarget.current?.focus();
								openFocusTarget.current = undefined;
								openFocusAtClose.current = undefined;
							}}
							content={(() => {
								const openNeedle = openQuery.trim().toLowerCase();
								const matchingOpenable = openable?.filter((item) => {
									if (openOwner === "mine" && !(me && (item.createdBy === me.id || item.createdBy === me.username))) return false;
									if (openOwner === "favorites" && !starred.some((href) => href.includes(`exploration=${encodeURIComponent(item.id)}`))) return false;
									if (!openNeedle) return true;
									const itemType = types.find((t) => t.apiName === item.objectType);
									return `${item.title ?? "Untitled exploration"} ${item.objectType ?? ""} ${itemType?.pluralDisplayName ?? itemType?.displayName ?? ""}`.toLowerCase().includes(openNeedle);
								});
								return (
									<Menu
										ulRef={openMenuRef}
										tabIndex={-1}
										className="gx-xp-open-list"
										onKeyDownCapture={(event) => {
											if (event.nativeEvent.isComposing || event.keyCode === 229 || event.nativeEvent.keyCode === 229) {
												if (event.key === "Escape") event.stopPropagation();
												return;
											}
											if (event.key === "Escape") {
												event.preventDefault();
												event.stopPropagation();
												openClosing.current = true;
												const portal = event.currentTarget.closest<HTMLElement>(".gx-xp-open-portal");
												openFocusTarget.current = undefined;
												openFocusAtClose.current = undefined;
												openTrigger.current?.focus();
												if (portal) portal.inert = true;
												setOpening(false);
												return;
											}
											if (openClosing.current) {
												if (event.key === "Tab") openTrigger.current?.focus();
												return;
											}
											if (event.defaultPrevented || !(event.target instanceof HTMLElement) || !event.target.matches('[role="menuitem"]')) return;
											if (moveMenuFocus(event)) event.stopPropagation();
										}}
									>
										{!openable && !openError && <MenuItem disabled icon="refresh" text="Loading explorations" />}
										{openError && (
											<MenuItem
												icon="refresh"
												text="Could not load explorations. Try again"
												shouldDismissPopover={false}
												onClick={() => {
													if (openClosing.current) return;
													openMenuRef.current?.focus();
													loadOpenable();
												}}
											/>
										)}
										{openable?.length === 0 && <MenuItem disabled text="No saved explorations" />}
										{Boolean(openable?.length) && (
											<li role="none" style={{ padding: "2px 2px 6px" }}>
												<InputGroup
													small
													fill
													leftIcon="search"
													placeholder="Search explorations"
													aria-label="Search explorations"
													value={openQuery}
													onValueChange={setOpenQuery}
													onKeyDown={(event) => {
														if (event.key !== "ArrowDown" || event.nativeEvent.isComposing || event.keyCode === 229 || event.nativeEvent.keyCode === 229) return;
														event.preventDefault();
														openMenuRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')?.focus();
													}}
												/>
											</li>
										)}
										{Boolean(openable?.length) && (
											<li role="none" className="gx-xp-open-owner">
												{([["all", "All"], ["mine", "Created by me"], ["favorites", "Favorites"]] as const).map(([key, text]) => (
													<Button key={key} size="small" variant="minimal" text={text} className={openOwner === key ? "gx-active" : ""} aria-pressed={openOwner === key} onClick={() => setOpenOwner(key)} />
												))}
											</li>
										)}
										{Boolean(openable?.length) && matchingOpenable?.length === 0 && <MenuItem disabled text="No matching explorations" />}
										{matchingOpenable?.map((item) => (
											<MenuItem
												key={item.id}
												icon={item.mode === "list" ? "th-list" : "search-around"}
												text={String(item.title ?? "Untitled exploration")}
												labelElement={<span title={String(item.objectType ?? "")}>{String(item.objectType ?? "")}</span>}
												active={item.id === file?.id}
												onClick={() => {
													if (openClosing.current) return;
													setOpening(false);
													navigate(`/workspace/objectExplorer?exploration=${encodeURIComponent(item.id)}`);
												}}
											/>
										))}
									</Menu>
								);
							})()}
						>
							<Button
								ref={openTrigger}
								variant="minimal"
								icon="folder-open"
								text="Explorations"
								onKeyDownCapture={(event) => {
									if (openClosing.current && (event.key === "Enter" || event.key === " ")) {
										event.preventDefault();
										event.stopPropagation();
									}
								}}
								onClickCapture={(event) => {
									if (openClosing.current && event.detail === 0) {
										event.preventDefault();
										event.stopPropagation();
									}
								}}
							/>
						</Popover>
						{watchQuery && watchQuery.length <= 1000 && <Subscribe target={{ alertType: "search", objectType: currentName, query: watchQuery }} title={`Search: ${type?.pluralDisplayName ?? type?.displayName ?? currentName}, ${watchQuery}`} />}
						<Popover
							isOpen={saving}
							onOpening={(node) => {
								saveClosing.current = false;
								saveDismissTarget.current = undefined;
								const portal = node.closest<HTMLElement>(".bp6-portal");
								if (portal) portal.inert = false;
							}}
							onClose={(event) => {
								const source = event?.nativeEvent ?? event;
								saveClosing.current = true;
								if (source?.type === "mousedown" && source.target instanceof HTMLElement) saveDismissTarget.current = source.target;
								if (source instanceof KeyboardEvent && source.key === "Escape") {
									restoreSaveFocus.current = true;
									focusAfterPopoverEscape(saveTrigger.current);
								}
								setSaving(false);
							}}
							onClosing={(node) => {
								const portal = node.closest<HTMLElement>(".bp6-portal");
								if (portal) portal.inert = true;
							}}
							onClosed={(node) => {
								saveClosing.current = false;
								const portal = node.closest<HTMLElement>(".bp6-portal");
								if (portal) portal.inert = false;
								const active = document.activeElement;
								const destination = saveDismissTarget.current;
								saveDismissTarget.current = undefined;
								if (destination && (active === document.body || node.contains(active) || active === saveTrigger.current)) destination.focus();
								else if (restoreSaveFocus.current && (active === document.body || node.contains(active))) saveTrigger.current?.focus();
								restoreSaveFocus.current = false;
							}}
							placement="bottom-end"
							modifiers={{ preventOverflow: { options: { altAxis: true, tether: false, padding: 8 } } }}
							content={
								<div className="gx-xp-save" onKeyDownCapture={(event) => {
									if (event.key === "Escape") {
										if (event.nativeEvent.isComposing || event.keyCode === 229) {
											event.stopPropagation();
											return;
										}
										saveClosing.current = true;
										restoreSaveFocus.current = true;
										const portal = event.currentTarget.closest<HTMLElement>(".bp6-portal");
										if (portal) portal.inert = true;
										focusAfterPopoverEscape(saveTrigger.current);
										setSaving(false);
									}
									if ((!saving || saveClosing.current) && event.key === "Tab") saveTrigger.current?.focus();
								}}>
									<InputGroup small autoFocus inputRef={saveInput} value={saveName} onValueChange={setSaveName} aria-label="Exploration name" placeholder="Exploration name" onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229) save(); }} />
									<p className="gx-xp-hint">An exploration keeps the filter path, so it picks up new objects that match.</p>
									<Button size="small" intent="primary" text="Save exploration" loading={saveBusy} disabled={!saveName.trim() || saveBusy} onClick={() => save("exploration")} />
									<Button size="small" variant="outlined" text="Save as list" loading={saveBusy} disabled={!saveName.trim() || !objs || saveBusy} onClick={() => save("list")} />
									<p className="gx-xp-hint">A list keeps {previewSelection.length ? "the selected objects" : "the current results"}, not the filter path.</p>
									{saveError && <p className="gx-file-error" role="alert">{saveError}</p>}
								</div>
							}
						>
							<Button ref={saveTrigger} variant="minimal" icon="floppy-disk" text={file ? "Save" : "Save as"} onBlur={clearPopoverEscape} onKeyDownCapture={(event) => suppressPopoverActivation(event, saveClosing.current)} onClickCapture={(event) => { clearPopoverEscape(event); if (saveClosing.current && event.detail === 0) { event.preventDefault(); event.stopPropagation(); } }} onClick={() => { restoreSaveFocus.current = false; setSaving(true); }} />
						</Popover>
					</span>}
				</div>
				{resultError && <NonIdealState icon="error" title="Could not load objects" action={<Button icon="refresh" text="Try again" onClick={() => { resultsRef.current?.focus(); setResultRetry((n) => n + 1); }} />} />}
				{!objs && !resultError && (
					<div className="gx-oe-loading gx-pad" aria-busy="true" aria-live="polite">
						<Spinner size={24} />
						<span className="gx-oe-loading-text">Loading objects</span>
					</div>
				)}
				{objs && !filtered.length && <NonIdealState icon="search" title="No matching objects" description="Clear a filter or change the search to see more results." />}
				{objs && filtered.length > 0 && tab === "table" && (
					<div className="gx-xp-results-layout">
					<div ref={tableRef} className="gx-table-wrap" onScroll={({ currentTarget }) => {
						if (rowLimit >= rows.length || currentTarget.scrollTop <= 0) return;
						if (currentTarget.scrollHeight - currentTarget.clientHeight - currentTarget.scrollTop > 1) return;
						setRowPage({ rows, limit: rowLimit + resultPageSize });
					}}>
						<HTMLTable compact interactive className={`gx-table${wrap ? " gx-xp-wrap" : ""}`}>
							<thead>
								<tr ref={setHeaderRow}>
									<th scope="col" className="gx-check" style={frozenStyle(0, true)}>
										<Checkbox
											aria-label="Select all"
											checked={visibleSelected === visibleRows.length}
											indeterminate={visibleSelected > 0 && visibleSelected < visibleRows.length}
											onChange={() => {
												const keys = visibleRows.map((object) => String(object.__primaryKey));
												if (keys.some((key) => !checked.has(key))) {
													setPreviewKey(keys[0]);
													setPreviewOpen(true);
												}
												setChecked((current) => {
													if (!keys.every((key) => current.has(key))) return new Set([...current, ...keys]);
													const next = new Set(current);
													for (const key of keys) next.delete(key);
													return next;
												});
											}}
										/>
									</th>
									{(["__title", ...columns] as const).map((key, columnIndex) => {
										const title = key === "__title" ? "Title" : label(key);
										const sortIndex = sorts.findIndex((sort) => sort.key === key);
										const sort = sorts[sortIndex];
										const filteredColumnKeys = allKeys.filter((k) => label(k).toLowerCase().includes(columnQuery.trim().toLowerCase()));
										const columnClosing = () => columnMenuClosing.current.has(key);
										const columnExit = columnMenuExit(`column:${key}`);
										const focusResultsIfLost = () => requestAnimationFrame(() => {
											if (document.activeElement === document.body || document.activeElement?.closest(".bp6-portal")) resultsRef.current?.focus();
										});
										const menu = (
											<Menu className="gx-xp-add-list gx-xp-column-menu" onKeyDownCapture={(event) => {
												if (event.key !== "Escape") return;
												if (event.nativeEvent.isComposing || event.keyCode === 229) {
													event.stopPropagation();
													return;
												}
												if (!event.currentTarget.closest(".gx-xp-column-context")) return;
												columnMenuClosing.current.add(key);
												const portal = event.currentTarget.closest<HTMLElement>(".bp6-portal");
												if (portal) portal.inert = true;
												columnContextTriggers.current.get(key)?.focus();
											}}>
												<MenuItem icon="sort-asc" text="Sort ascending" active={sort?.key === key && sort.dir === "asc"} onClick={() => { if (!columnClosing()) setSorts((current) => updateSorts(current, key, "asc")); }} />
												<MenuItem icon="sort-desc" text="Sort descending" active={sort?.key === key && sort.dir === "desc"} onClick={() => { if (!columnClosing()) setSorts((current) => updateSorts(current, key, "desc")); }} />
												{sorts.length > 0 && <MenuItem icon="remove" text="Clear all sorts" onClick={() => { if (!columnClosing()) setSorts([]); }} />}
												{key !== "__title" && <MenuItem icon="eye-off" text="Hide this column" onClick={() => {
													if (columnClosing()) return;
													setColumns(columns.filter((c) => c !== key));
													requestAnimationFrame(() => {
														if (document.activeElement === document.body || document.activeElement?.closest(".bp6-portal")) resultsRef.current?.focus();
													});
												}} />}
												<MenuItem icon="lock" text={`Freeze ${columnIndex + 2} columns`} onClick={() => { if (!columnClosing()) setFreeze(columnIndex + 2); }} />
												{freeze > 0 && <MenuItem icon="unlock" text="Unfreeze columns" onClick={() => { if (!columnClosing()) setFreeze(0); }} />}
												<MenuDivider />
												<MenuItem icon="cog" text="Configure columns" submenuProps={{ className: "gx-xp-column-menu" }} popoverProps={{ modifiers: { preventOverflow: { options: { altAxis: true, tether: false, padding: 4 } } } }}>
													<div className="gx-xp-add">
														<InputGroup small leftIcon="search" placeholder="Search columns" aria-label="Search columns" value={columnQuery} onValueChange={setColumnQuery} />
													</div>
													{key !== "__title" && <>
														<MenuItem icon="arrow-up" text="Move to top" disabled={columns[0] === key} onClick={() => { if (!columnClosing()) moveColumn(key, columns[0]); }} />
														<MenuItem icon="arrow-down" text="Move to bottom" disabled={columns[columns.length - 1] === key} onClick={() => { if (!columnClosing()) moveColumn(key, columns[columns.length - 1]); }} />
													</>}
													<MenuItem text="Show default columns" onClick={() => { if (!columnClosing()) setColumns(allKeys.slice(0, 8)); }} />
													<MenuItem text="Add all columns" disabled={columns.length === allKeys.length} onClick={() => { if (!columnClosing()) setColumns(allKeys); }} />
													<MenuItem text="Hide all columns" disabled={!columns.length} onClick={() => {
														if (columnClosing()) return;
														setColumns([]);
														if (key !== "__title") focusResultsIfLost();
													}} />
													<MenuItem role="menuitemcheckbox" aria-checked={wrap} icon={wrap ? "tick" : "blank"} text="Don't truncate text in this table" onClick={() => { if (!columnClosing()) toggleWrap(); }} />
													<MenuDivider />
													{columnQuery.trim() && !filteredColumnKeys.length && <MenuItem disabled text="No matching columns" />}
													{filteredColumnKeys.map((col) => {
														const visible = columns.includes(col);
														return (
															<MenuItem
																key={col}
																shouldDismissPopover={false}
																icon={visible ? "tick" : "blank"}
																text={label(col)}
																onClick={() => {
																	if (columnClosing()) return;
																	setColumns(visible ? columns.filter((c) => c !== col) : [...columns, col]);
																	if (visible && col === key) focusResultsIfLost();
																}}
															/>
														);
													})}
												</MenuItem>
											</Menu>
										);
										return (
											<th
												key={key}
												scope="col"
												className="gx-xp-col"
												style={{ ...columnStyle(key), ...frozenStyle(columnIndex + 1, true) }}
												aria-sort={sort?.key === key ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
												onDragOver={(e) => { if (draggedColumn.current && key !== "__title") e.preventDefault(); }}
												onDrop={(e) => {
													if (!draggedColumn.current || key === "__title") return;
													e.preventDefault();
													moveColumn(draggedColumn.current, key, true);
													draggedColumn.current = undefined;
												}}
											>
												<div style={{ display: "flex", alignItems: "center" }}>
													{key !== "__title" && (
														<Button
															variant="minimal"
															size="small"
															icon="drag-handle-vertical"
															aria-label={`Move ${title} column`}
															aria-keyshortcuts="ArrowLeft ArrowRight"
															title={`Drag ${title} or use the left and right arrow keys`}
															onKeyDown={(e) => {
																if (e.nativeEvent.isComposing || e.keyCode === 229 || e.nativeEvent.keyCode === 229 || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
																e.preventDefault();
																moveColumn(key, columns[columns.indexOf(key) + (e.key === "ArrowLeft" ? -1 : 1)]);
															}}
															style={{ cursor: "grab" }}
															draggable
															onDragStart={(e) => {
																draggedColumn.current = key;
																e.dataTransfer.effectAllowed = "move";
																e.dataTransfer.setData("text/plain", title);
															}}
															onDragEnd={() => { draggedColumn.current = undefined; }}
														/>
													)}
													<ContextMenu content={menu} className="gx-xp-sort-target" onContextMenu={(event) => { const trigger = event.currentTarget.querySelector<HTMLElement>(".gx-xp-sort"); if (trigger) columnContextTriggers.current.set(key, trigger); }} onClose={() => { columnMenuClosing.current.add(key); }} popoverProps={{ popoverClassName: "gx-xp-column-context", onOpening: (node) => { columnMenuClosing.current.delete(key); const portal = node.closest<HTMLElement>(".bp6-portal"); if (portal) portal.inert = false; }, onClosing: (node) => { const portal = node.closest<HTMLElement>(".bp6-portal"); if (portal) portal.inert = true; }, onClosed: (node) => { columnMenuClosing.current.delete(key); const portal = node.closest<HTMLElement>(".bp6-portal"); if (portal) portal.inert = false; } }}>
														<Button
															variant="minimal"
															className="gx-xp-sort"
															icon={key === "__title" ? undefined : <IconFor name={propertyIcon(type?.properties[key]?.dataType.type ?? "string")} size={14} />}
															endIcon={sort?.key === key ? (sort.dir === "asc" ? "sort-asc" : "sort-desc") : undefined}
															text={title}
															title={title}
															aria-label={`Sort by ${title}`}
															onKeyDownCapture={(event) => { if (columnClosing() && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); event.stopPropagation(); } }}
															onClick={() => { if (!columnClosing()) setSorts((current) => updateSorts(current, key)); }}
														/>
													</ContextMenu>
													{sortIndex > 0 && <span role="img" className="gx-count" title={`Sort priority ${sortIndex + 1}`} aria-label={`Sort priority ${sortIndex + 1}`}>{sortIndex + 1}</span>}
													<Popover
														content={menu}
														placement="bottom-start"
														{...columnExit}
														onOpening={(node) => {
															columnMenuClosing.current.delete(key);
															columnMenuDismissTargets.current.delete(key);
															const portal = node.closest<HTMLElement>(".bp6-portal");
															if (portal) portal.inert = false;
															columnExit.onOpening(node);
														}}
														onClose={(event) => {
															if (columnMenuClosing.current.has(key)) return;
															columnMenuClosing.current.add(key);
															const source = event?.nativeEvent ?? event;
															if (source?.type === "mousedown" && source.target instanceof HTMLElement) columnMenuDismissTargets.current.set(key, source.target);
															if (source instanceof KeyboardEvent && source.key === "Escape") focusAfterPopoverEscape(columnMenuTriggers.current.get(key));
														}}
														onClosing={(node) => {
															const portal = node.closest<HTMLElement>(".bp6-portal");
															if (portal) portal.inert = true;
														}}
														onClosed={(node) => {
															columnExit.onClosed();
															columnMenuClosing.current.delete(key);
															const portal = node.closest<HTMLElement>(".bp6-portal");
															if (portal) portal.inert = false;
															const active = document.activeElement;
															const trigger = columnMenuTriggers.current.get(key);
															const destination = columnMenuDismissTargets.current.get(key);
															columnMenuDismissTargets.current.delete(key);
															if (active === document.body || node.contains(active) || (active === trigger && destination)) (destination?.isConnected ? destination : trigger?.isConnected ? trigger : resultsRef.current)?.focus();
														}}
														modifiers={{ flip: { options: { fallbackPlacements: ["top-start", "right-start", "left-start"] } }, preventOverflow: { options: { altAxis: true, tether: false, padding: 4 } } }}
													>
														<Button ref={(node) => { if (node) columnMenuTriggers.current.set(key, node); else columnMenuTriggers.current.delete(key); }} size="small" variant="minimal" icon="caret-down" aria-label={`${title} column options`} onBlur={clearPopoverEscape} onKeyDownCapture={(event) => suppressPopoverActivation(event, columnClosing())} onClickCapture={(event) => { clearPopoverEscape(event); if (columnClosing() && event.detail === 0) { event.preventDefault(); event.stopPropagation(); } }} />
													</Popover>
													<button
														type="button"
														className="gx-xp-resizer"
														aria-label={`Resize ${title} column`}
														aria-keyshortcuts="ArrowLeft ArrowRight"
														onPointerDown={(e) => {
															const header = e.currentTarget.closest("th");
															if (!header || e.button !== 0 || !e.isPrimary) return;
															resizeStart.current = { x: e.clientX, width: header.getBoundingClientRect().width };
															e.currentTarget.setPointerCapture(e.pointerId);
														}}
														onPointerMove={(e) => {
															const start = resizeStart.current;
															if (!start || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
															setSizing({ key, width: boundedWidth(start.width + e.clientX - start.x) });
														}}
														onPointerUp={(e) => {
															const start = resizeStart.current;
															if (!start || !e.currentTarget.hasPointerCapture(e.pointerId) || e.clientX === start.x) return;
															resizeColumn(key, start.width + e.clientX - start.x);
														}}
														onLostPointerCapture={() => {
															resizeStart.current = undefined;
															setSizing(undefined);
														}}
														onKeyDown={(e) => {
															if (e.nativeEvent.isComposing || e.keyCode === 229 || e.nativeEvent.keyCode === 229 || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
															const header = e.currentTarget.closest("th");
															if (!header) return;
															e.preventDefault();
															resizeColumn(key, header.getBoundingClientRect().width + (e.key === "ArrowLeft" ? -16 : 16));
														}}
													/>
												</div>
											</th>
										);
									})}
								</tr>
							</thead>
							<tbody>
								{visibleRows.map((o) => {
									const pk = String(o.__primaryKey);
									const title = titleOf(o, type);
									return (
										<tr
											key={pk}
											data-object-key={pk}
											className={checked.has(pk) ? "gx-selected" : undefined}
											aria-selected={checked.has(pk)}
											tabIndex={0}
											onClick={(e) => { if (!(e.target as HTMLElement).closest(".gx-title-cell a, .gx-check")) selectObject(pk); }}
											onKeyDown={(e) => {
												if (e.target !== e.currentTarget || e.nativeEvent.isComposing || e.keyCode === 229 || e.nativeEvent.keyCode === 229) return;
												if (e.key === "Enter" || e.key === " ") {
													e.preventDefault();
													selectObject(pk);
												}
											}}
										>
											<td className={effectiveFreeze > 0 ? "gx-check gx-xp-frozen" : "gx-check"} style={frozenStyle(0, false)} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
												<Checkbox
													aria-label={`Select ${title}`}
													checked={checked.has(pk)}
													onChange={() => selectObject(pk)}
												/>
											</td>
											<td title={title} className={effectiveFreeze > 1 ? "gx-title-cell gx-xp-frozen" : "gx-title-cell"} style={{ ...columnStyle("__title"), ...frozenStyle(1, false) }}><a href={`/workspace/dossier?object=${o.__apiName}/${encodeURIComponent(pk)}`} onClick={(e) => { e.preventDefault(); if (e.ctrlKey || e.metaKey || e.shiftKey) { window.open(e.currentTarget.href, "_blank"); return; } if (!e.altKey) navigate(e.currentTarget.href); }}>{title}</a></td>
											{columns.map((c, index) => {
												const value = formatValue(o[c]);
												return <td key={c} title={value} className={index + 2 < effectiveFreeze ? "gx-xp-frozen" : undefined} style={{ ...columnStyle(c), ...frozenStyle(index + 2, false) }}>{value}</td>;
											})}
										</tr>
									);
								})}
							</tbody>
						</HTMLTable>
					</div>
					{previewOpen && previewObject && <ExplorerSelection selection={previewSelection} active={previewObject} type={type} choose={setPreviewKey} collapse={(trigger) => {
						if (trigger === document.activeElement) (tableRef.current?.querySelector<HTMLElement>(`tr[data-object-key="${CSS.escape(String(previewObject.__primaryKey))}"]`) ?? resultsRef.current)?.focus();
						setPreviewOpen(false);
					}} />}
					</div>
				)}
				{objs && filtered.length > 0 && tab === "charts" && !allKeys.length && <NonIdealState icon="timeline-bar-chart" title="No chartable properties" description="This object type has no properties to chart." />}
				{objs && filtered.length > 0 && tab === "charts" && allKeys.length > 0 && (
					<div className="gx-charts">
						{chartKeys.map((key) => (
							<section
								key={key}
								aria-label={`${label(key)} chart`}
								className={`gx-xp-slot${wideKeys.has(key) ? " gx-xp-wide" : ""}${dragging === key ? " gx-xp-dragging" : ""}`}
								onDragOver={(e) => dragging && e.preventDefault()}
								onDrop={() => dragging && moveChart(dragging, key)}
							>
								<span className="gx-xp-chart-tools">
									<Popover placement="bottom-end" modifiers={{ preventOverflow: { options: { altAxis: true, tether: false, padding: 4 } } }} {...(() => {
										const exit = columnMenuExit(`chart:${key}`);
										return {
											...exit,
											onOpening: (node: HTMLElement) => {
												chartMenuClosing.current.delete(key);
												chartMenuDismissTargets.current.delete(key);
												exit.onOpening(node);
											},
											onClose: (event: React.SyntheticEvent<HTMLElement>) => {
												if (chartMenuClosing.current.has(key)) return;
												chartMenuClosing.current.add(key);
												const source = event.nativeEvent ?? event;
												if (source.type === "mousedown" && source.target instanceof HTMLElement) chartMenuDismissTargets.current.set(key, source.target);
												if (source instanceof KeyboardEvent && source.key === "Escape") chartMenuTriggers.current.get(key)?.focus();
											},
											onClosing: (node: HTMLElement) => {
												const portal = node.closest<HTMLElement>(".bp6-portal");
												if (portal) portal.inert = true;
											},
											onClosed: (node: HTMLElement) => {
												exit.onClosed();
												chartMenuClosing.current.delete(key);
												const portal = node.closest<HTMLElement>(".bp6-portal");
												if (portal) portal.inert = false;
												const active = document.activeElement;
												const trigger = chartMenuTriggers.current.get(key);
												const destination = chartMenuDismissTargets.current.get(key);
												chartMenuDismissTargets.current.delete(key);
												if (active === document.body || node.contains(active) || active === trigger && destination) (destination ?? trigger)?.focus();
											},
										};
									})()} content={<Menu className="gx-xp-chart-menu" onKeyDownCapture={(event) => {
										if (event.key === "Escape" && (event.nativeEvent.isComposing || event.keyCode === 229)) event.stopPropagation();
									}} onClickCapture={(event) => {
										if (!chartMenuClosing.current.has(key)) return;
										event.preventDefault();
										event.stopPropagation();
									}}>{type && numericKeysOf(type).includes(key) ? <>
										<MenuItem text="Distribution" active={!statistics[statisticKey(key)]} onClick={() => configureStatistic(key)} />
										<MenuItem text="Single statistic" submenuProps={{ className: "gx-xp-chart-menu" }} popoverProps={{ modifiers: { preventOverflow: { options: { altAxis: true, tether: false, padding: 4 } } } }}>{aggregates.map((operation) => <MenuItem key={operation} text={operation} active={statistics[statisticKey(key)] === operation} onClick={() => configureStatistic(key, operation)} />)}</MenuItem>
										<MenuItem text="Statistics table" disabled={allKeys.length < 2} submenuProps={{ className: "gx-xp-chart-menu" }} popoverProps={{ modifiers: { preventOverflow: { options: { altAxis: true, tether: false, padding: 4 } } } }}>{allKeys.filter((property) => property !== key).map((property) => <MenuItem key={property} text={`Group by ${label(property)}`} onClick={() => configureStatistic(key, { group: property })} />)}</MenuItem>
									</> : <><MenuDivider title="Sort by" />{listOrders.map((order) => <MenuItem key={order} text={order} active={(listOrder[statisticKey(key)] ?? "Count descending") === order} onClick={() => setListOrder((previous) => ({ ...previous, [statisticKey(key)]: order }))} />)}</>}</Menu>}><Button ref={(node) => { if (node) chartMenuTriggers.current.set(key, node); else chartMenuTriggers.current.delete(key); }} size="small" variant="minimal" icon="cog" className="gx-xp-chart-x" aria-label={`Configure ${label(key)} chart`} onKeyDownCapture={(event) => { if (chartMenuClosing.current.has(key) && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); event.stopPropagation(); } }} onClickCapture={(event) => { if (chartMenuClosing.current.has(key)) { event.preventDefault(); event.stopPropagation(); } }} /></Popover>
									<Button size="small" variant="minimal" icon="arrow-left" className="gx-xp-chart-x" aria-label={`Move ${label(key)} chart earlier`} disabled={chartKeys.indexOf(key) === 0} onClick={() => shiftChart(key, -1)} />
									<Button size="small" variant="minimal" icon="arrow-right" className="gx-xp-chart-x" aria-label={`Move ${label(key)} chart later`} disabled={chartKeys.indexOf(key) === chartKeys.length - 1} onClick={() => shiftChart(key, 1)} />
									<Button size="small" variant="minimal" icon="cross" className="gx-xp-chart-x" aria-label={`Remove ${label(key)} chart`} onClick={(event) => {
										if (event.currentTarget === document.activeElement) (addChartTrigger.current ?? resultsRef.current)?.focus();
										setCharts(chartKeys.filter((k) => k !== key));
									}} />
								</span>
								{chartBody(key)}
								<button
									type="button"
									className="gx-xp-chart-resizer"
									aria-label={`Resize ${label(key)} chart`}
									aria-pressed={wideKeys.has(key)}
									aria-keyshortcuts="ArrowLeft ArrowRight"
									title="Drag right to span two columns, drag left to restore one column"
									draggable={false}
									onDragStart={(event) => { event.preventDefault(); event.stopPropagation(); }}
									onPointerDown={(event) => {
										if (event.button !== 0 || !event.isPrimary) return;
										event.preventDefault();
										event.stopPropagation();
										event.currentTarget.focus();
										chartResize.current = { x: event.clientX, pointer: event.pointerId };
										event.currentTarget.setPointerCapture(event.pointerId);
									}}
									onPointerUp={(event) => {
										const start = chartResize.current;
										if (!start || start.pointer !== event.pointerId || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
										const moved = event.clientX - start.x;
										chartResize.current = undefined;
										if (Math.abs(moved) > 24) resizeChart(key, moved > 0);
									}}
									onLostPointerCapture={() => { chartResize.current = undefined; }}
									onPointerCancel={() => { chartResize.current = undefined; }}
									onClick={(event) => { if (event.detail === 0) resizeChart(key, !wideKeys.has(key)); }}
									onKeyDown={(event) => {
										if (event.nativeEvent.isComposing || event.keyCode === 229 || event.nativeEvent.keyCode === 229 || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
										event.preventDefault();
										resizeChart(key, event.key === "ArrowRight");
									}}
								/>
							</section>
						))}
						<Popover
							placement="top"
							modifiers={{ preventOverflow: { options: { altAxis: true, tether: false, padding: 8 } } }}
							onOpening={(node) => {
								addChartClosing.current = false;
								addChartDismissTarget.current = undefined;
								const portal = node.closest<HTMLElement>(".bp6-portal");
								if (portal) portal.inert = false;
							}}
							onClose={(event) => {
								if (addChartClosing.current) return;
								addChartClosing.current = true;
								const source = event?.nativeEvent ?? event;
								if (source?.type === "mousedown" && source.target instanceof HTMLElement) addChartDismissTarget.current = source.target;
								if (source instanceof KeyboardEvent && source.key === "Escape") focusAfterPopoverEscape(addChartTrigger.current);
							}}
							onClosing={(node) => {
								const portal = node.closest<HTMLElement>(".bp6-portal");
								if (portal) portal.inert = true;
							}}
							onClosed={(node) => {
								addChartClosing.current = false;
								const portal = node.closest<HTMLElement>(".bp6-portal");
								if (portal) portal.inert = false;
								const active = document.activeElement;
								const destination = addChartDismissTarget.current;
								addChartDismissTarget.current = undefined;
								if (active === document.body || node.contains(active) || (active === addChartTrigger.current && destination)) (destination?.isConnected ? destination : addChartTrigger.current)?.focus();
							}}
							content={
								<div className="gx-xp-add gx-xp-chart-picker" onKeyDownCapture={(event) => {
									if (event.key === "Escape") {
										if (event.nativeEvent.isComposing || event.keyCode === 229) {
											event.stopPropagation();
											return;
										}
										addChartClosing.current = true;
										const portal = event.currentTarget.closest<HTMLElement>(".bp6-portal");
										if (portal) portal.inert = true;
										focusAfterPopoverEscape(addChartTrigger.current);
									}
									if (addChartClosing.current && event.key === "Tab") addChartTrigger.current?.focus();
								}}>
									<InputGroup small autoFocus leftIcon="search" placeholder="Search properties" aria-label="Search chart properties" value={addQuery} onValueChange={setAddQuery} />
									<Menu className="gx-xp-add-list">
										{addable.length === 0 && <MenuItem disabled text={allKeys.every((key) => chartKeys.includes(key)) ? "Every property is charted" : "No matching properties"} />}
										{addable.map((key) => (
											<MenuItem key={key} icon={propertyIcon(type?.properties[key]?.dataType.type ?? "string")} text={label(key)} onClick={() => { if (!addChartClosing.current) setCharts([...chartKeys, key]); }} />
										))}
									</Menu>
								</div>
							}
						>
							<Button ref={addChartTrigger} className="gx-xp-add-card" variant="outlined" icon="plus" text="Add chart" onBlur={clearPopoverEscape} onKeyDownCapture={(event) => suppressPopoverActivation(event, addChartClosing.current)} onClickCapture={(event) => { clearPopoverEscape(event); if (addChartClosing.current && event.detail === 0) { event.preventDefault(); event.stopPropagation(); } }} />
						</Popover>
					</div>
				)}
			</section>
			<aside
				className="gx-panel gx-panel-right gx-xp"
				aria-label="Filter path and links"
				onFocus={(e) => {
					const rail = e.currentTarget;
					const footer = rail.lastElementChild;
					if (!footer || e.target === rail || footer.contains(e.target)) return;
					const overlap = e.target.getBoundingClientRect().bottom - footer.getBoundingClientRect().top;
					if (overlap > 0) rail.scrollTop += Math.ceil(overlap);
				}}
			>
				<div className="gx-xp-title">
					<Button variant="minimal" icon={<img className="gx-exploration-glyph" alt="" width={16} height={16} src={explorationGlyph} />} aria-label="Start a new exploration" title={typeof file?.title === "string" && file.title ? file.title : "New exploration"} text={typeof file?.title === "string" && file.title ? file.title : "New exploration"} onClick={() => openType(typeName)} />
				</div>
				<div className="gx-xp-source">
					<IconFor name={visualOf(startType?.apiName, startType).icon} color={visualOf(startType?.apiName, startType).color} />
					<span title={sourceText}>{sourceText}</span>
				</div>
				<div className="gx-section-title">
					<span>Filter path</span>
					<span className="gx-xp-actions">
						{path.length ? <Button size="small" variant="minimal" className="gx-xp-clear" text="Clear all" onClick={() => { propertySearchRef.current?.focus(); apply([]); }} /> : null}
						<ExplorerTooltip compact placement="bottom" disabled={!done.length} content="Undo">
							<span className="gx-tip-target">
								<Button ref={undoRef} size="small" variant="minimal" icon="undo" aria-label="Undo" disabled={!done.length} onClick={undo} />
							</span>
						</ExplorerTooltip>
						<ExplorerTooltip compact placement="bottom" disabled={!undone.length} content="Redo">
							<span className="gx-tip-target">
								<Button ref={redoRef} size="small" variant="minimal" icon="redo" aria-label="Redo" disabled={!undone.length} onClick={redo} />
							</span>
						</ExplorerTooltip>
					</span>
				</div>
				<div className="gx-xp-steps">
					{!path.length && <p className="gx-xp-hint">Click a value in a chart to filter, or pick a linked object type to pivot.</p>}
					{path.map((step, i) => (
						<div key={`${step.kind}-${i}`} className="gx-xp-step">
							<div className="gx-xp-step-head">
								<IconFor name={step.kind === "link" ? "flows" : step.kind === "has" ? (step.without ? "filter-remove" : "filter-keep") : step.kind === "linkedTo" ? (step.exclude ? "filter-remove" : "filter-keep") : step.kind === "keyword" ? "search-text" : step.kind === "values" && step.exclude ? "filter-remove" : "filter-keep"} size={step.kind === "link" || step.kind === "keyword" ? 12 : 14} />
								{step.kind === "keyword" && !readOnly ? <KeywordStep step={step} label={describeStep(step, (key) => labelFor(types.find((t) => t.apiName === typeAt(typeName, path.slice(0, i))), key))} properties={Object.entries(types.find((t) => t.apiName === typeAt(typeName, path.slice(0, i)))?.properties ?? {}).map(([key, def]) => ({ key, label: def.displayName ?? humanize(key) }))} onChange={(next) => apply(path.map((s, j) => (j === i ? next : s)))} /> : <span className="gx-xp-step-text">{describeStep(step, (key) => labelFor(types.find((t) => t.apiName === typeAt(typeName, path.slice(0, i))), key))}</span>}
								<ExplorerTooltip compact placement="top" content="Remove step">
									<Button size="small" variant="minimal" icon={<Icon icon="cross" size={10} />} aria-label={`Remove step ${i + 1}`} onClick={() => { propertySearchRef.current?.focus(); apply(removeStep(path, i)); }} />
								</ExplorerTooltip>
							</div>
							{result?.counts[i] && (
								<div className="gx-xp-count">
									<span>Objects</span>
									<span>{`${result.counts[i][0].toLocaleString()} > ${result.counts[i][1].toLocaleString()}`}</span>
								</div>
							)}
						</div>
					))}
				</div>
				<div className="gx-section-title">
					<span>Linked objects</span>
				</div>
				<div className="gx-xp-links" tabIndex={-1}>
					{links === undefined && <output className="gx-xp-hint">Loading linked object types</output>}
					{links === null && (
						<>
							<p className="gx-xp-hint" role="alert">Could not load linked object types</p>
							<Button size="small" variant="minimal" text="Try again" onClick={(event) => { event.currentTarget.closest<HTMLElement>(".gx-xp-links")?.focus(); setLinkAttempt((n) => n + 1); }} />
						</>
					)}
					{links?.length === 0 && <p className="gx-xp-hint">This object type has no links.</p>}
					{links?.map((link) => {
						const target = types.find((t) => t.apiName === link.objectTypeApiName);
						const has = (without: boolean) => apply([...path, { kind: "has", link: link.apiName, label: link.displayName, to: link.objectTypeApiName, ...(without ? { without } : {}) }]);
						return (
							<ContextMenu
								key={link.apiName}
								className="gx-xp-link-target"
								content={
									<Menu>
										<MenuItem icon="filter-keep" text={`Keep objects with ${link.displayName}`} onClick={() => has(false)} />
										<MenuItem icon="filter-remove" text={`Keep objects without ${link.displayName}`} onClick={() => has(true)} />
										<MenuDivider />
										<MenuItem icon="filter" text={`Filter by ${link.displayName}`} disabled={!objs} onClick={() => setLinkFilter(link)} />
									</Menu>
								}
								popoverProps={{ popoverClassName: "gx-xp-link-context", onOpening: (node) => { const portal = node.closest<HTMLElement>(".bp6-portal"); if (portal) portal.inert = false; }, onClosing: (node) => { const portal = node.closest<HTMLElement>(".bp6-portal"); if (portal) portal.inert = true; }, onClosed: (node) => { const portal = node.closest<HTMLElement>(".bp6-portal"); if (portal) portal.inert = false; } }}
							>
								<Button
									variant="minimal"
									className="gx-xp-link"
									title={link.displayName}
									onClick={(event) => { if (event.currentTarget === document.activeElement) resultsRef.current?.focus(); apply([...path, { kind: "link", link: link.apiName, label: link.displayName, to: link.objectTypeApiName }]); }}
								>
									<IconFor name={visualOf(target?.apiName, target).icon} color={visualOf(target?.apiName, target).color} />
									<span className="gx-xp-link-text">{link.displayName}</span>
									<IconFor name="arrow-right" size={12} />
								</Button>
							</ContextMenu>
						);
					})}
				</div>
				{linkFilter && objs && (
					<LinkFilterDialog
						from={currentName}
						objs={filtered}
						link={linkFilter}
						target={types.find((t) => t.apiName === linkFilter.objectTypeApiName)}
						onClose={() => setLinkFilter(undefined)}
						onApply={(keys, titles, exclude, property) => {
							setLinkFilter(undefined);
							apply([...path, { kind: "linkedTo", link: linkFilter.apiName, label: linkFilter.displayName, to: linkFilter.objectTypeApiName, keys, titles, ...(exclude ? { exclude } : {}), ...(property ? { property: property.key, propertyLabel: property.label } : {}) }]);
						}}
					/>
				)}
				<div className="gx-explorer-results-foot">
					<div className="gx-section-title">
						<span>Results</span>
						<span className="gx-muted">{filtered.length.toLocaleString()}</span>
					</div>
					<Button
						size="small"
						intent="primary"
						fill
						className="gx-explorer-view-results"
						text={`View results (${filtered.length.toLocaleString()})`}
						onClick={() => {
							setTab("table");
							requestAnimationFrame(() => {
								resultsRef.current?.scrollIntoView({ inline: "start", block: "nearest" });
								tableRef.current?.scrollTo({ top: 0, left: 0 });
								const firstRow = tableRef.current?.querySelector<HTMLElement>("tbody tr");
								(firstRow ?? resultsRef.current)?.focus({ preventScroll: true });
							});
						}}
					/>
				</div>
			</aside>
		</div>
	);
};
