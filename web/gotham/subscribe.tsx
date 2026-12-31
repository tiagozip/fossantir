import { Button, Spinner } from "@blueprintjs/core";
import { useEffect, useRef, useState } from "react";
import { type Saved, saved } from "./api";

type Target = { alertType: "object"; objectType: string; primaryKey: string } | { alertType: "search"; objectType: string; query: string } | { alertType: "geofence"; polygon: [number, number][]; transition: "both" };

const SubscriptionControl = ({ identity, title, reload }: { identity: string; title: string; reload: () => void }) => {
	const [watch, setWatch] = useState<Saved>();
	const [ready, setReady] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const lock = useRef(false);
	useEffect(() => {
		let active = true;
		setReady(false);
		setError("");
		saved.list("subscriptions").then((list) => {
			if (!active) return;
			setWatch(list.find((w) => Object.entries(JSON.parse(identity)).every(([key, value]) => JSON.stringify(w[key]) === JSON.stringify(value))));
			setReady(true);
		}).catch(() => { if (active) setError("Could not load subscriptions."); });
		return () => { active = false; };
	}, [identity]);
	const toggle = async () => {
		if (lock.current || !ready) return;
		lock.current = true;
		setBusy(true);
		setError("");
		try {
			if (watch) {
				await saved.remove("subscriptions", watch.id);
				setWatch(undefined);
			} else {
				setWatch(await saved.create("subscriptions", { ...JSON.parse(identity), title }));
			}
		} catch {
			setError("Could not save subscription. Try again.");
		} finally {
			lock.current = false;
			setBusy(false);
		}
	};
	return <span>
		<Button small variant="minimal" className={busy ? "bp6-loading bp6-disabled" : undefined} icon={busy ? <Spinner className="bp6-button-spinner" size={20} /> : watch ? "notifications-updated" : "notifications"} disabled={!ready} aria-disabled={!ready || busy} aria-busy={busy} aria-pressed={Boolean(watch)} text={watch ? "Unsubscribe" : "Subscribe"} aria-label={`${watch ? "Unsubscribe from" : "Subscribe to"} ${title}`} onClick={toggle} />
		{error && <span role="alert">{error}{!ready && <Button small variant="minimal" text="Retry" onClick={reload} />}</span>}
	</span>;
};

export const Subscribe = ({ target, title }: { target: Target; title: string }) => {
	const identity = JSON.stringify(target);
	const [attempt, setAttempt] = useState(0);
	return <SubscriptionControl key={`${identity}:${attempt}`} identity={identity} title={title.slice(0, 200)} reload={() => setAttempt((n) => n + 1)} />;
};
