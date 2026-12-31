import { Button, Spinner } from "@blueprintjs/core";
import { useEffect, useRef } from "react";
import "./gaia-track-states.css";

export type TrackPanelStateProps = {
	loading?: boolean;
	error?: string;
	filtered?: boolean;
	onRetry?: () => void;
	onClear?: () => void;
	onAddLayer?: () => void;
	onLostRetryFocus?: () => void;
};

const RetryButton = ({ loading, onRetry, onLostFocus, small }: { loading?: boolean; onRetry: () => void; onLostFocus?: () => void; small?: boolean }) => {
	const button = useRef<HTMLButtonElement>(null);
	const returnFocus = useRef(false);
	const lostFocus = useRef(onLostFocus);
	const pending = useRef(loading);
	lostFocus.current = onLostFocus;
	pending.current = loading;
	useEffect(() => () => {
		if (!returnFocus.current || !pending.current) return;
		requestAnimationFrame(() => {
			if (document.activeElement === document.body) lostFocus.current?.();
		});
	}, []);
	useEffect(() => {
		if (!loading || !returnFocus.current) return;
		const cancel = (event: PointerEvent) => {
			if (!button.current?.contains(event.target as Node)) returnFocus.current = false;
		};
		document.addEventListener("pointerdown", cancel, true);
		document.addEventListener("click", cancel, true);
		return () => {
			document.removeEventListener("pointerdown", cancel, true);
			document.removeEventListener("click", cancel, true);
		};
	}, [loading]);
	useEffect(() => {
		if (loading || !returnFocus.current) return;
		returnFocus.current = false;
		const frame = requestAnimationFrame(() => {
			if (document.activeElement === document.body && button.current?.isConnected && !button.current.disabled) button.current.focus();
		});
		return () => cancelAnimationFrame(frame);
	}, [loading]);
	return <Button ref={button} small={small} text="Try again" icon="refresh" onFocus={() => { returnFocus.current = true; }} onBlur={(event) => {
		if (!event.currentTarget.disabled || event.relatedTarget) returnFocus.current = false;
	}} onClick={onRetry} disabled={loading} />;
};

export const TrackPrefsNotice = ({ loading, onRetry }: Pick<TrackPanelStateProps, "loading" | "onRetry">) => (
	<div className="gx-track-prefs-notice" role="alert">
		<span>Could not load my objects.</span>
		{onRetry && <RetryButton small loading={loading} onRetry={onRetry} />}
		{loading && <output aria-busy="true">Retrying my objects</output>}
	</div>
);

export const TrackFeedNotice = ({ loading, error, onRetry, onLostRetryFocus }: Pick<TrackPanelStateProps, "loading" | "error" | "onRetry" | "onLostRetryFocus">) => {
	if (error) {
		return <div className="gx-track-feed-notice" role="alert">
			<strong>Track updates unavailable</strong>
			<span>{error}</span>
			<span>Showing the last received positions.</span>
			{onRetry && <RetryButton small loading={loading} onRetry={onRetry} onLostFocus={onLostRetryFocus} />}
			{loading && <output aria-busy="true">Retrying updates</output>}
		</div>;
	}
	if (!loading) return null;
	return <output className="gx-track-feed-busy" aria-live="polite" aria-busy="true" title="Updating tracks"><span className="gx-track-feed-badge"><Spinner size={12} aria-hidden="true" /></span><span className="gx-track-visually-hidden">Updating tracks</span></output>;
};

export const TrackPanelState = ({ loading, error, filtered, onRetry, onClear, onAddLayer, onLostRetryFocus }: TrackPanelStateProps) => {
	if (error) {
		return (
			<div className="gx-track-state gx-track-state-error" role="alert">
				<strong>Tracks unavailable</strong>
				<p>{error}</p>
				{onRetry && <RetryButton loading={loading} onRetry={onRetry} onLostFocus={onLostRetryFocus} />}
				{loading && <output aria-busy="true">Retrying updates</output>}
			</div>
		);
	}
	if (loading) {
		return (
			<output className="gx-track-state" aria-live="polite" aria-busy="true">
				<Spinner size={20} aria-hidden="true" />
				<strong>Loading tracks</strong>
				<p>Waiting for the latest positions.</p>
			</output>
		);
	}
	return (
		<output className="gx-track-state" aria-live="polite">
			<strong>{filtered ? "No matching tracks" : "No tracks to show"}</strong>
			<p>{filtered ? "Try another search or clear your filters." : "Add a live point layer to see moving objects on the map."}</p>
			{filtered ? onClear && <Button text="Clear filters" icon="filter-remove" onClick={onClear} /> : onAddLayer && <Button text="Add live layer" icon="add" onClick={onAddLayer} />}
		</output>
	);
};
