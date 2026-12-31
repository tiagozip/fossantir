import { Button, Dialog, DialogBody, DialogFooter, HTMLSelect, InputGroup, Spinner } from "@blueprintjs/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { type Saved, saved } from "./api";
import { composingKey } from "./browser-keys";

export type BrowserListMember = { id: string; title: string; source?: string };

export const BrowserLists = ({ members, onClose, create, remove = false }: { members: BrowserListMember[]; onClose: () => void; create: boolean; remove?: boolean }) => {
	const [lists, setLists] = useState<Saved[]>();
	const [creating, setCreating] = useState(create);
	const [loadError, setLoadError] = useState(false);
	const [loading, setLoading] = useState(true);
	const loadLock = useRef(false);
	const retry = useRef<HTMLElement>(null);
	const [selected, setSelected] = useState("");
	const [name, setName] = useState("");
	const [pending, setPending] = useState(false);
	const [error, setError] = useState("");
	const lock = useRef(false);
	const mounted = useRef(true);
	const body = useRef<HTMLDivElement>(null);
	useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
	const placeFocus = useCallback(() => {
		if (creating || loading || loadError || !body.current) return;
		const previous = retry.current;
		const active = document.activeElement;
		const settled = !previous || !previous.isConnected;
		const unplaced = active === document.body || (active instanceof Element && active.classList.contains("bp6-overlay-start-focus-trap"));
		if (!settled || !unplaced) return;
		retry.current = null;
		const control = lists?.length ? "select" : !remove ? "button" : undefined;
		const target = control ? body.current.querySelector<HTMLElement>(control) : body.current.closest(".bp6-dialog")?.querySelector<HTMLButtonElement>(".bp6-dialog-footer button:not([disabled])");
		(target ?? body.current).focus();
	}, [creating, lists, loadError, loading, remove]);
	useEffect(() => {
		placeFocus();
	}, [placeFocus]);
	const load = useCallback(() => {
		if (loadLock.current) return;
		loadLock.current = true;
		setLoading(true);
		saved.list("lists").then((value) => { setLists(value); setLoadError(false); }).catch(() => setLoadError(true)).finally(() => { loadLock.current = false; setLoading(false); });
	}, []);
	useEffect(() => {
		if (!creating) load();
	}, [creating, load]);
	const submit = async () => {
		if (lock.current || (creating ? !name.trim() : !selected)) return;
		const focused = document.activeElement;
		const trigger = focused instanceof HTMLElement && focused.closest(".gx-br-list-dialog") ? focused : undefined;
		const hadDialogFocus = !!trigger;
		lock.current = true;
		setPending(true);
		setError("");
		let failed = false;
		try {
			if (creating) await saved.create("lists", { title: name.trim(), members });
			else {
				const list = await saved.get("lists", selected);
				const previous = (list.members ?? []) as BrowserListMember[];
				const ids = new Set(members.map((member) => member.id));
				const combined = remove ? previous.filter((item) => !ids.has(item.id)) : [...previous, ...members].filter((item, i, all) => all.findIndex((other) => other.id === item.id) === i);
				await saved.update("lists", selected, { members: combined });
			}
			if (mounted.current) onClose();
		} catch {
			failed = true;
			if (mounted.current) setError("Could not save the list. Try again.");
		} finally {
			lock.current = false;
			if (mounted.current) setPending(false);
		}
		if (failed && hadDialogFocus && mounted.current) {
			requestAnimationFrame(() => requestAnimationFrame(() => {
				const active = document.activeElement;
				const lost = !active || active === document.body || active === body.current || (active instanceof Element && active.classList.contains("bp6-overlay-start-focus-trap"));
				if (!lost) return;
				const fallback = body.current?.querySelector<HTMLElement>(creating ? "input:not([disabled])" : "select:not([disabled])");
				(trigger?.isConnected && !trigger.hasAttribute("disabled") ? trigger : fallback)?.focus();
			}));
		}
	};
	return (
		<Dialog isOpen onOpened={placeFocus} title={creating ? "New list" : remove ? "Remove from list" : "Add to list"} onClose={() => !pending && onClose()} isCloseButtonShown={!pending} canEscapeKeyClose={!pending} canOutsideClickClose={!pending} className="bp6-dark gx-br-list-dialog">
			<DialogBody ref={body} tabIndex={-1}>
				{error && <p role="alert">{error}</p>}
				{creating ? <InputGroup aria-label="List name" value={name} onValueChange={setName} onKeyDown={(event) => { if (event.key !== "Enter" || composingKey(event)) return; event.preventDefault(); submit(); }} readOnly={pending} autoFocus /> : loadError ? <div><p role="alert">Could not load lists.</p><Button text="Retry" aria-disabled={loading} onClick={(event) => { if (loadLock.current) return; retry.current = document.activeElement === event.currentTarget ? event.currentTarget : null; load(); }} /></div> : !lists ? <output aria-label="Loading lists"><Spinner size={20} /></output> : !lists.length ? <div><p>No lists yet.</p>{!remove && <Button text="New list" icon="add" onClick={() => setCreating(true)} />}</div> : <HTMLSelect aria-label="List" fill value={selected} onKeyDown={(event) => { if (event.key !== "Enter" || composingKey(event)) return; event.preventDefault(); submit(); }} onChange={(event) => setSelected(event.currentTarget.value)} options={[{ value: "", label: "Choose a list" }, ...lists.map((list) => ({ value: list.id, label: String(list.title ?? "Untitled list") }))]} disabled={pending} />}
				<p>{members.length} results</p>
			</DialogBody>
			<DialogFooter actions={<><Button text="Cancel" disabled={pending} onClick={onClose} /><Button intent={remove ? "danger" : "primary"} text={creating ? "Create list" : remove ? "Remove" : "Add"} loading={pending} disabled={creating ? !name.trim() : !selected || loading || loadError || !lists} onClick={submit} /></>} />
		</Dialog>
	);
};
