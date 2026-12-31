import { Button } from "@blueprintjs/core";
import type { IconName } from "@blueprintjs/icons";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { fileKinds, type FileKind } from "../../server/lib/gotham-kinds";
import { getObject, objectTypes, type Saved, saved, titleOf } from "./api";
import { gothamAppFor } from "./paths";
import { IconFor, navigate, usePeople, visualOf } from "./ui";

export type Mention = { type: string; pk: string; title: string };

const parseUrl = (value: string, base?: string) => {
	try {
		return new URL(value, base);
	} catch {
		return undefined;
	}
};
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const URL_RE = /https?:\/\/[^\s<>"'`]+[^\s<>"'`.,;:!?)\]}]/g;

export const urlsIn = (text: string) => [...new Set((text.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]+`/g, "").match(URL_RE) ?? []).slice(0, 4))];

export const openInApp = (href: string, e: React.MouseEvent) => {
	if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
	const url = parseUrl(href, location.href);
	if (!url || url.origin !== location.origin) return;
	e.preventDefault();
	navigate(`${url.pathname}${url.search}${url.hash}`);
};

type Ctx = { mentions: Mention[]; renderMention: (m: Mention, key: string) => ReactNode };

const inline = (text: string, ctx: Ctx, prefix: string): ReactNode[] => {
	const titles = ctx.mentions.map((m) => `@${escapeRe(m.title)}`).sort((a, b) => b.length - a.length);
	const pattern = new RegExp(`${titles.length ? `(${titles.join("|")})|` : "()"}(\`[^\`\\n]+\`)|(\\*\\*[^*\\n]+\\*\\*)|(\\*[^*\\s][^*\\n]*\\*|_[^_\\s][^_\\n]*_)|(${URL_RE.source})`, "g");
	const out: ReactNode[] = [];
	let last = 0;
	for (const match of text.matchAll(pattern)) {
		const at = match.index ?? 0;
		if (at > last) out.push(text.slice(last, at));
		const key = `${prefix}:${at}`;
		const [whole, mention, code, bold, italic, url] = match;
		if (mention) {
			const hit = ctx.mentions.find((m) => `@${m.title}` === mention);
			out.push(hit ? ctx.renderMention(hit, key) : mention);
		} else if (code) out.push(<code key={key}>{code.slice(1, -1)}</code>);
		else if (bold) out.push(<strong key={key}>{inline(bold.slice(2, -2), ctx, key)}</strong>);
		else if (italic) out.push(<em key={key}>{inline(italic.slice(1, -1), ctx, key)}</em>);
		else if (url)
			out.push(
				<a key={key} className="gx-ch-link" href={url} target="_blank" rel="noreferrer noopener" onClick={(e) => openInApp(url, e)}>
					{url}
				</a>,
			);
		else out.push(whole);
		last = at + whole.length;
	}
	if (last < text.length) out.push(text.slice(last));
	return out;
};

export const RichText = ({ text, mentions, renderMention }: { text: string } & Ctx) => {
	const parts = text.split(/```(?:[a-z0-9-]*\n)?([\s\S]*?)```/g);
	return (
		<>
			{parts.map((part, n) => {
				const key = `b${n}`;
				if (n % 2) return <pre key={key} className="gx-ch-pre">{part.replace(/\n$/, "")}</pre>;
				const trimmed = part.replace(n > 0 ? /^\n/ : /^$/, "").replace(n < parts.length - 1 ? /\n$/ : /^$/, "");
				return trimmed ? <span key={key}>{inline(trimmed, { mentions, renderMention }, key)}</span> : null;
			})}
		</>
	);
};

type Unfurl = { url: string; title?: string; description?: string; image?: string; site?: string } | null;
const unfurls = new Map<string, Promise<Unfurl>>();

const unfurl = (url: string) => {
	const cached = unfurls.get(url);
	if (cached) return cached;
	const next = fetch(`/gotham/api/unfurl?url=${encodeURIComponent(url)}`, { credentials: "same-origin" })
		.then((r) => (r.ok ? (r.json() as Promise<{ data: Unfurl }>) : { data: null }))
		.then((r) => r.data)
		.catch(() => null);
	unfurls.set(url, next);
	return next;
};

const appLabels: Record<string, { name: string; icon: IconName }> = {
	gaia: { name: "Map", icon: "globe-network" },
	graph: { name: "Graph", icon: "graph" },
	dossier: { name: "Dossier", icon: "document" },
	explorer: { name: "Object Explorer", icon: "search-around" },
	workbench: { name: "Target Workbench", icon: "layout-grid" },
	sheets: { name: "Sheet", icon: "th" },
	slides: { name: "Slides", icon: "presentation" },
	chat: { name: "Chat", icon: "chat" },
	warroom: { name: "War Room", icon: "people" },
	browser: { name: "Browser", icon: "folder-open" },
	inbox: { name: "Inbox", icon: "inbox" },
	video: { name: "Video", icon: "video" },
};

const inAppTarget = (href: string) => {
	const url = parseUrl(href);
	if (!url || url.origin !== location.origin) return undefined;
	const segment = url.pathname.match(/^\/(?:workspace|gotham)\/([^/?#]+)/)?.[1];
	if (!segment) return undefined;
	const app = gothamAppFor(segment, url.hash) ?? (segment in appLabels ? segment : undefined);
	return app ? { app, url } : undefined;
};

const ObjectCard = ({ href, type, pk }: { href: string; type: string; pk: string }) => {
	const [info, setInfo] = useState<{ title: string; typeName: string; icon: IconName; color: string }>();
	useEffect(() => {
		let live = true;
		Promise.all([getObject(type, pk), objectTypes().catch(() => [])])
			.then(([obj, types]) => {
				if (!live) return;
				const t = types.find((x) => x.apiName === type);
				const v = visualOf(type, t);
				setInfo({ title: titleOf(obj, t), typeName: t?.displayName ?? type, icon: v.icon, color: v.color });
			})
			.catch(() => live && setInfo({ title: pk, typeName: type, icon: "cube", color: "#8F99A8" }));
		return () => { live = false; };
	}, [type, pk]);
	return (
		<a className="gx-ch-embed gx-ch-embed-app" href={href} onClick={(e) => openInApp(href, e)}>
			<span className="gx-ch-card-icon">
				<IconFor name={info?.icon ?? "cube"} size={20} color={info?.color} />
			</span>
			<span className="gx-ch-card-body">
				<span className="gx-ch-link">{info?.title ?? pk}</span>
				<span className="gx-ch-muted">{info?.typeName ?? "Object"}</span>
			</span>
		</a>
	);
};

const ExternalCard = ({ url }: { url: string }) => {
	const [data, setData] = useState<Unfurl>();
	useEffect(() => {
		let live = true;
		unfurl(url).then((d) => live && setData(d));
		return () => {
			live = false;
		};
	}, [url]);
	if (!data) return null;
	if (data.image && !data.title && !data.description)
		return (
			<a href={url} target="_blank" rel="noreferrer noopener" className="gx-ch-image" aria-label={`Open image from ${url}`}>
				<img src={data.image} alt="" loading="lazy" referrerPolicy="no-referrer" />
			</a>
		);
	return (
		<a className="gx-ch-embed" href={url} target="_blank" rel="noreferrer noopener">
			<span className="gx-ch-embed-text">
				<span className="gx-ch-muted">{data.site}</span>
				{data.title && <span className="gx-ch-link gx-ch-embed-title">{data.title}</span>}
				{data.description && <span className="gx-ch-embed-desc">{data.description}</span>}
			</span>
			{data.image && <img className="gx-ch-embed-img" src={data.image} alt="" loading="lazy" referrerPolicy="no-referrer" />}
		</a>
	);
};

const ArtifactCard = ({ href, kind, id }: { href: string; kind: FileKind; id: string }) => {
	const [item, setItem] = useState<Saved>();
	const [unavailable, setUnavailable] = useState(false);
	const [attempt, setAttempt] = useState(0);
	const [loading, setLoading] = useState(true);
	const cardRef = useRef<HTMLAnchorElement>(null);
	const retryRef = useRef<HTMLButtonElement>(null);
	const owner = typeof item?.owner === "string" ? item.owner : item?.createdBy;
	const find = usePeople([owner]);
	const config = fileKinds[kind];
	useEffect(() => {
		let live = true;
		setItem(undefined);
		setLoading(true);
		saved.get(kind, encodeURIComponent(id))
			.then((value) => {
				if (!live) return;
				if (attempt > 0 && document.activeElement === retryRef.current) cardRef.current?.focus();
				setUnavailable(false);
				setLoading(false);
				setItem(value);
			})
			.catch(() => {
				if (!live) return;
				setUnavailable(true);
				setLoading(false);
			});
		return () => { live = false; };
	}, [kind, id, attempt]);
	const title = String(item?.[config.field] ?? (unavailable ? "Attachment unavailable" : config.label));
	const classification = typeof item?.classification === "string" ? item.classification : undefined;
	return (
		<span className="gx-ch-artifact-wrap">
			<a ref={cardRef} className="gx-ch-embed gx-ch-embed-app gx-ch-artifact" href={href} onClick={(e) => openInApp(href, e)}>
				<span className="gx-ch-card-icon"><IconFor name={config.icon} size={20} color="#4c90f0" /></span>
				<span className="gx-ch-card-body">
					<span className="gx-ch-artifact-title" title={title}>{title}</span>
					{owner && <span className="gx-ch-muted">by {find(owner)?.displayName ?? owner}</span>}
					{classification && <span className="gx-ch-muted">{classification}</span>}
				</span>
				<span className="gx-ch-artifact-preview">Preview is<br />unavailable</span>
			</a>
			{unavailable && <Button ref={retryRef} variant="minimal" small className="gx-ch-artifact-retry" aria-disabled={loading} onClick={() => !loading && setAttempt((value) => value + 1)}>Retry attachment</Button>}
		</span>
	);
};

export const LinkEmbed = ({ url }: { url: string }) => {
	if (/\.(png|jpe?g|gif|webp|avif)(\?[^#]*)?$/i.test(parseUrl(url)?.pathname ?? ""))
		return (
			<a href={url} target="_blank" rel="noreferrer noopener" className="gx-ch-image" aria-label={`Open image from ${url}`}>
				<img src={url} alt="" loading="lazy" referrerPolicy="no-referrer" />
			</a>
		);
	const target = inAppTarget(url);
	if (!target) return <ExternalCard url={url} />;
	const object = target.url.searchParams.get("object")?.match(/^([^/]+)\/(.+)$/);
	if (target.app === "dossier" && object) return <ObjectCard href={url} type={object[1]} pk={object[2]} />;
	const artifact = (Object.keys(fileKinds) as FileKind[]).find((kind) => fileKinds[kind].app === target.app && target.url.searchParams.has(fileKinds[kind].param));
	if (artifact) {
		const id = target.url.searchParams.get(fileKinds[artifact].param);
		if (id) return <ArtifactCard href={url} kind={artifact} id={id} />;
	}
	const label = appLabels[target.app] ?? { name: target.app, icon: "application" as IconName };
	const detail = [...target.url.searchParams.values()][0];
	return (
		<a className="gx-ch-embed gx-ch-embed-app" href={url} onClick={(e) => openInApp(url, e)}>
			<span className="gx-ch-card-icon">
				<IconFor name={label.icon} size={20} color="#4c90f0" />
			</span>
			<span className="gx-ch-card-body">
				<span className="gx-ch-link">Open in {label.name}</span>
				<span className="gx-ch-muted">{detail ? detail.slice(0, 80) : target.url.pathname}</span>
			</span>
		</a>
	);
};
