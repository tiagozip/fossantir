import { Button, Checkbox, Dialog, DialogBody, DialogFooter, FormGroup, HTMLSelect, InputGroup, NonIdealState } from "@blueprintjs/core";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { ObjectType } from "./api";
import { type BoardProfile, type ProfileTab, defaultProfile, panelLabels, readBoardProfile } from "./workbench-profile";
import "./workbench-profile.css";

const shift = <T,>(values: T[], index: number, delta: number) => {
	const next = [...values];
	[next[index], next[index + delta]] = [next[index + delta], next[index]];
	return next;
};

export const WorkbenchProfileEditor = ({ profile, types, onApply, onClose }: { profile?: unknown; types: ObjectType[]; onApply: (value: BoardProfile) => void; onClose: () => void }) => {
	const [draft, setDraft] = useState<BoardProfile>(() => structuredClone(readBoardProfile(profile) ?? defaultProfile));
	const [panelKind, setPanelKind] = useState<ProfileTab["kind"]>("properties");
	const insertedPanel = useRef<string>();
	const dialogContainer = useRef<HTMLDivElement | null>(null);
	const pressedButton = useRef<{ target: HTMLButtonElement; key: string } | null>(null);
	const blockedRelease = useRef<{ target: HTMLButtonElement } | null>(null);
	const guardKeyDown = useCallback((event: KeyboardEvent) => {
		const composing = event.isComposing || event.keyCode === 229;
		if (event.key === "Escape" && composing) {
			event.stopPropagation();
			return;
		}
		if (!(event.target instanceof HTMLButtonElement)) {
			if (composing) pressedButton.current = null;
			return;
		}
		if (event.key !== "Enter" && event.key !== " ") {
			if (composing) pressedButton.current = null;
			return;
		}
		const startedHere = pressedButton.current?.target === event.target && pressedButton.current.key === event.key;
		if (composing || (event.repeat && !startedHere)) {
			pressedButton.current = null;
			event.preventDefault();
			event.stopPropagation();
			return;
		}
		if (!event.repeat) pressedButton.current = { target: event.target, key: event.key };
	}, []);
	const guardKeyUp = useCallback((event: KeyboardEvent) => {
		const composing = event.isComposing || event.keyCode === 229;
		if (!(event.target instanceof HTMLButtonElement) || (event.key !== "Enter" && event.key !== " ")) {
			if (composing) pressedButton.current = null;
			return;
		}
		const startedHere = pressedButton.current?.target === event.target && pressedButton.current.key === event.key;
		pressedButton.current = null;
		if (startedHere && !composing) return;
		event.preventDefault();
		const release = { target: event.target };
		blockedRelease.current = release;
		queueMicrotask(() => {
			if (blockedRelease.current === release) blockedRelease.current = null;
		});
	}, []);
	const guardClick = useCallback((event: MouseEvent) => {
		if (event.detail !== 0 || blockedRelease.current?.target !== event.target) return;
		event.preventDefault();
		event.stopPropagation();
	}, []);
	const clearPressedButton = useCallback(() => {
		pressedButton.current = null;
	}, []);
	const setDialogContainer = useCallback((node: HTMLDivElement | null) => {
		dialogContainer.current?.removeEventListener("keydown", guardKeyDown, true);
		dialogContainer.current?.removeEventListener("keyup", guardKeyUp, true);
		dialogContainer.current?.removeEventListener("click", guardClick, true);
		dialogContainer.current?.removeEventListener("focusout", clearPressedButton);
		dialogContainer.current = node;
		node?.addEventListener("keydown", guardKeyDown, true);
		node?.addEventListener("keyup", guardKeyUp, true);
		node?.addEventListener("click", guardClick, true);
		node?.addEventListener("focusout", clearPressedButton);
	}, [clearPressedButton, guardClick, guardKeyDown, guardKeyUp]);
	useLayoutEffect(() => {
		if (!insertedPanel.current) return;
		document.getElementById(`wb-panel-${insertedPanel.current}`)?.focus();
		insertedPanel.current = undefined;
	});
	const [savedSelections, setSavedSelections] = useState(() => {
		const selections = new Map<string, Map<string, { objectType: string; keys: string[] }>>();
		for (const tab of draft.tabs) {
			if (tab.kind !== "properties" || !tab.selection) continue;
			selections.set(tab.id, new Map([[tab.selection.objectType, tab.selection]]));
		}
		return selections;
	});
	const [savedPropertyKeys] = useState(() => {
		const keys = new Map<string, string[]>();
		for (const tab of draft.tabs) {
			if (tab.kind !== "properties" || !tab.selection) continue;
			keys.set(tab.selection.objectType, [...(keys.get(tab.selection.objectType) ?? []), ...tab.selection.keys]);
		}
		return keys;
	});
	useLayoutEffect(() => {
		const active = document.activeElement;
		const origin = [...document.querySelectorAll<HTMLElement>(".gx-bar-menus .gx-bar-menu")].find((button) => button.textContent?.trim() === "File") ?? active;
		return () => {
			requestAnimationFrame(() => {
				if (document.activeElement === document.body && origin instanceof HTMLElement && origin.isConnected) origin.focus({ preventScroll: true });
			});
		};
	}, []);
	const unsupported = profile !== undefined && !readBoardProfile(profile);
	const valid = !!readBoardProfile(draft);
	const patchTab = (index: number, tab: ProfileTab) => setDraft({ ...draft, tabs: draft.tabs.map((value, i) => i === index ? tab : value) });
	const removeRow = (kind: "tabs" | "checklist", index: number, trigger: HTMLElement) => {
		const rows = draft[kind];
		if (document.activeElement === trigger) {
			const adjacent = rows[index + 1] ?? rows[index - 1];
			const target = adjacent ? `wb-${kind === "tabs" ? "panel" : "step"}-${adjacent.id}` : "wb-add-requirement";
			document.getElementById(target)?.focus();
		}
		setDraft({ ...draft, [kind]: rows.filter((_, i) => i !== index) });
	};
	const moveRow = (kind: "tabs" | "checklist", index: number, delta: number, trigger: HTMLElement) => {
		const rows = draft[kind];
		const destination = index + delta;
		if (document.activeElement === trigger && (destination === 0 || destination === rows.length - 1)) {
			document.getElementById(`wb-${kind === "tabs" ? "panel" : "step"}-${rows[index].id}`)?.focus();
		}
		setDraft(kind === "tabs" ? { ...draft, tabs: shift(draft.tabs, index, delta) } : { ...draft, checklist: shift(draft.checklist, index, delta) });
	};
	return <Dialog isOpen title="Configure board profile" onClose={onClose} containerRef={setDialogContainer} className="bp6-dark gx-wb-profile-editor">
		<DialogBody>
			{unsupported ? <NonIdealState icon="warning-sign" title="Unsupported profile configuration" description="This profile cannot be edited by this version. The saved configuration has not been changed." /> : <>
				<p>Configure the panels and requirements for this board. Object properties are read from the ontology, not copied into cards. Changes apply to every card on this board.</p>
				<h3>Detail panels</h3>
				<ol className="gx-wb-config-list">
					{draft.tabs.map((tab, index) => <li key={tab.id}>
						<div className="gx-wb-config-row">
							<FormGroup label={`Panel ${index + 1} title`} labelFor={`wb-panel-${tab.id}`}><InputGroup id={`wb-panel-${tab.id}`} value={tab.label} onValueChange={(label) => patchTab(index, { ...tab, label })} /></FormGroup>
							<span>{panelLabels[tab.kind]}</span>
							<Button icon="arrow-up" aria-label={`Move panel ${index + 1} up`} disabled={index === 0} onClick={(event) => moveRow("tabs", index, -1, event.currentTarget)} />
							<Button icon="arrow-down" aria-label={`Move panel ${index + 1} down`} disabled={index === draft.tabs.length - 1} onClick={(event) => moveRow("tabs", index, 1, event.currentTarget)} />
							<Button icon="cross" aria-label={`Remove panel ${index + 1}`} disabled={draft.tabs.length === 1} onClick={(event) => removeRow("tabs", index, event.currentTarget)} />
						</div>
						{tab.kind === "properties" && <>
							<FormGroup label="Property source" labelFor={`wb-source-${tab.id}`}><HTMLSelect id={`wb-source-${tab.id}`} value={tab.selection?.objectType ?? ""} onChange={(event) => {
								const selections = new Map(savedSelections.get(tab.id));
								if (tab.selection) selections.set(tab.selection.objectType, tab.selection);
								setSavedSelections(new Map(savedSelections).set(tab.id, selections));
								const type = types.find((type) => type.apiName === event.target.value);
								patchTab(index, { ...tab, selection: selections.get(event.target.value) ?? (type ? { objectType: type.apiName, keys: Object.keys(type.properties).filter((key) => !key.startsWith("__")) } : undefined) });
							}}>
								<option value="">All properties of the selected object</option>
								{[...new Set([...(savedSelections.get(tab.id)?.keys() ?? []), ...(tab.selection ? [tab.selection.objectType] : [])])].filter((name) => !types.some((type) => type.apiName === name)).map((name) => <option key={name} value={name}>{name} (unavailable)</option>)}
								{types.map((type) => <option key={type.apiName} value={type.apiName}>{type.displayName}</option>)}
							</HTMLSelect></FormGroup>
							{tab.selection && <fieldset><legend>Visible properties (select at least one)</legend>
								{[...new Set([...Object.keys(types.find((type) => type.apiName === tab.selection?.objectType)?.properties ?? {}), ...(savedPropertyKeys.get(tab.selection.objectType) ?? []), ...tab.selection.keys])].filter((key) => !key.startsWith("__")).map((key) => <Checkbox key={key} label={types.find((type) => type.apiName === tab.selection?.objectType)?.properties[key]?.displayName ?? key} checked={tab.selection?.keys.includes(key)} onChange={() => {
									if (!tab.selection) return;
									patchTab(index, { ...tab, selection: { ...tab.selection, keys: tab.selection.keys.includes(key) ? tab.selection.keys.filter((value) => value !== key) : [...tab.selection.keys, key] } });
								}} />)}
							</fieldset>}
						</>}
					</li>)}
				</ol>
				<div className="gx-wb-config-row"><HTMLSelect aria-label="New panel content" value={panelKind} onChange={(event) => setPanelKind(event.target.value as ProfileTab["kind"])} options={Object.entries(panelLabels).map(([value, label]) => ({ value, label, disabled: value !== "properties" && draft.tabs.some((tab) => tab.kind === value) }))} />
					<Button text="Add panel" disabled={panelKind !== "properties" && draft.tabs.some((tab) => tab.kind === panelKind)} onClick={(event) => {
						const id = crypto.randomUUID();
						if (panelKind !== "properties" && document.activeElement === event.currentTarget) insertedPanel.current = id;
						setDraft({ ...draft, tabs: [...draft.tabs, { id, kind: panelKind, label: panelLabels[panelKind] }] });
					}} /></div>
				<h3>Checklist requirements</h3>
				<p>Completion follows each requirement when reordered. New requirements start incomplete. Removed requirements lose their completion state when applied. Editing requirements never moves cards automatically.</p>
				<ol className="gx-wb-config-list">{draft.checklist.map((step, index) => <li key={step.id}><div className="gx-wb-config-row">
					<FormGroup label={`Requirement ${index + 1}`} labelFor={`wb-step-${step.id}`}><InputGroup id={`wb-step-${step.id}`} value={step.label} onValueChange={(label) => setDraft({ ...draft, checklist: draft.checklist.map((value, i) => i === index ? { ...value, label } : value) })} /></FormGroup>
					<Button icon="arrow-up" aria-label={`Move requirement ${index + 1} up`} disabled={index === 0} onClick={(event) => moveRow("checklist", index, -1, event.currentTarget)} />
					<Button icon="arrow-down" aria-label={`Move requirement ${index + 1} down`} disabled={index === draft.checklist.length - 1} onClick={(event) => moveRow("checklist", index, 1, event.currentTarget)} />
					<Button icon="cross" aria-label={`Remove requirement ${index + 1}`} onClick={(event) => removeRow("checklist", index, event.currentTarget)} />
				</div></li>)}</ol>
				<Button id="wb-add-requirement" text="Add requirement" icon="add" onClick={() => setDraft({ ...draft, checklist: [...draft.checklist, { id: crypto.randomUUID(), label: "New requirement" }] })} />
				{!valid && <p role="alert">Use non-empty titles and select at least one property for each filtered property panel.</p>}
			</>}
		</DialogBody>
		<DialogFooter actions={<><Button text="Cancel" onClick={onClose} /><Button intent="primary" text="Apply profile" disabled={unsupported || !valid} onClick={() => onApply(draft)} /></>} />
	</Dialog>;
};
