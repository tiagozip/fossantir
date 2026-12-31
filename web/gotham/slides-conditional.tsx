import { Button, FormGroup, HTMLSelect, InputGroup, TextArea } from "@blueprintjs/core";
import { useId, useRef, useState } from "react";
import { useSlideTriggerKeys } from "./slides-trigger-keys";
import { civilianTemplate, parseTemplateDefinition, type SlideTemplate, type TemplateDefinition, templateSections, templateValues } from "./slides-template";
import "./slides-conditional.css";

export const SlideTemplateEditor = ({ template, source, definitions, onChange }: { template?: SlideTemplate; source?: [string, string][]; definitions: TemplateDefinition[]; onChange: (next: SlideTemplate) => void }) => {
	const id = useId();
	const [draft, setDraft] = useState(() => JSON.stringify(template?.definition ?? civilianTemplate(), null, 2));
	const [error, setError] = useState("");
	const summaryRef = useRef<HTMLElement>(null);
	const removeKey = useRef<string | undefined>(undefined);
	const templateKeys = useSlideTriggerKeys();
	const values = templateValues(template ?? {}, source);
	const apply = (definition: TemplateDefinition) => {
		const next = structuredClone(definition);
		setDraft(JSON.stringify(next, null, 2));
		setError("");
		onChange({ ...template, definition: next, values: {} });
	};
	return <div className="gx-sl-conditional-editor">
		{template?.definition && <>
			<p>{template.definition.name}</p>
			{templateSections(template, source).map((section) => <fieldset key={section.id}><legend>{section.label}</legend>{section.fields.map((field) => {
				const inputId = `${id}-${field.id}`;
				const update = (value: string | boolean) => onChange({ ...template, values: { ...template.values, [field.id]: value } });
				return <FormGroup key={field.id} label={field.label} labelInfo={field.required ? "(required)" : undefined} labelFor={inputId}>
					{field.kind === "boolean" ? <input id={inputId} type="checkbox" checked={values[field.id] === true} onChange={(event) => update(event.currentTarget.checked)} /> : field.kind === "choice" ? <HTMLSelect id={inputId} value={String(values[field.id])} onChange={(event) => update(event.currentTarget.value)}><option value="">Choose…</option>{field.options?.map((option) => <option key={option}>{option}</option>)}</HTMLSelect> : field.kind === "multiline" ? <TextArea id={inputId} fill value={String(values[field.id])} onChange={(event) => update(event.currentTarget.value)} /> : <InputGroup id={inputId} value={String(values[field.id])} onValueChange={update} />}
				</FormGroup>;
			})}</fieldset>)}
		</>}
		<details>
			<summary ref={summaryRef}>{template?.definition ? "Template definition" : "Use a template"}</summary>
			<Button {...templateKeys} text="Use community briefing" onClick={() => apply(civilianTemplate())} />
			{definitions.length > 0 && <FormGroup label="Reuse saved template" labelFor={`${id}-reuse`}><HTMLSelect id={`${id}-reuse`} value="" onChange={(event) => { if (!event.currentTarget.value) return; const definition = definitions[Number(event.currentTarget.value)]; if (definition) apply(definition); }}><option value="">Choose…</option>{definitions.map((definition, index) => <option key={`${definition.id}-${index}`} value={index}>{definition.name}</option>)}</HTMLSelect></FormGroup>}
			<FormGroup label="Template JSON" labelFor={`${id}-definition`}><TextArea id={`${id}-definition`} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : undefined} fill rows={12} value={draft} onChange={(event) => setDraft(event.currentTarget.value)} /></FormGroup>
			{error && <p id={`${id}-error`} role="alert">{error}</p>}
			<Button {...templateKeys} text="Apply template definition" onClick={() => { try { const definition = parseTemplateDefinition(draft); setDraft(JSON.stringify(definition, null, 2)); onChange({ ...template, definition }); setError(""); } catch (failure) { setError((failure as Error).message); } }} />
			{template?.definition && <Button text="Remove template" onKeyDownCapture={(event) => {
				if (event.key !== "Enter" && event.key !== " ") return;
				event.preventDefault();
				event.stopPropagation();
				if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) removeKey.current = undefined;
				else if (!event.repeat) removeKey.current = event.key;
			}} onKeyUpCapture={(event) => {
				if (event.key !== "Enter" && event.key !== " ") return;
				event.preventDefault();
				event.stopPropagation();
				const armed = removeKey.current === event.key;
				removeKey.current = undefined;
				if (armed && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) event.currentTarget.click();
			}} onBlur={() => { removeKey.current = undefined; }} onClick={(event) => {
				if (document.activeElement === event.currentTarget) summaryRef.current?.focus();
				const { definition: _definition, values: _values, ...rest } = template;
				setDraft(JSON.stringify(civilianTemplate(), null, 2));
				setError("");
				onChange(rest);
			}} />}
		</details>
	</div>;
};

export const SlideTemplatePreview = ({ template, source }: { template: SlideTemplate; source?: [string, string][] }) => {
	const values = templateValues(template, source);
	return <div className={`gx-sl-conditional-preview gx-sl-template-${template.definition?.style}`}>
		{templateSections(template, source).map((section) => <section key={section.id}><h3>{section.label}</h3><dl>{section.fields.map((field) => <div key={field.id}><dt>{field.label}</dt><dd>{typeof values[field.id] === "boolean" ? values[field.id] ? "Yes" : "No" : String(values[field.id]) || "—"}</dd></div>)}</dl></section>)}
	</div>;
};

export const SlideTemplateOutline = ({ template, source }: { template?: SlideTemplate; source?: [string, string][] }) => template?.definition ? <span className="gx-sl-conditional-outline">{templateSections(template, source).map((section) => <span key={section.id}>{section.label}</span>)}</span> : null;
