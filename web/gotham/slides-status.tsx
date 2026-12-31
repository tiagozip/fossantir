import { Button } from "@blueprintjs/core";
import { useSlideTriggerKeys } from "./slides-trigger-keys";

export const SLIDES_SAVE_ERROR = "Could not save changes. Select Save to retry.";

export const SlidesStatus = ({ status, onRetry }: { status: string; onRetry: () => void }) => {
	const triggerKeys = useSlideTriggerKeys();
	if (!status) return null;
	if (status === SLIDES_SAVE_ERROR) {
		return (
			<span className="gx-sl-status gx-sl-status-error" role="alert">
				<span>Could not save changes.</span>
				<Button {...triggerKeys} variant="minimal" size="small" icon="refresh" text="Retry Save" onClick={onRetry} />
			</span>
		);
	}
	if (/^(Could not|Some objects could not|The slide you dropped onto was removed)/.test(status)) {
		return (
			<span className="gx-sl-status gx-sl-status-error" role="alert">
				{status}
			</span>
		);
	}
	return (
		<output className="gx-sl-status">{status}</output>
	);
};
