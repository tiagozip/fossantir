import { gothamHref } from "./paths";
import { Breadcrumbs, Button, Dialog, DialogBody, DialogFooter, EditableText, InputGroup, Menu, MenuDivider, MenuItem, NonIdealState, Popover, Spinner } from "@blueprintjs/core";
import type { IconName } from "@blueprintjs/icons";
import { createContext, type KeyboardEvent, type ReactNode, type RefObject, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { type FileKind, fileKinds } from "../../server/lib/gotham-kinds";
import { type Saved, saved, saveNextInto } from "./api";
import { IconFor, navigate, runCommand } from "./ui";

const ROOT = "ri.compass.main.folder.0";
const HOME = "ri.compass.main.folder.home";

type Resource = { rid: string; name: string; type: string; path?: string; namedAncestors?: { rid: string; name: string }[] };
export type ArtifactFile = { kind: FileKind; rid?: string; onRename: (name: string) => void };

export const FileContext = createContext<(file: ArtifactFile | undefined) => void>(() => undefined);

const compass = async <T,>(path: string, init?: RequestInit): Promise<T> => {
	const response = await fetch(`/compass/api${path}`, { ...init, credentials: "same-origin", headers: { "content-type": "application/json" } });
	if (!response.ok) throw new Error(response.status === 409 ? "An item with this name already exists here" : response.status === 403 ? "You don't have permission to do that" : `Compass returned ${response.status}`);
	if (response.status === 204) return undefined as T;
	return response.json() as Promise<T>;
};

const compassHref = (rid: string) => `/workspace/compass/view/${rid}?foundry=1`;
const isContainer = (r: Resource) => r.type === "folder" || r.type === "project";
const openHref = (kind: FileKind, rid: string) => `${gothamHref(fileKinds[kind].app)}?${fileKinds[kind].param}=${encodeURIComponent(rid)}`;

const setParam = (param: string, value?: string) => {
	const params = new URLSearchParams(location.search);
	if ((params.get(param) ?? undefined) === value) return;
	if (value) params.set(param, value);
	else params.delete(param);
	const query = params.toString();
	history.replaceState(history.state, "", `${location.pathname}${query ? `?${query}` : ""}${location.hash}`);
};

export const focusTitle = () => {
	const attempt = (left: number) => {
		const title = document.querySelector<HTMLElement>(".gx-bar-artifact .gx-artifact-title.bp6-editable-text");
		if (title) {
			title.focus();
			return;
		}
		if (left > 0) requestAnimationFrame(() => attempt(left - 1));
	};
	setTimeout(() => attempt(30), 350);
};

export const useArtifactFile = (kind: FileKind, rid: string | undefined, onOpen: (item: Saved) => void, onRename: (name: string) => void, onError?: (error: unknown) => void, ownsEntry?: () => boolean) => {
	const set = useContext(FileContext);
	const handlers = useRef({ onOpen, onRename, onError, ownsEntry });
	handlers.current = { onOpen, onRename, onError, ownsEntry };
	const current = useRef(rid);
	const requestGeneration = useRef(0);
	const inFlight = useRef<{ wanted: string; generation: number }>();
	const { param } = fileKinds[kind];
	useEffect(() => {
		set({ kind, rid, onRename: (name) => handlers.current.onRename(name) });
		return () => set(undefined);
	}, [set, kind, rid]);
	useEffect(() => {
		if (handlers.current.ownsEntry && !handlers.current.ownsEntry()) return;
		const previous = current.current;
		current.current = rid;
		if (rid) setParam(param, rid);
		else if (previous && new URLSearchParams(location.search).get(param) === previous) setParam(param, undefined);
	}, [param, rid]);
	const fetchOne = useCallback(
		(force: boolean) => {
			const wanted = new URLSearchParams(location.search).get(param);
			if (wanted && !force && inFlight.current?.wanted === wanted && inFlight.current.generation === requestGeneration.current) return;
			const generation = ++requestGeneration.current;
			inFlight.current = undefined;
			if (!wanted || (!force && wanted === current.current)) return;
			inFlight.current = { wanted, generation };
			saved
				.get(kind, wanted)
				.then((item) => {
					if (inFlight.current?.generation === generation) inFlight.current = undefined;
					if (generation !== requestGeneration.current || new URLSearchParams(location.search).get(param) !== wanted) return;
					handlers.current.onOpen(item);
				})
				.catch((error) => {
					if (inFlight.current?.generation === generation) inFlight.current = undefined;
					if (generation !== requestGeneration.current || new URLSearchParams(location.search).get(param) !== wanted) return;
					handlers.current.onError?.(error);
				});
		},
		[kind, param],
	);
	useEffect(() => {
		const load = () => fetchOne(false);
		load();
		addEventListener("popstate", load);
		return () => {
			requestGeneration.current++;
			inFlight.current = undefined;
			removeEventListener("popstate", load);
		};
	}, [fetchOne]);
	return { reload: () => fetchOne(true) };
};

const blockComposingEscape = (event: KeyboardEvent) => {
	if ((event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) && event.key === "Escape") event.stopPropagation();
};

const FolderPicker = ({ open, heading, action, start, onClose, onClosed, onPick }: { open: boolean; heading: string; action: string; start?: string; onClose: () => void; onClosed?: () => void; onPick: (rid: string) => Promise<void> }) => {
	const [folder, setFolder] = useState<Resource>();
	const [children, setChildren] = useState<Resource[]>();
	const [selected, setSelected] = useState<string>();
	const [busy, setBusy] = useState(false);
	const [failure, setFailure] = useState("");
	const [failedFolder, setFailedFolder] = useState<string>();
	const cancelButton = useRef<HTMLButtonElement>(null);
	const actionButton = useRef<HTMLButtonElement>(null);
	const restoreActionFocus = useRef(false);
	useLayoutEffect(() => {
		if (busy || !restoreActionFocus.current) return;
		restoreActionFocus.current = false;
		if (open && failure && document.activeElement === document.body) actionButton.current?.focus();
	}, [busy, failure, open]);
	const browseGeneration = useRef(0);
	const isBusy = useRef(false);
	const go = async (rid: string) => {
		if (isBusy.current) return;
		const generation = ++browseGeneration.current;
		setChildren(undefined);
		setSelected(undefined);
		setFailure("");
		setFailedFolder(undefined);
		try {
			const [resource, page] = await Promise.all([compass<Resource>(`/resources/${rid}`), compass<{ values: Resource[] }>(`/folders/${rid}/children?limit=500`)]);
			if (generation !== browseGeneration.current) return;
			setFolder(resource);
			setChildren(page.values.filter(isContainer).sort((a, b) => a.name.localeCompare(b.name)));
		} catch (e) {
			if (generation !== browseGeneration.current) return;
			setFailedFolder(rid);
			setFailure((e as Error).message);
		}
	};
	const browse = useRef(go);
	browse.current = go;
	useEffect(() => {
		if (!open) {
			setFolder(undefined);
			setChildren(undefined);
			setSelected(undefined);
			setFailure("");
			setFailedFolder(undefined);
			return;
		}
		browse.current(start ?? HOME);
		return () => {
			browseGeneration.current++;
		};
	}, [open, start]);
	const target = children && (selected ?? folder?.rid);
	const pick = async () => {
		if (!target || isBusy.current) return;
		isBusy.current = true;
		restoreActionFocus.current = document.activeElement === actionButton.current;
		setBusy(true);
		setFailure("");
		try {
			await onPick(target);
			onClose();
		} catch (e) {
			setFailure((e as Error).message);
		} finally {
			isBusy.current = false;
			setBusy(false);
		}
	};
	return (
		<Dialog isOpen={open} onClose={onClose} onClosed={onClosed} canEscapeKeyClose={!busy} canOutsideClickClose={!busy} isCloseButtonShown={!busy} title={heading} icon="folder-open" className="bp6-dark gx-file-dialog">
			<DialogBody onKeyDownCapture={blockComposingEscape}>
				<Breadcrumbs className="gx-file-crumbs" popoverProps={{ popoverClassName: "gx-file-crumb-menu", modifiers: { preventOverflow: { options: { altAxis: true, padding: 8 } } } }} items={(folder?.namedAncestors ?? []).map((a) => ({ text: a.rid === ROOT ? "Foundry" : a.name, icon: a.rid === ROOT ? "home" : "folder-close", href: busy ? undefined : compassHref(a.rid), disabled: busy, onClick: (event) => {
					event.preventDefault();
					void go(a.rid);
				} }))} />
				<div className="gx-file-list">
					{!children && !failure && <Spinner size={20} />}
					{children?.length === 0 && <NonIdealState icon="folder-close" description="No folders here" />}
					{children && children.length > 0 && (
						<Menu onKeyDownCapture={blockComposingActivation} onKeyDown={navigateMenu}>
							{children.map((c) => (
								<MenuItem
									key={c.rid}
									icon={c.type === "project" ? "projects" : "folder-close"}
									text={c.name}
									htmlTitle={c.name}
									active={selected === c.rid}
									disabled={busy}
									labelElement={<IconFor name="chevron-right" size={14} />}
									onClick={() => { if (!busy) setSelected(c.rid); }}
									onDoubleClick={() => { if (!busy) void go(c.rid); }}
								/>
							))}
						</Menu>
					)}
				</div>
				{failure && <p className="gx-file-error" role="alert">{failure}</p>}
				{failedFolder && <Button variant="minimal" size="small" text="Retry" disabled={busy} onClick={(event) => {
					if (event.currentTarget === document.activeElement) cancelButton.current?.focus();
					void go(failedFolder);
				}} />}
			</DialogBody>
			<DialogFooter
				onKeyDownCapture={blockComposingEscape}
				minimal
				actions={
					<>
						{selected && <Button text="Open folder" disabled={busy} onClick={(event) => {
							if (event.currentTarget === document.activeElement) cancelButton.current?.focus();
							void go(selected);
						}} />}
						<Button ref={cancelButton} text="Cancel" disabled={busy} onClick={onClose} />
						<Button ref={actionButton} intent="primary" text={action} loading={busy} disabled={!target} onClick={pick} />
					</>
				}
			/>
		</Dialog>
	);
};

const OpenDialog = ({ open, kind, onClose, onClosed }: { open: boolean; kind: FileKind; onClose: () => void; onClosed?: () => void }) => {
	const [query, setQuery] = useState({ text: "" });
	const [results, setResults] = useState<Resource[]>();
	const [failure, setFailure] = useState("");
	const input = useRef<HTMLInputElement>(null);
	const { type, label } = fileKinds[kind];
	useEffect(() => {
		if (!open) return;
		let live = true;
		setResults(undefined);
		setFailure("");
		const timer = setTimeout(async () => {
			try {
				const found = await compass<{ result: Resource }[]>("/search?limit=100", {
					method: "POST",
					body: JSON.stringify({ text: query.text.trim(), filter: { and: [{ type }, { trashStatus: "NOT_TRASHED" }] } }),
				});
				if (!live) return;
				setFailure("");
				setResults(found.map((f) => f.result));
			} catch (error) {
				if (!live) return;
				setFailure((error as Error).message);
				setResults([]);
			}
		}, 150);
		return () => {
			live = false;
			clearTimeout(timer);
		};
	}, [open, query, type]);
	return (
		<Dialog isOpen={open} onClose={onClose} onClosed={onClosed} title={`Open ${label}`} icon="folder-shared-open" className="bp6-dark gx-file-dialog">
			<DialogBody onKeyDownCapture={blockComposingEscape}>
				<InputGroup inputRef={input} leftIcon="search" placeholder="Search by name" value={query.text} onChange={(e) => setQuery({ text: e.target.value })} autoFocus />
				<div className="gx-file-list">
					{!results && <Spinner size={20} />}
					{results && failure && <NonIdealState icon="warning-sign" title="Could not load items" description={failure} action={<Button text="Retry" onClick={() => { input.current?.focus(); setQuery((current) => ({ ...current })); }} />} />}
					{results?.length === 0 && !failure && <NonIdealState icon="search" description="Nothing found" />}
					{results && results.length > 0 && (
						<Menu onKeyDownCapture={blockComposingActivation} onKeyDown={navigateMenu}>
							{results.map((r) => {
								const folderPath = r.path?.split("/").slice(0, -1).join("/") || "/";
								return (
									<MenuItem
										key={r.rid}
										icon={fileKinds[kind].icon}
										text={r.name}
										htmlTitle={r.name}
										labelElement={<span title={folderPath}>{folderPath}</span>}
										onClick={() => {
											onClose();
											navigate(openHref(kind, r.rid));
										}}
									/>
								);
							})}
						</Menu>
					)}
				</div>
			</DialogBody>
		</Dialog>
	);
};

const copyLink = () => navigator.clipboard?.writeText(location.href).catch(() => {});

const enabledMenuItems = (menu: HTMLElement) => Array.from(menu.querySelectorAll<HTMLElement>("[role=menuitem]:not([aria-disabled=true]):not(.bp6-disabled)"));
const blockComposingActivation = (event: KeyboardEvent) => {
	if ((event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) && (event.key === "Enter" || event.key === " ")) event.stopPropagation();
};
const focusFirstMenuItem = (node: HTMLElement) => enabledMenuItems(node)[0]?.focus();
const navigateMenu = (event: KeyboardEvent<HTMLUListElement>) => {
	if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
	if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
	const items = enabledMenuItems(event.currentTarget);
	if (!items.length) return;
	event.preventDefault();
	const current = items.indexOf(document.activeElement as HTMLElement);
	const next = event.key === "Home" || (current < 0 && event.key === "ArrowDown") ? 0 : event.key === "End" || (current < 0 && event.key === "ArrowUp") ? items.length - 1 : (current + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
	items[next].focus();
};

const ArtifactActions = ({ button, children }: { button: RefObject<HTMLButtonElement>; children: ReactNode }) => {
	const [isOpen, setOpen] = useState(false);
	const menu = useRef<HTMLUListElement>(null);
	const surface = useRef<HTMLElement>();
	useEffect(() => {
		if (!isOpen) return;
		const close = (event: globalThis.KeyboardEvent) => {
			if (event.isComposing || event.keyCode === 229) return;
			if (event.key !== "Escape" && event.key !== "Tab") return;
			const target = event.target;
			const inMenu = target instanceof Node && surface.current?.contains(target);
			const atTrigger = target instanceof Node && (button.current?.contains(target) || target === document.body);
			if (!inMenu && !atTrigger) {
				setOpen(false);
				return;
			}
			if (event.key === "Escape") {
				event.preventDefault();
				event.stopPropagation();
			}
			button.current?.focus();
			if (surface.current) surface.current.inert = true;
			flushSync(() => setOpen(false));
		};
		addEventListener("keydown", close, true);
		return () => removeEventListener("keydown", close, true);
	}, [button, isOpen]);
	const activationKey = (event: KeyboardEvent) => event.key === "Enter" || event.key === " ";
	return (
		<Popover
			minimal
			placement="bottom-start"
			isOpen={isOpen}
			autoFocus={false}
			enforceFocus={false}
			canEscapeKeyClose={false}
			shouldReturnFocusOnClose={false}
			onInteraction={(open, event) => {
				if (!open && event?.target instanceof Node && menu.current?.contains(event.target)) button.current?.focus();
				setOpen(open);
			}}
			onOpening={(node) => { surface.current = node; node.inert = false; }}
			onClosing={(node) => { node.inert = true; }}
			onOpened={focusFirstMenuItem}
			content={<Menu ulRef={menu} tabIndex={-1} className="gx-shell-menu gx-artifact-list-frame" onKeyDownCapture={blockComposingActivation} onKeyDown={navigateMenu}>{children}</Menu>}
		>
			<Button
				ref={button}
				active={isOpen}
				variant="minimal"
				className="gx-bar-mini"
				icon="caret-down"
				aria-label="Artifact actions"
				onKeyDownCapture={(event) => {
					if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
						if (activationKey(event)) { event.preventDefault(); event.stopPropagation(); }
						return;
					}
					if (!activationKey(event)) return;
					event.preventDefault();
					event.stopPropagation();
					if (!event.repeat) setOpen(!isOpen);
				}}
				onKeyUpCapture={(event) => {
					if (!activationKey(event)) return;
					event.preventDefault();
					event.stopPropagation();
				}}
			/>
		</Popover>
	);
};

export const FileBar = ({ file, title, icon, children, menuKey, canSave = true, canSaveTo = true }: { file?: ArtifactFile; title: string; icon: IconName; children?: ReactNode; menuKey?: number; canSave?: boolean; canSaveTo?: boolean }) => {
	const [draft, setDraft] = useState(title);
	const [locationResource, setLocationResource] = useState<{ rid: string; resource: Resource }>();
	const locationRequest = useRef(0);
	const renameRequest = useRef(0);
	const [dialog, setDialog] = useState<{ kind: "save" | "move" | "open"; ownerRid?: string }>();
	const [failure, setFailure] = useState("");
	const artifactButton = useRef<HTMLButtonElement>(null);
	const returnDialogFocus = useRef<HTMLElement>();
	const restoreDialogFocus = () => {
		const target = returnDialogFocus.current ?? artifactButton.current;
		returnDialogFocus.current = undefined;
		requestAnimationFrame(() => {
			if (document.activeElement === document.body) target?.focus();
		});
	};
	const rid = file?.rid;
	if (dialog && dialog.ownerRid !== rid) setDialog(undefined);
	const currentDialog = dialog?.ownerRid === rid ? dialog?.kind : undefined;
	const activeFile = useRef(file);
	useLayoutEffect(() => {
		activeFile.current = file;
		return () => { activeFile.current = undefined; };
	}, [file]);
	const activeRid = useRef(rid);
	activeRid.current = rid;
	useEffect(() => () => { activeRid.current = undefined; renameRequest.current++; }, []);
	useEffect(() => setDraft(title), [title]);
	const refresh = (target = rid) => {
		const request = ++locationRequest.current;
		if (!target) {
			setLocationResource(undefined);
			return;
		}
		compass<Resource>(`/resources/${target}`)
			.then((resource) => {
				if (locationRequest.current === request) setLocationResource({ rid: target, resource });
			})
			.catch(() => {
				if (locationRequest.current === request) setLocationResource(undefined);
			});
	};
	const reload = useRef(refresh);
	reload.current = refresh;
	useEffect(() => {
		setFailure("");
		reload.current(rid);
	}, [rid]);
	useEffect(() => {
		if (!file) return;
		const listen = (event: Event) => {
			if ((event as CustomEvent<string>).detail !== "open") return;
			returnDialogFocus.current = document.querySelector<HTMLElement>(".gx-bar-menus .gx-bar-menu.bp6-active, .gx-bar-menus .gx-bar-menu.bp6-popover-open") ?? undefined;
			setDialog({ kind: "open", ownerRid: activeRid.current });
		};
		addEventListener("gotham:command", listen);
		return () => removeEventListener("gotham:command", listen);
	}, [file]);
	useEffect(() => {
		if (!failure) return;
		const timer = setTimeout(() => setFailure(""), 4000);
		return () => clearTimeout(timer);
	}, [failure]);
	const rename = async (value: string) => {
		const name = value.trim().replaceAll("/", "-");
		if (!file || !name || name === title) {
			setDraft(title);
			return;
		}
		const request = ++renameRequest.current;
		setFailure("");
		try {
			if (rid && file.kind !== "decks") await compass(`/resources/${rid}/name`, { method: "POST", body: JSON.stringify({ name }) });
			const current = activeFile.current;
			if (!current || current.rid !== rid || current.kind !== file.kind || request !== renameRequest.current) return;
			current.onRename(name);
			refresh();
		} catch (e) {
			if (activeFile.current !== file || request !== renameRequest.current) return;
			setFailure((e as Error).message);
			setDraft(title);
		}
	};
	const saveInto = async (parent: string) => {
		if (!file) return;
		if (rid) {
			await compass("/resources/move", { method: "POST", body: JSON.stringify({ destinationRid: parent, resourceRids: [rid] }) });
			if (activeRid.current !== rid) return;
			refresh();
			runCommand("save");
			return;
		}
		saveNextInto(parent);
		runCommand("save");
		saveNextInto();
	};
	const move = async (parent: string) => {
		if (!rid) return;
		await compass("/resources/move", { method: "POST", body: JSON.stringify({ destinationRid: parent, resourceRids: [rid] }) });
		refresh();
	};
	const resource = locationResource && locationResource.rid === rid ? locationResource.resource : undefined;
	const crumbs = (resource?.namedAncestors ?? []).slice(0, -1).filter((a) => a.rid !== ROOT);
	const parent = crumbs.at(-1)?.rid;
	return (
		<div className="gx-bar-seg gx-bar-artifact">
			<span className="gx-artifact-icon">
				<IconFor name={file ? fileKinds[file.kind].icon : icon} size={14} />
			</span>
			{crumbs.length > 0 && (
				<nav className="gx-artifact-crumbs" aria-label="Location in Compass">
					{crumbs.map((c) => (
						<span key={c.rid} className="gx-artifact-crumb">
							<a href={compassHref(c.rid)}>{c.name}</a>
							<IconFor name="chevron-right" size={12} />
						</span>
					))}
				</nav>
			)}
			{file ? (
				<EditableText className="gx-artifact-title" value={draft} onChange={setDraft} onConfirm={rename} onCancel={() => setDraft(title)} selectAllOnFocus maxLength={200} customInputAttributes={{ "aria-label": "Title" }} />
			) : (
				<span className="gx-artifact-title" title={title}>{title}</span>
			)}
			{failure && <span className="gx-file-error" role="alert">{failure}</span>}
			{children}
			<ArtifactActions key={menuKey} button={artifactButton}>
				<MenuItem icon="floppy-disk" text="Save" disabled={!canSave} onClick={() => runCommand("save")} />
				{file && (
					<>
						<MenuItem icon="folder-new" text="Save to…" disabled={!canSaveTo} onClick={() => { returnDialogFocus.current = artifactButton.current ?? undefined; setDialog({ kind: "save", ownerRid: rid }); }} />
						<MenuItem icon="folder-shared-open" text="Open…" onClick={() => { returnDialogFocus.current = artifactButton.current ?? undefined; setDialog({ kind: "open", ownerRid: rid }); }} />
						<MenuItem icon="move" text="Move…" disabled={!rid} onClick={() => { returnDialogFocus.current = artifactButton.current ?? undefined; setDialog({ kind: "move", ownerRid: rid }); }} />
						{rid && <MenuItem icon="application" text="Show in Compass" href={compassHref(parent ?? HOME)} />}
					</>
				)}
				<MenuDivider />
				<MenuItem icon="link" text="Copy link" onClick={copyLink} />
				<MenuItem icon="share" text="Open in new window" onClick={() => open(location.href, "_blank", "noopener")} />
			</ArtifactActions>
			{file && (
				<>
					<FolderPicker open={currentDialog === "save" || currentDialog === "move"} heading={currentDialog === "move" ? `Move ${title}` : `Save ${title} to`} action={currentDialog === "move" ? "Move here" : "Save here"} start={parent} onClose={() => setDialog(undefined)} onClosed={restoreDialogFocus} onPick={currentDialog === "move" ? move : saveInto} />
					<OpenDialog open={currentDialog === "open"} kind={file.kind} onClose={() => setDialog(undefined)} onClosed={restoreDialogFocus} />
				</>
			)}
		</div>
	);
};
