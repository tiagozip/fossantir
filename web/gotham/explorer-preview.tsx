import { Button, Divider, NonIdealState, Spinner, Tag } from "@blueprintjs/core";
import { useEffect, useRef, useState } from "react";
import { type LinkType, type ObjectType, linkTypes } from "./api";
import { badgeInk } from "./badge-ink";
import { propertyIcon } from "./explorer-icons";
import { humanize, IconFor, visualOf } from "./ui";

export const TypePreview = ({ open = true, type, count, types, onExplore }: { open?: boolean; type: ObjectType; count: number; types: ObjectType[]; onExplore: () => void }) => {
	const [result, setResult] = useState<{ type: string; attempt: number; links: LinkType[] | null }>();
	const [attempt, setAttempt] = useState(0);
	const exploreButton = useRef<HTMLButtonElement>(null);
	const links = result?.type === type.apiName && result.attempt === attempt ? result.links : undefined;
	useEffect(() => {
		let current = true;
		linkTypes(type.apiName, true)
			.catch(() => null)
			.then((found) => {
				if (current) setResult({ type: type.apiName, attempt, links: found });
			});
		return () => {
			current = false;
		};
	}, [type.apiName, attempt]);
	const v = visualOf(type.apiName, type);
	const properties = Object.entries(type.properties);
	return (
		<div className="gx-oe-pv" role="dialog" aria-label={`${type.pluralDisplayName ?? type.displayName} preview`}>
			<header className="gx-oe-pv-head">
				<span className="gx-oe-icon" style={{ background: v.color, color: badgeInk(v.color), width: 30, height: 30 }}>
					<IconFor name={v.icon} size={16} />
				</span>
				<span className="gx-oe-pv-title">
					<span className="gx-oe-pv-name">{type.pluralDisplayName ?? type.displayName}</span>
					<span className="gx-oe-pv-sub">{count.toLocaleString()} objects</span>
				</span>
			</header>
			<Divider />
			<section className="gx-oe-pv-section">
				<span className="gx-oe-pv-label">Description</span>
				<p className="gx-oe-pv-desc">{type.description || "No description"}</p>
			</section>
			<Divider />
			<section className="gx-oe-pv-section">
				<span className="gx-oe-pv-label">
					Properties
					<Tag round minimal className="gx-oe-count">
						{properties.length}
					</Tag>
				</span>
				<ul className="gx-oe-pv-list">
					{properties.map(([key, def]) => (
						<li key={key} className="gx-oe-pv-row">
							<IconFor name={propertyIcon(def.dataType.type)} size={12} />
							<span title={def.displayName ?? humanize(key)}>{def.displayName ?? humanize(key)}</span>
						</li>
					))}
				</ul>
			</section>
			<Divider />
			<section className="gx-oe-pv-section">
				<span className="gx-oe-pv-label">
					Linked object types
					{links && (
						<Tag round minimal className="gx-oe-count">
							{links.length}
						</Tag>
					)}
				</span>
				{links === undefined && <Spinner size={16} />}
				{links === null && <NonIdealState className="gx-oe-pv-none" title="Could not load linked object types" action={<Button text="Try again" onClick={() => {
								if (!open) return;
								exploreButton.current?.focus();
								setAttempt((n) => n + 1);
							}} />} />}
				{links && !links.length && <NonIdealState className="gx-oe-pv-none" title="No linked object types" />}
				{links && links.length > 0 && (
					<ul className="gx-oe-pv-list">
						{links.map((l) => {
							const target = types.find((t) => t.apiName === l.objectTypeApiName);
							return (
								<li key={l.apiName} className="gx-oe-pv-row">
									<IconFor name={visualOf(target?.apiName, target).icon} size={12} color={visualOf(target?.apiName, target).color} />
									<span title={l.displayName}>{l.displayName}</span>
									<span className="gx-oe-pv-muted" title={target?.pluralDisplayName ?? target?.displayName ?? l.objectTypeApiName}>{target?.pluralDisplayName ?? target?.displayName ?? l.objectTypeApiName}</span>
								</li>
							);
						})}
					</ul>
				)}
			</section>
			<Divider />
			<footer className="gx-oe-pv-foot">
				<Button ref={exploreButton} intent="primary" icon="search-template" text="Start exploration" onClick={() => { if (open) onExplore(); }} />
			</footer>
		</div>
	);
};
