import { Button, Dialog, DialogBody, DialogFooter, FormGroup, TextArea } from "@blueprintjs/core";
import { useEffect, useRef, useState } from "react";
import "./gaia-layer-description.css";

export const LayerDescriptionDialog = ({ name, description, onSave, onClose }: { name: string; description: string; onSave: (description: string) => void; onClose: () => void }) => {
	const [draft, setDraft] = useState(description);
	const container = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const dismiss = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.keyCode === 229 || !(event.target instanceof Node) || !container.current?.contains(event.target)) return;
			event.preventDefault();
			event.stopPropagation();
			onClose();
		};
		document.addEventListener("keydown", dismiss);
		return () => document.removeEventListener("keydown", dismiss);
	}, [onClose]);
	return <Dialog isOpen containerRef={container} className="bp6-dark" title={description ? "Edit description" : "Add description"} shouldReturnFocusOnClose={false} canEscapeKeyClose={false} onClose={onClose}>
		<form onSubmit={(event) => { event.preventDefault(); onSave(draft.trim()); }}>
			<DialogBody>
				<p>{name}</p>
				<FormGroup label="Description" labelFor="gx-layer-description">
					<TextArea id="gx-layer-description" autoFocus fill rows={4} maxLength={2000} value={draft} onChange={(event) => setDraft(event.currentTarget.value)} />
				</FormGroup>
			</DialogBody>
			<DialogFooter actions={<><Button text="Cancel" onClick={onClose} /><Button text="Save" intent="primary" type="submit" /></>} />
		</form>
	</Dialog>;
};
