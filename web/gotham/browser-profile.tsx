import { Button, NonIdealState, Spinner } from "@blueprintjs/core";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { getObject, linkedObjectPage, type LinkType, linkTypes, type Obj, type ObjectType, objectTypes, titleOf } from "./api";
import { formatValue, humanize, IconFor, visualOf } from "./ui";
import "./browser-profile.css";

export type ProfileRef = { type: string; pk: string; title: string };
export type ProfileLink = { link: LinkType; target?: ObjectType; items: ProfileRef[]; more: boolean; next?: string; failed: boolean; loading?: boolean; pageFailed?: boolean };
export type ProfileMedia = { key: string; label: string; url: string };
export type Profile = {
	status: "loading" | "ready" | "error" | "missing";
	linksLoading: boolean;
	object?: Obj;
	type?: ObjectType;
	links: ProfileLink[];
	media: ProfileMedia[];
	linkCount: number;
	retry: () => void;
	loadMore: (link: string) => void;
};

const imageValue = /^(data:image\/|(https?:\/\/|\/)[^\s]*\.(png|jpe?g|gif|webp|svg|avif)(\?[^\s]*)?(#[^\s]*)?$)/i;

export const parseSource = (source?: string) => {
	const slash = source?.indexOf("/") ?? -1;
	if (!source || slash < 1 || slash === source.length - 1) return undefined;
	return { type: source.slice(0, slash), pk: source.slice(slash + 1) };
};

export const mediaOf = (object: Obj, type?: ObjectType): ProfileMedia[] =>
	Object.entries(object).flatMap(([key, value]) => {
		if (key.startsWith("__")) return [];
		const values = Array.isArray(value) ? value : [value];
		return values.filter((item): item is string => typeof item === "string" && imageValue.test(item)).map((url, index) => ({ key: `${key}:${index}`, label: type?.properties[key]?.displayName ?? humanize(key), url }));
	});

export const useObjectProfile = (source?: string): Profile | undefined => {
	const [state, setState] = useState<Omit<Profile, "retry" | "loadMore"> & { key?: string }>();
	const [attempt, setAttempt] = useState(0);
	const ref = parseSource(source);
	const type = ref?.type;
	const pk = ref?.pk;
	const key = `${source}\n${attempt}`;
	useEffect(() => {
		if (!type || !pk) {
			setState(undefined);
			return;
		}
		let active = true;
		setState({ key, status: "loading", linksLoading: true, links: [], media: [], linkCount: 0 });
		(async () => {
			const [object, types, linkDefs] = await Promise.all([getObject(type, pk), objectTypes(), linkTypes(type)]);
			if (!active) return;
			const own = types.find((t) => t.apiName === type);
			setState({ key, status: "ready", linksLoading: true, object, type: own, links: [], media: mediaOf(object, own), linkCount: 0 });
			const settled = await Promise.allSettled(linkDefs.map((link) => linkedObjectPage(type, pk, link.apiName, undefined, undefined, 50)));
			if (!active) return;
			const links = linkDefs.map((link, index): ProfileLink => {
				const target = types.find((t) => t.apiName === link.objectTypeApiName);
				const result = settled[index];
				if (result.status === "rejected") return { link, target, items: [], more: false, failed: true };
				return { link, target, items: result.value.data.map((o) => ({ type: o.__apiName ?? link.objectTypeApiName, pk: String(o.__primaryKey), title: titleOf(o, target) })), more: !!result.value.nextPageToken, next: result.value.nextPageToken ?? undefined, failed: false };
			});
			setState({ key, status: "ready", linksLoading: false, object, type: own, links, media: mediaOf(object, own), linkCount: links.reduce((sum, l) => sum + l.items.length, 0) });
		})().catch((error) => {
			if (!active) return;
			const missing = error instanceof Error && error.message.startsWith("404 ");
			setState({ key, status: missing ? "missing" : "error", linksLoading: false, links: [], media: [], linkCount: 0 });
		});
		return () => {
			active = false;
		};
	}, [key, type, pk]);
	const retry = useCallback(() => setAttempt((n) => n + 1), []);
	const loadMore = useCallback(
		(linkName: string) => {
			if (!type || !pk) return;
			const group = state?.key === key ? state.links.find((g) => g.link.apiName === linkName) : undefined;
			if (!group || (!group.next && !group.failed) || group.loading) return;
			const patch = (change: (g: ProfileLink) => ProfileLink) =>
				setState((current) => {
					if (!current || current.key !== key) return current;
					const links = current.links.map((g) => (g.link.apiName === linkName ? change(g) : g));
					return { ...current, links, linkCount: links.reduce((sum, l) => sum + l.items.length, 0) };
				});
			patch((g) => ({ ...g, loading: true, pageFailed: false }));
			const first = group.failed;
			linkedObjectPage(type, pk, linkName, group.next, undefined, 50)
				.then((page) =>
					patch((g) => {
						const seen = new Set(g.items.map((i) => `${i.type}/${i.pk}`));
						const added = page.data.map((o) => ({ type: o.__apiName ?? g.link.objectTypeApiName, pk: String(o.__primaryKey), title: titleOf(o, g.target) })).filter((i) => !seen.has(`${i.type}/${i.pk}`));
						return { ...g, items: [...g.items, ...added], more: !!page.nextPageToken, next: page.nextPageToken ?? undefined, loading: false, failed: false };
					}),
				)
				.catch(() => patch((g) => ({ ...g, loading: false, pageFailed: !first })));
		},
		[state, key, type, pk],
	);
	if (!ref) return undefined;
	if (!state || state.key !== key) return { status: "loading", linksLoading: true, links: [], media: [], linkCount: 0, retry, loadMore };
	if (state.status === "missing") return undefined;
	return { ...state, retry, loadMore };
};

const display = (value: unknown, dataType?: string): string => {
	if (value === null || value === undefined || value === "") return "None";
	if (Array.isArray(value)) return value.length ? value.map((item) => display(item, dataType)).join(", ") : "—";
	if (typeof value === "boolean") return value ? "Yes" : "No";
	if ((dataType === "timestamp" || dataType === "datetime") && typeof value === "string") {
		const date = new Date(value);
		if (!Number.isNaN(date.getTime())) return date.toLocaleString();
	}
	if (dataType === "date" && typeof value === "string") {
		const date = new Date(`${value}T00:00:00`);
		if (!Number.isNaN(date.getTime())) return date.toLocaleDateString();
	}
	if (dataType === "geopoint" && value && typeof value === "object" && "coordinates" in value && Array.isArray(value.coordinates)) {
		const [lon, lat] = value.coordinates as number[];
		return `${lat}, ${lon}`;
	}
	return formatValue(value);
};

export const propertyRows = (object: Obj, type?: ObjectType): { key: string; label: string; value: string }[] => {
	const declared = type ? Object.keys(type.properties) : [];
	const extra = Object.keys(object).filter((key) => !key.startsWith("__") && !declared.includes(key));
	const keys = [...declared.filter((key) => key in object || key === type?.primaryKey), ...extra];
	return keys
		.filter((key) => !["mediaReference", "attachment"].includes(type?.properties[key]?.dataType.type ?? "") && !mediaOf({ __apiName: object.__apiName, __primaryKey: object.__primaryKey, [key]: object[key] }, type).length)
		.map((key) => ({ key, label: type?.properties[key]?.displayName ?? humanize(key), value: display(object[key] ?? (key === type?.primaryKey ? object.__primaryKey : undefined), type?.properties[key]?.dataType.type) }));
};

const Unavailable = ({ profile }: { profile: Profile }) =>
	profile.status === "loading" || profile.status === "ready" ? (
		<Spinner size={20} aria-label={profile.status === "ready" ? "Loading links" : "Loading object"} className="gx-pad" />
	) : (
		<NonIdealState icon="error" title="Could not load object properties" action={<Button text="Retry" onClick={profile.retry} />} />
	);

export const ProfilePropertiesCard = ({ profile, hits, limit, onViewAll }: { profile: Profile; hits: (text: string) => ReactNode; limit?: number; onViewAll?: () => void }) => {
	const rows = profile.object ? propertyRows(profile.object, profile.type) : [];
	const shown = limit ? rows.slice(0, limit) : rows;
	return (
		<div className="gx-br-card gx-br-profile-props">
			<div className="gx-br-card-head">
				<IconFor name="properties" color="#8abbff" />
				<span className="gx-br-card-title" title="Properties">Properties</span>
				{profile.status === "ready" && <span className="gx-br-card-sum">{rows.length}</span>}
			</div>
			{profile.status !== "ready" ? (
				<div className="gx-br-card-body"><Unavailable profile={profile} /></div>
			) : (
				<dl className="gx-br-propgrid">
					{shown.map((row) => (
						<div key={row.key} className="gx-br-propitem">
							<dt title={row.label}>{row.label}</dt>
							<dd title={row.value}>{hits(row.value)}</dd>
						</div>
					))}
					{!rows.length && <div className="gx-br-empty">This object has no properties.</div>}
				</dl>
			)}
			{profile.status === "ready" && onViewAll && limit && rows.length > limit && (
				<div className="gx-br-card-foot">
					<Button size="small" variant="minimal" className="gx-br-viewall" text={`View all ${rows.length}`} endIcon="arrow-right" onClick={onViewAll} />
				</div>
			)}
		</div>
	);
};

export const ProfileLinksCard = ({ profile, limit, onOpen, onViewAll }: { profile: Profile; limit?: number; onOpen: (ref: ProfileRef, event: { button: number; ctrlKey: boolean; metaKey: boolean }) => void; onViewAll?: () => void }) => {
	const groups = profile.links.filter((group) => group.items.length || group.failed);
	const [closed, setClosed] = useState<Set<string>>(new Set());
	const load = (button: HTMLButtonElement, name: string) => {
		if (button === document.activeElement) button.closest(".gx-br-group")?.querySelector<HTMLElement>(".gx-br-group-head")?.focus();
		profile.loadMore(name);
	};
	return (
		<div className="gx-br-card gx-br-profile-links">
			<div className="gx-br-card-head">
				<IconFor name="link" color="#8abbff" />
				<span className="gx-br-card-title" title="Links">Links</span>
				{profile.status === "ready" && !profile.linksLoading && <span className="gx-br-card-sum">{profile.linkCount}{profile.links.some((g) => g.more) ? "+" : ""} {profile.linkCount === 1 ? "object" : "objects"}</span>}
			</div>
			<div className="gx-br-card-body">
				{(profile.status !== "ready" || profile.linksLoading) && <Unavailable profile={profile} />}
				{profile.status === "ready" && !profile.linksLoading && !groups.length && <div className="gx-br-empty">No linked objects.</div>}
				{profile.status === "ready" &&
					!profile.linksLoading &&
					groups.map((group) => {
						const v = visualOf(group.target?.apiName, group.target);
						const heading = `${group.link.displayName} (${group.items.length}${group.more ? "+" : ""})`;
						const open = !closed.has(group.link.apiName);
						return (
							<div key={group.link.apiName} className="gx-br-group">
								<Button variant="minimal" size="small" className="gx-br-group-head" title={heading} aria-expanded={open} icon={open ? "chevron-down" : "chevron-right"} onClick={() => setClosed((c) => new Set(c.has(group.link.apiName) ? [...c].filter((x) => x !== group.link.apiName) : [...c, group.link.apiName]))}>
									{heading}
								</Button>
								{open && group.pageFailed && <div role="alert" className="gx-br-empty">Could not load more links.</div>}
								{open && group.failed && (
									<div role="alert" className="gx-br-empty">
										Could not load these links. <Button variant="minimal" size="small" text="Retry" loading={group.loading} onClick={(event) => load(event.currentTarget, group.link.apiName)} />
									</div>
								)}
								{open && (
									<div className={`gx-br-grid${group.items.some((item) => item.title.length > 32) ? " gx-br-grid-wide" : ""}`}>
										{group.items.slice(0, limit).map((item) => (
											<Button key={`${item.type}/${item.pk}`} variant="minimal" size="small" className="gx-br-objlink" title={item.title} draggable onDragStart={(event) => { event.dataTransfer.effectAllowed = "copyLink"; event.dataTransfer.setData("text/uri-list", new URL(`/workspace/dossier?${new URLSearchParams({ object: `${item.type}/${item.pk}` })}`, location.origin).href); event.dataTransfer.setData("text/plain", item.title); }} icon={<IconFor name={v.icon} color={v.color} />} text={item.title} onClick={(event) => onOpen(item, event)} onMouseDown={(event) => { if (event.button === 1) event.preventDefault(); }} onAuxClick={(event) => { if (event.button !== 1) return; event.preventDefault(); onOpen(item, event); }} />
										))}
									</div>
								)}
								{open && group.more && !limit && <Button variant="minimal" size="small" className="gx-br-loadmore" text="Load more" loading={group.loading} onClick={(event) => load(event.currentTarget, group.link.apiName)} />}
							</div>
						);
					})}
			</div>
			{profile.status === "ready" && !profile.linksLoading && onViewAll && limit && groups.some((group) => group.items.length > limit || group.more) && (
				<div className="gx-br-card-foot">
					<Button size="small" variant="minimal" className="gx-br-viewall" text={`View all ${profile.linkCount}${profile.links.some((g) => g.more) ? "+" : ""}`} endIcon="arrow-right" onClick={onViewAll} />
				</div>
			)}
		</div>
	);
};

export const ProfileMediaCard = ({ profile }: { profile: Profile }) => (
	<div className="gx-br-card gx-br-profile-media">
		<div className="gx-br-card-head">
			<IconFor name="media" color="#8abbff" />
			<span className="gx-br-card-title" title="Media">Media</span>
			<span className="gx-br-card-sum">{profile.media.length}</span>
		</div>
		<div className="gx-br-media-grid">
			{profile.media.map((item) => (
				<a key={item.key} className="gx-br-media-item" href={item.url} target="_blank" rel="noreferrer noopener" title={item.label}>
					<img src={item.url} alt={item.label} loading="lazy" />
					<span>{item.label}</span>
				</a>
			))}
		</div>
	</div>
);
