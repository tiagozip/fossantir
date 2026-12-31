import { Button, Callout, Dialog, DialogBody, DialogFooter, HTMLSelect, Spinner } from "@blueprintjs/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { type Saved, saved } from "./api";
import { composingKey } from "./browser-keys";

export const BrowserDossier = ({ source, onClose }: { source: string; onClose: () => void }) => {
	const [items, setItems] = useState<Saved[]>();
	const [selected, setSelected] = useState("");
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const [loading, setLoading] = useState(true);
	const loadLock = useRef(false);
	const pending = useRef(false);
	const mounted = useRef(true);
	const body = useRef<HTMLDivElement>(null);
	useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
	const placeFocus = useCallback(() => {
		const control = items?.length ? "select" : error && !items ? "button" : undefined;
		if (!control && !items) return;
		const isUnplaced = (active: Element | null) => active === body.current || active === document.body || active?.classList.contains("bp6-overlay-start-focus-trap");
		const focusControl = () => {
			const dialog = body.current?.closest(".bp6-dialog");
			const target = control ? body.current?.querySelector<HTMLElement>(control) : dialog?.querySelector<HTMLElement>(".bp6-dialog-footer button:not([disabled])") ?? body.current;
			target?.focus();
		};
		if (isUnplaced(document.activeElement)) {
			focusControl();
			return;
		}
		const frame = requestAnimationFrame(() => {
			const active = document.activeElement;
			const dialog = body.current?.closest(".bp6-dialog");
			if (!active || isUnplaced(active) || (dialog?.contains(active) && active.classList.contains("bp6-dialog-close-button"))) focusControl();
		});
		return () => cancelAnimationFrame(frame);
	}, [items, error]);
	useEffect(() => placeFocus(), [placeFocus]);
	const load = useCallback(() => {
		if (loadLock.current) return;
		loadLock.current = true;
		setLoading(true);
		saved.list("dossiers").then((list) => {
			if (!mounted.current) return;
			setItems(list);
			setSelected(list[0]?.id ?? "");
			setError("");
		}).catch(() => {
			if (mounted.current) setError("Could not load dossiers. Try again.");
		}).finally(() => {
			loadLock.current = false;
			if (mounted.current) setLoading(false);
		});
	}, []);
	useEffect(() => {
		load();
	}, [load]);
	const add = async () => {
		if (!selected || pending.current) return;
		const hadDialogFocus = !!document.activeElement?.closest(".gx-br-dossier-dialog");
		pending.current = true;
		setBusy(true);
		setError("");
		let failed = false;
		try {
			const dossier = await saved.get("dossiers", selected);
			const objects = Array.isArray(dossier.objects) ? dossier.objects.filter((o): o is string => typeof o === "string") : [];
			if (!objects.includes(source)) {
				if (objects.length >= 500) throw new Error("This dossier already has 500 linked objects. Choose another dossier.");
				await saved.update("dossiers", selected, { objects: [...objects, source] });
			}
			if (mounted.current) onClose();
		} catch (cause) {
			failed = true;
			if (mounted.current) setError(cause instanceof Error && cause.message.startsWith("This dossier") ? cause.message : "Could not add the object. Try again.");
		} finally {
			pending.current = false;
			if (mounted.current) setBusy(false);
		}
		if (failed && hadDialogFocus && mounted.current) {
			requestAnimationFrame(() => requestAnimationFrame(() => {
				const active = document.activeElement;
				const lost = !active || active === document.body || active === body.current || (active instanceof Element && active.classList.contains("bp6-overlay-start-focus-trap"));
				if (!lost) return;
				body.current?.querySelector<HTMLElement>("select:not([disabled])")?.focus();
			}));
		}
	};
	return (
		<Dialog isOpen onOpened={placeFocus} title="Add to dossier" onClose={busy ? undefined : onClose} isCloseButtonShown={!busy} canEscapeKeyClose={!busy} canOutsideClickClose={!busy} className="bp6-dark gx-br-dossier-dialog">
			<DialogBody ref={body} tabIndex={-1}>
				{error && <Callout intent="danger" role="alert">{error}</Callout>}
				{loading && <Spinner size={20} aria-label="Loading dossiers" />}
				{!items && error && <Button text="Retry" aria-disabled={loading} onClick={load} />}
				{items?.length === 0 && <p>No dossiers available. Create one in Dossier first.</p>}
				{items && items.length > 0 && <HTMLSelect fill aria-label="Dossier" disabled={busy} value={selected} onKeyDown={(event) => { if (event.key !== "Enter" || composingKey(event)) return; event.preventDefault(); add(); }} onChange={(event) => setSelected(event.currentTarget.value)} options={items.map((item) => ({ value: item.id, label: String(item.title ?? "Untitled dossier") }))} />}
			</DialogBody>
			<DialogFooter actions={<><Button text="Cancel" disabled={busy} onClick={onClose} /><Button intent="primary" text="Add" aria-label="Add" disabled={!selected || busy} loading={busy} onClick={add} /></>} />
		</Dialog>
	);
};
