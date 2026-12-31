import { Button, Callout, InputGroup, Spinner, Tab, Tabs } from "@blueprintjs/core";
import { type MouseEvent, useEffect, useReducer, useRef, useState } from "react";
import { type LinkType, type Obj, type ObjectType, objectTypes, titleOf } from "./api";
import { isPlainClick } from "./shell-logic";
import { humanize, navigate } from "./ui";

export type WatchEvent = {
	key: string;
	title: string;
	at: string;
	transition?: string;
	thumbnail?: string;
	object?: { type: string; pk: string };
	before?: Record<string, string> | null;
	after?: Record<string, string> | null;
};

export const watchChanges = (event: WatchEvent) => [...new Set([...Object.keys(event.before ?? {}), ...Object.keys(event.after ?? {})])]
	.filter((key) => !key.startsWith("__") && event.before?.[key] !== event.after?.[key])
	.map((key) => ({ key, before: event.before?.[key], after: event.after?.[key] }));

const objectHref = (type: string, pk: string) => `/workspace/dossier?${new URLSearchParams({ object: `${type}/${pk}` })}`;
const openLink = (event: MouseEvent<HTMLAnchorElement>) => {
	if (!isPlainClick(event.nativeEvent)) return;
	const href = event.currentTarget.getAttribute("href");
	if (!href) return;
	event.preventDefault();
	navigate(href);
};
const time = (at: string) => new Date(at).toLocaleString([], { dateStyle: "long", timeStyle: "short" });
const day = (at: string) => new Date(at).toLocaleDateString([], { year: "numeric", month: "numeric", day: "numeric" });
const snapshotValue = (value?: string) => {
	if (value === undefined) return <em className="gx-ib-watch-placeholder" title="Missing value">—</em>;
	if (value === "") return <em className="gx-ib-watch-placeholder" title="Empty value">(empty)</em>;
	return value;
};

const Changes = ({ event, type }: { event: WatchEvent; type?: ObjectType }) => {
	const changes = watchChanges(event);
	return changes.length ? (
		<table className="gx-ib-watch-changes" aria-label="Property changes">
			<thead><tr><th scope="col">Property</th><th scope="col">Before</th><th scope="col">After</th></tr></thead>
			<tbody>{changes.map((change) => <tr key={change.key}>
				<th scope="row">{type?.properties[change.key]?.displayName ?? humanize(change.key)}</th>
				<td><del>{snapshotValue(change.before)}</del></td><td><ins>{snapshotValue(change.after)}</ins></td>
			</tr>)}</tbody>
		</table>
	) : <p>No property changes in this alert.</p>;
};

const Links = ({ object }: { object: NonNullable<WatchEvent["object"]> }) => {
	const [links, setLinks] = useState<{ link: LinkType; objects: Obj[] }[]>();
	const [missing, setMissing] = useState(false);
	const [error, setError] = useState("");
	const [retry, setRetry] = useState(0);
	useEffect(() => {
		let current = true;
		setLinks(undefined);
		setMissing(false);
		setError("");
		const request = async <T,>(path: string): Promise<T> => {
			const response = await fetch(path, { credentials: "same-origin" });
			if (response.status === 404) throw 404;
			if (!response.ok) throw new Error(`Could not load linked objects (${response.status})`);
			return response.json();
		};
		const base = `/api/v2/ontologies/fossantir`;
		const objectPath = `${base}/objects/${encodeURIComponent(object.type)}/${encodeURIComponent(object.pk)}`;
		request<{ data: LinkType[] }>(`${base}/objectTypes/${encodeURIComponent(object.type)}/outgoingLinkTypes`)
			.then(async ({ data }) => {
				if (!data.length) {
					const found = await request<Obj>(objectPath);
					if (!found || found.__apiName !== object.type || (typeof found.__primaryKey !== "string" && typeof found.__primaryKey !== "number") || String(found.__primaryKey) !== object.pk) throw new Error("Could not verify the watched object");
				}
				return Promise.all(data.map(async (link) => ({ link, objects: (await request<{ data: Obj[] }>(`${objectPath}/links/${encodeURIComponent(link.apiName)}?pageSize=200`)).data })));
			})
			.then((rows) => { if (current) setLinks(rows); })
			.catch((e) => { if (!current) return; if (e === 404) setMissing(true); else setError(String(e)); });
		return () => { current = false; };
	}, [object.type, object.pk, retry]);
	if (missing) return <p>This object is no longer available. Current linked objects are unavailable.</p>;
	if (error) return <Callout role="alert" intent="warning" title="Linked objects unavailable"><p>{error}</p><Button text="Try again" onClick={(event) => { if (document.activeElement === event.currentTarget) event.currentTarget.closest(".gx-ib-watch")?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus(); setRetry((n) => n + 1); }} /></Callout>;
	if (!links) return <output aria-label="Loading linked objects"><Spinner size={16} /></output>;
	return <div className="gx-ib-watch-links">
		<p>Current linked objects, not a historical snapshot. Up to 200 objects per link type.</p>
		{!links.some((row) => row.objects.length) && <p>No linked objects.</p>}
		{links.filter((row) => row.objects.length).map(({ link, objects }) => <section key={link.apiName} aria-label={link.displayName}>
			<h4>{link.displayName}</h4><ul>{objects.map((obj) => <li key={obj.__primaryKey}><a href={objectHref(link.objectTypeApiName, obj.__primaryKey)} onClick={openLink}>{titleOf(obj)}</a></li>)}</ul>
		</section>)}
	</div>;
};

export const InboxWatch = ({ event, events }: { event: WatchEvent; events: WatchEvent[] }) => {
	const [type, setType] = useState<ObjectType>();
	const [tab, setTab] = useState<string | number>("properties");
	const [historyFilter, setHistoryFilter] = useState("");
	const [failedThumbnail, setFailedThumbnail] = useState<string>();
	const object = event.object;
	const watch = useRef<HTMLElement>(null);
	const hasObject = object !== undefined;
	const [, refreshTabs] = useReducer((value: number) => value + 1, 0);
	useEffect(() => {
		if (!hasObject) return;
		const list = watch.current?.querySelector('[role="tablist"]');
		if (!list) return;
		const observer = new ResizeObserver(() => refreshTabs());
		observer.observe(list);
		for (const tab of list.querySelectorAll('[role="tab"]')) observer.observe(tab);
		return () => observer.disconnect();
	}, [hasObject]);
	useEffect(() => {
		let current = true;
		objectTypes().then((types) => { if (current) setType(types.find((t) => t.apiName === object?.type)); }).catch(() => undefined);
		return () => { current = false; };
	}, [object?.type]);
	if (!object) return null;
	const history = events.filter((e) => e.object?.type === object.type && e.object.pk === object.pk).sort((a, b) => b.at.localeCompare(a.at));
	const query = historyFilter.trim().toLocaleLowerCase();
	const matching = history.filter((e) => !query || [e.title, e.transition ?? "modify", day(e.at), time(e.at), ...watchChanges(e).flatMap((change) => [change.key, type?.properties[change.key]?.displayName ?? humanize(change.key), change.before ?? "", change.after ?? ""])].some((value) => value.toLocaleLowerCase().includes(query)));
	const days = new Map<string, WatchEvent[]>();
	for (const item of matching) {
		const label = day(item.at);
		const entries = days.get(label) ?? [];
		entries.push(item);
		days.set(label, entries);
	}
	return <section ref={watch} className="gx-ib-watch" aria-label="Object watch alert">
		<details open className="gx-ib-watch-object"><summary>{event.title}</summary>
			{event.thumbnail && event.thumbnail !== failedThumbnail && <img className="gx-ib-watch-preview" src={event.thumbnail} alt="" width={52} height={64} onError={() => setFailedThumbnail(event.thumbnail)} />}
			<dl><dt>Object type</dt><dd>{type?.displayName ?? humanize(object.type)}</dd><dt>Primary key</dt><dd>{object.pk}</dd><dt>Event</dt><dd>{humanize(event.transition ?? "modify")}</dd></dl>
			{event.after === null ? <p>This object was deleted. The recorded values remain available below.</p> : <a href={objectHref(object.type, object.pk)} onClick={openLink}>Open object</a>}
		</details>
		<Tabs id="inbox-watch-tabs" selectedTabId={tab} onChange={setTab} renderActiveTabPanelOnly>
			<Tab id="properties" title="Properties" panel={<Changes event={event} type={type} />} />
			<Tab id="history" title={`History (${history.length})`} panel={<div className="gx-ib-watch-history"><InputGroup small leftIcon="search" placeholder="Filter..." aria-label="Filter history" value={historyFilter} onValueChange={setHistoryFilter} /><p>Your stored alerts for this object, including archived alerts.</p>{!matching.length && <p>No matching alerts.</p>}{[...days].map(([label, entries]) => <section key={label}><h3>{label}</h3>{entries.map((e) => <article key={e.key}><h4><time dateTime={e.at}>{time(e.at)}</time> · {humanize(e.transition ?? "modify")}</h4><Changes event={e} type={type} /></article>)}</section>)}</div>} />
			<Tab id="links" title="Linked objects" panel={event.after === null ? <p>This object was deleted. Current linked objects are unavailable.</p> : <Links object={object} />} />
		</Tabs>
	</section>;
};
