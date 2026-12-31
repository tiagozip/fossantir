import { Button, InputGroup } from "@blueprintjs/core";
import type { ReactNode, Ref } from "react";
import { IconFor } from "./ui";

type TrackPanelFrameProps = {
	title: string;
	count?: number;
	query: string;
	onQuery: (value: string) => void;
	onClose: () => void;
	searchRef?: Ref<HTMLInputElement>;
	children: ReactNode;
	toolbar?: ReactNode;
	footer?: ReactNode;
};

const TrackFrameIcon = ({ label, name }: { label: string; name: "layers" | "locate" }) => (
	<span className="gx-track-panel-tab" aria-hidden="true" title={label}>
		<IconFor name={name} size={16} />
	</span>
);

export const TrackPanelFrame = ({ title, count, query, onQuery, onClose, searchRef, children, toolbar, footer }: TrackPanelFrameProps) => (
	<aside className="gx-track-panel" aria-label={title}>
		<header className="gx-track-panel-head">
			<div className="gx-track-panel-heading">
				<TrackFrameIcon label="Tracks" name="locate" />
				<span className="gx-track-panel-title">{title}</span>
				{count !== undefined && <span className="gx-track-panel-count">{count.toLocaleString()}</span>}
			</div>
			<Button variant="minimal" className="gx-track-panel-close" aria-label={`Close ${title.toLowerCase()}`} onKeyDown={(event) => {
				if (event.key !== "End" && event.key !== "Home") return;
				const panel = event.currentTarget.closest(".gx-track-panel");
				if (!panel || panel.scrollHeight <= panel.clientHeight) return;
				event.preventDefault();
				panel.scrollTop = event.key === "End" ? panel.scrollHeight : 0;
			}} onClick={onClose}>
				<IconFor name="chevron-left" size={14} />
			</Button>
		</header>
		<div className="gx-track-panel-tools">
			<TrackFrameIcon label="Track list" name="layers" />
			<InputGroup inputRef={searchRef} leftIcon="search" value={query} onValueChange={onQuery} placeholder="Search tracks" aria-label="Search tracks" onKeyDown={(event) => {
				if (event.key !== "Escape" || event.nativeEvent.isComposing || event.keyCode === 229) return;
				event.preventDefault();
				event.stopPropagation();
				if (query) onQuery("");
				else event.currentTarget.blur();
			}} />
			{toolbar}
		</div>
		<section className="gx-track-panel-scroll" aria-label="Track list">{children}</section>
		{footer && <section className="gx-track-panel-footer" aria-label="Track notice">{footer}</section>}
	</aside>
);
