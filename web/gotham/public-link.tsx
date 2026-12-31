import { Button, ControlGroup, HTMLSelect, InputGroup, Spinner, Switch } from "@blueprintjs/core";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { type PublicLinkState, publicLinks } from "./api";

const EXPIRY_OPTIONS = [
	{ value: 1, label: "1 day" },
	{ value: 7, label: "7 days" },
	{ value: 30, label: "30 days" },
	{ value: 90, label: "90 days" },
	{ value: 365, label: "1 year" },
];

const day = (iso: string) => new Date(iso).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });

export const PublicLinkPanel = ({ rid }: { rid: string }) => {
	const [state, setState] = useState<PublicLinkState>();
	const [days, setDays] = useState(30);
	const [busy, setBusy] = useState(false);
	const [loadError, setLoadError] = useState("");
	const [feedback, setFeedback] = useState<{ text: string; alert?: boolean }>();
	const currentRid = useRef(rid);
	currentRid.current = rid;
	const loadGeneration = useRef(0);
	const busyRef = useRef(false);
	const panel = useRef<HTMLDivElement>(null);
	const retryButton = useRef<HTMLButtonElement>(null);
	const restoreFocus = useRef(false);
	const load = useCallback(() => {
		const generation = ++loadGeneration.current;
		busyRef.current = false;
		setState(undefined);
		setLoadError("");
		setFeedback(undefined);
		setBusy(false);
		publicLinks
			.get(rid)
			.then((next) => {
				if (generation === loadGeneration.current && currentRid.current === rid) setState(next);
			})
			.catch(() => {
				if (generation === loadGeneration.current && currentRid.current === rid) setLoadError("Could not load the public link.");
			});
	}, [rid]);
	useEffect(() => {
		restoreFocus.current = false;
		load();
		return () => {
			loadGeneration.current++;
			busyRef.current = false;
		};
	}, [load]);
	useLayoutEffect(() => {
		if (!restoreFocus.current || (!state && !loadError)) return;
		restoreFocus.current = false;
		if (document.activeElement !== panel.current) return;
		if (loadError) retryButton.current?.focus();
		else panel.current?.querySelector<HTMLElement>(":is(input, select, button):enabled")?.focus();
	}, [state, loadError]);
	const retryLoad = () => {
		if (panel.current?.contains(document.activeElement)) {
			restoreFocus.current = true;
			panel.current.focus();
		}
		load();
	};
	if (!state) {
		return (
			<div ref={panel} tabIndex={-1} className="gx-public-link">
				{loadError ? (
					<>
						<p className="gx-public-link-note" role="alert">{loadError}</p>
						<div className="gx-public-link-row">
							<Button ref={retryButton} small icon="refresh" text="Retry" onClick={retryLoad} />
						</div>
					</>
				) : (
					<output className="gx-public-link-row">
						<Spinner size={14} />
						<span className="gx-public-link-note">Loading public link</span>
					</output>
				)}
			</div>
		);
	}
	const run = async (action: () => Promise<PublicLinkState>, done = "", onFail?: () => void) => {
		if (busyRef.current) return;
		const generation = loadGeneration.current;
		busyRef.current = true;
		setBusy(true);
		setFeedback(undefined);
		try {
			const next = await action();
			if (generation !== loadGeneration.current || currentRid.current !== rid) return;
			setState(next);
			setFeedback(done ? { text: done } : undefined);
		} catch {
			if (generation !== loadGeneration.current || currentRid.current !== rid) return;
			onFail?.();
			setFeedback({ text: "Something went wrong. Try again.", alert: true });
		} finally {
			if (generation === loadGeneration.current && currentRid.current === rid) {
				busyRef.current = false;
				setBusy(false);
			}
		}
	};
	const { link, allowed, canManage } = state;
	const href = link ? `${location.origin}${link.path}` : "";
	const copy = async () => {
		const generation = loadGeneration.current;
		try {
			await navigator.clipboard.writeText(href);
			if (generation === loadGeneration.current && currentRid.current === rid) setFeedback({ text: "Public link copied." });
		} catch {
			if (generation === loadGeneration.current && currentRid.current === rid) setFeedback({ text: "Could not copy. Select the link and copy it.", alert: true });
		}
	};
	const editable = canManage && allowed;
	return (
		<div ref={panel} tabIndex={-1} className="gx-public-link">
			<Switch
				checked={Boolean(link)}
				disabled={!canManage || (!allowed && !link)}
				aria-disabled={busy}
				label="Anyone with the link can view"
				onChange={(event) => { if (!busyRef.current) void run(() => (event.currentTarget.checked ? publicLinks.create(rid, days) : publicLinks.revoke(rid))); }}
			/>
			{!allowed && <p className="gx-public-link-note">An admin turned off public links.</p>}
			{allowed && !canManage && <p className="gx-public-link-note">You need edit access to change this.</p>}
			{link && (
				<>
					<ControlGroup fill>
						<InputGroup readOnly value={href} aria-label="Public link" onFocus={(event) => event.currentTarget.select()} />
						<Button icon="duplicate" aria-label="Copy public link" onClick={() => void copy()} />
					</ControlGroup>
					<div className="gx-public-link-row">
						<HTMLSelect
							aria-label="Link expires after"
							value={days}
							disabled={!editable}
							aria-disabled={busy}
							options={EXPIRY_OPTIONS}
							onChange={(event) => {
								if (busyRef.current) return;
								const previous = days;
								const next = Number(event.currentTarget.value);
								setDays(next);
								void run(() => publicLinks.expire(rid, next), "", () => setDays(previous));
							}}
						/>
						<span className="gx-public-link-note">Expires {day(link.expiresAt)}</span>
					</div>
					<div className="gx-public-link-row">
						<Button small icon="refresh" text="Republish" disabled={!editable} aria-disabled={busy} onClick={() => void run(() => publicLinks.republish(rid), "Snapshot republished.")} />
						<Button small icon="key" text="New link" disabled={!editable} aria-disabled={busy} onClick={() => void run(() => publicLinks.regenerate(rid), "The old link no longer works.")} />
					</div>
					<p className="gx-public-link-note">
						Viewers see the snapshot from {day(link.publishedAt)}. {link.views} {link.views === 1 ? "view" : "views"}.
					</p>
				</>
			)}
			{!link && allowed && canManage && (
				<HTMLSelect aria-label="Link expires after" value={days} aria-disabled={busy} options={EXPIRY_OPTIONS} onChange={(event) => { if (!busyRef.current) setDays(Number(event.currentTarget.value)); }} />
			)}
			{feedback && (feedback.alert ? (
				<p className="gx-public-link-note" role="alert">
					{feedback.text}
				</p>
			) : (
				<output className="gx-public-link-note">
					{feedback.text}
				</output>
			))}
		</div>
	);
};
