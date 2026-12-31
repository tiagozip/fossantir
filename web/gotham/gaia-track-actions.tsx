import { Button, Classes, Dialog, DialogBody, DialogFooter, FormGroup, InputGroup } from "@blueprintjs/core";
import { useEffect, useRef, useState } from "react";
import type { Track } from "./gaia-tracks";
import { UserPicker } from "./ui";
import "./gaia-track-actions.css";

export const assignTrackTask = async (track: Track, title: string, assignee: string) => {
	if (!title.trim() || !assignee) throw new Error("Enter a task and choose an assignee.");
	const response = await fetch("/api/v2/ontologies/default/actions/create-tasks/apply", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ parameters: { task_id: `T-${crypto.randomUUID()}`, title: title.trim(), assignee, description: `${track.name} (${track.type})\n${track.source}\nTrack: ${track.key}`, status: "todo", created_at: new Date().toISOString() }, options: { returnEdits: "ALL" } }),
	});
	if (!response.ok) throw new Error("Could not assign the task. Try again.");
};

export const TrackTaskDialog = ({ track, onClose, onAssigned, returnFocusTo, fallbackFocusTo }: { track: Track; onClose: () => void; onAssigned: () => void; returnFocusTo?: HTMLElement | null; fallbackFocusTo?: HTMLElement | null }) => {
	const [title, setTitle] = useState("");
	const [owner, setOwner] = useState<string>();
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const lock = useRef(false);
	const closeAfterBusy = useRef(false);
	const submitButton = useRef<HTMLButtonElement | null>(null);
	useEffect(() => {
		if (!error || busy) return;
		const button = submitButton.current;
		const active = document.activeElement;
		if (!button || button.disabled) return;
		const overlay = button.closest(`.${Classes.OVERLAY}`);
		if (active === document.body || (overlay?.contains(active) && active?.classList.contains(Classes.OVERLAY_START_FOCUS_TRAP))) button.focus();
	}, [error, busy]);
	const returnTo = useRef(returnFocusTo ?? (typeof document === "undefined" ? null : document.activeElement));
	const fallbackTo = useRef(fallbackFocusTo ?? null);
	fallbackTo.current = fallbackFocusTo ?? null;
	useEffect(
		() => () => {
			const target = returnTo.current;
			const fallback = fallbackTo.current;
			requestAnimationFrame(() => {
				const active = document.activeElement;
				if (active && active !== document.body && active !== document.documentElement && active.isConnected) return;
				if (target instanceof HTMLElement && target.isConnected) target.focus();
				else if (fallback?.isConnected) fallback.focus();
			});
		},
		[],
	);
	useEffect(() => {
		const close = () => {
			if (lock.current) closeAfterBusy.current = true;
			else onClose();
		};
		window.addEventListener("popstate", close);
		return () => window.removeEventListener("popstate", close);
	}, [onClose]);
	const submit = async () => {
		if (!title.trim() || !owner || lock.current) return;
		lock.current = true;
		setBusy(true);
		setError("");
		try {
			await assignTrackTask(track, title, owner);
			closeAfterBusy.current = false;
			onAssigned();
		} catch {
			if (!closeAfterBusy.current) setError("Could not assign the task. Try again.");
		} finally {
			lock.current = false;
			setBusy(false);
			if (closeAfterBusy.current) {
				closeAfterBusy.current = false;
				onClose();
			}
		}
	};
	return <Dialog isOpen title="Assign task" isCloseButtonShown={!busy} canEscapeKeyClose={!busy} canOutsideClickClose={!busy} onClose={() => !busy && onClose()} className="bp6-dark gx-track-task-dialog">
		<form onSubmit={(e) => { e.preventDefault(); void submit(); }} onKeyDownCapture={(event) => {
			if (!event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) return;
			if (event.key === "Enter") event.preventDefault();
			event.stopPropagation();
		}} onKeyUpCapture={(event) => {
			if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) event.stopPropagation();
		}} onKeyDown={(event) => {
			if (!(event.target instanceof HTMLInputElement) || event.target.getAttribute("aria-expanded") !== "true") return;
			if (event.key === "Enter") {
				event.preventDefault();
				return;
			}
			if (event.key !== "Escape") return;
			event.stopPropagation();
			event.currentTarget.querySelector<HTMLInputElement>("#gx-track-task")?.focus();
		}}>
			<DialogBody><p>{track.name}</p>
				<fieldset disabled={busy} style={{ border: 0, margin: 0, padding: 0 }}>
					<FormGroup label="Task" labelFor="gx-track-task"><InputGroup id="gx-track-task" autoFocus value={title} onValueChange={setTitle} disabled={busy} required /></FormGroup>
					<FormGroup label="Assignee"><UserPicker ariaLabel="Assignee" value={owner} onChange={setOwner} disabled={busy} /></FormGroup>
				</fieldset>
				{error && <p className="gx-track-task-error" role="alert">{error}</p>}
			</DialogBody>
			<DialogFooter actions={<><Button text="Cancel" onClick={onClose} disabled={busy} /><Button ref={submitButton} type="submit" intent="primary" text="Assign task" loading={busy} disabled={!title.trim() || !owner} /></>} />
		</form>
	</Dialog>;
};
