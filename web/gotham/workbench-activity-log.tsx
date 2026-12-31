import { Icon, Tag } from "@blueprintjs/core";
import type { Person } from "./api";
import { PersonAvatar } from "./ui";
import { type ActivityChange, type ActivityEvent, activityItems, describeChange, fieldLabel, type LegacyEntry } from "./workbench-activity";
import "./workbench-activity.css";

type Props = { card: { log?: LegacyEntry[]; events?: ActivityEvent[] }; find: (key?: string) => Person | undefined };

const valueText = (change: ActivityChange, side: "from" | "to", nameOf: (id: string) => string | undefined) => {
	const value = change[side];
	const label = side === "from" ? change.fromLabel : change.toLabel;
	if (value === undefined) return undefined;
	if (change.field === "stage") return label ?? String(value);
	if (change.field === "priority") return `Priority ${String(value)}`;
	if (change.field === "assignee") return typeof value === "string" && value ? (nameOf(value) ?? label ?? value) : "Unassigned";
	return value ? "Complete" : "Open";
};

const time = (at: string) => new Date(at).toLocaleString();

const EventItem = ({ event, find }: { event: ActivityEvent; find: Props["find"] }) => {
	const nameOf = (id: string) => find(id)?.displayName;
	const actor = event.by ? (nameOf(event.by) ?? event.by) : "Unknown user";
	return (
		<li className="gx-wb-event" data-event-id={event.id} data-action={event.action}>
			<div className="gx-wb-event-head">
				<PersonAvatar person={find(event.by)} fallback={actor} size={24} />
				<b className="gx-wb-event-actor">{actor}</b>
				<time className="gx-wb-sub" dateTime={event.at}>{time(event.at)}</time>
			</div>
			<div className="gx-wb-event-body">
				<span className="gx-wb-event-title">
					{describeChange(event.changes[0], nameOf)}
					{event.changes.length === 1 && valueText(event.changes[0], "from", nameOf) !== undefined && <span className="gx-wb-sub gx-wb-event-was">was {valueText(event.changes[0], "from", nameOf)}</span>}
				</span>
				{event.changes.length > 1 && <ul className="gx-wb-event-changes" aria-label="Changed properties">
					{event.changes.map((change) => {
						const from = valueText(change, "from", nameOf);
						return (
							<li key={`${change.field}:${change.key ?? ""}`} data-field={change.field}>
								<span className="gx-wb-sub gx-wb-event-field">{change.field === "requirement" ? (change.label ?? fieldLabel.requirement) : fieldLabel[change.field]}</span>
								<span className="gx-wb-event-values">
									{from !== undefined && <span className="gx-wb-event-from">{from}</span>}
									{from !== undefined && <Icon icon="arrow-right" size={12} aria-label="changed to" />}
									<span className="gx-wb-event-to">{valueText(change, "to", nameOf)}</span>
									{change.automatic && <Tag minimal className="gx-wb-event-auto">Automatic</Tag>}
								</span>
							</li>
						);
					})}
				</ul>}
			</div>
		</li>
	);
};

export const ActivityLog = ({ card, find }: Props) => (
	<ol className="gx-wb-log">
		{activityItems(card)
			.reverse()
			.map((item) =>
				item.type === "event" ? (
					<EventItem key={item.id} event={item.event} find={find} />
				) : (
					<li key={item.id}>
						<span className="gx-wb-log-text">
							{item.entry.by && <PersonAvatar person={find(item.entry.by)} fallback={item.entry.by} size={16} />}
							{item.entry.by && <b>{find(item.entry.by)?.displayName ?? item.entry.by}</b>}
							{item.entry.text}
						</span>
						<span className="gx-wb-sub">{time(item.entry.at)}</span>
					</li>
				),
			)}
	</ol>
);
