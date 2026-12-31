import { Button, HTMLSelect, InputGroup, Spinner } from "@blueprintjs/core";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Obj } from "./api";
import { applyGaiaObjectAction, GaiaActionValidationError, type GaiaObjectAction, type GaiaObjectActionValidation } from "./gaia-object-actions";
import { type EditableGeometry, validateObjectGeometry, validateObjectGeometryForCreate } from "./gaia-object-geometry";
import "./gaia-object.css";

type Props = { geometry: EditableGeometry; candidates: GaiaObjectAction[]; loading: boolean; error: string; initialType?: string; existing?: Obj; existingProperty?: string; onBusyChange?: (busy: boolean) => void; onRetry: () => void; onClose: () => void; onSaved: (object: Obj) => void; focusOnMount?: boolean; onDirtyChange?: (dirty: boolean) => void };

const validationMessage = (checked: GaiaObjectActionValidation) => {
	const criteria = checked.submissionCriteria.flatMap((item) => (item.result === "INVALID" && item.configuredFailureMessage ? [item.configuredFailureMessage] : []));
	const parameters = Object.entries(checked.parameters).flatMap(([id, item]) => (item.result === "INVALID" ? [`${id} is invalid or missing`] : []));
	return [...criteria, ...parameters].join("; ") || "The action was rejected. Check the form and your permissions.";
};

export const GaiaObjectPane = ({ geometry, candidates, loading, error, initialType, existing, existingProperty, onBusyChange, onRetry, onClose, onSaved, focusOnMount, onDirtyChange }: Props) => {
	const back = useRef<HTMLButtonElement>(null);
	const mounted = useRef(false);
	useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
	useEffect(() => { if (focusOnMount) back.current?.focus(); }, [focusOnMount]);
	const compatible = useMemo(() => candidates.filter(candidate => candidate.geometryType === (geometry.kind === "point" ? "geopoint" : "geoshape") && (!existing || candidate.objectType.apiName === existing.__apiName && (!existingProperty || candidate.geometryProperty === existingProperty) && !!candidate.modify)), [candidates, geometry.kind, existing, existingProperty]);
	const [index, setIndex] = useState(() => compatible.findIndex(item => item.objectType.apiName === (existing?.__apiName ?? initialType)));
	const selectedIndex = existing ? 0 : index;
	const action = compatible[selectedIndex];
	const definition = existing ? action?.modify : action?.create;
	const [values, setValues] = useState<Record<string, unknown>>({});
	const [message, setMessage] = useState("");
	const [busy, setBusy] = useState(false);
	const [committed, setCommitted] = useState(false);
	const [generatedKey] = useState(() => crypto.randomUUID());
	useEffect(() => {
		const initial: Record<string, unknown> = {};
		if (existing && definition) for (const [property, parameter] of Object.entries(definition.propertyParameters)) if (existing[property] !== undefined) initial[parameter] = existing[property];
		setValues(initial);
		setMessage("");
	}, [definition, existing]);
	const geometryError = existing ? validateObjectGeometry(geometry) : validateObjectGeometryForCreate(geometry);
	const keyParameter = !existing && definition ? definition.propertyParameters[action?.objectType.primaryKey ?? ""] : undefined;
	const fields = Object.entries(definition?.parameters ?? {}).filter(([id]) => id !== definition?.geometryParameter && id !== definition?.objectParameter && id !== keyParameter);
	const input = { geometry, parameters: keyParameter ? { ...values, [keyParameter]: generatedKey } : values, ...(existing ? { primaryKey: existing.__primaryKey } : {}) };
	const submit = async () => {
		if (!action || !definition || geometryError || busy || committed) return;
		setBusy(true);
		onBusyChange?.(true);
		setMessage("");
		try {
			const result = await applyGaiaObjectAction(action, input);
			if (mounted.current) onSaved(result.object);
		} catch (e) {
			if (!mounted.current) return;
			if (e instanceof GaiaActionValidationError) setMessage(validationMessage(e.validation));
			else if (typeof e === "object" && e !== null && "committed" in e && e.committed === true) {
				setCommitted(true);
				setMessage("The action was applied, but the updated object could not be loaded. Close this pane and refresh the map; do not submit again.");
			} else setMessage(e instanceof Error ? e.message : "The action could not be applied.");
		} finally { if (mounted.current) { setBusy(false); onBusyChange?.(false); } }
	};
	return <section className="gx-object-pane" aria-label={existing ? "Edit object" : "Create object"} onKeyDown={(event) => {
		if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
		event.preventDefault();
		event.stopPropagation();
		if (!busy) onClose();
	}}>
		<div className="gx-object-head"><Button ref={back} variant="minimal" icon="arrow-left" aria-label="Cancel object editing" disabled={busy} onClick={onClose} /><strong>{existing ? `Edit ${geometry.kind === "point" ? "symbol" : "shape"}` : `Create ${geometry.kind === "point" ? "symbol" : "shape"}`}</strong><Button variant="minimal" icon="cross" aria-label="Close object editor" disabled={busy} onClick={onClose} /></div>
		<div className="gx-object-fields">
			{loading && <output><Spinner size={18} /> Loading compatible object types…</output>}
			{error && <div role="alert">{error} <Button text="Retry" onClick={onRetry} /></div>}
			{!loading && !error && !compatible.length && <output>No compatible {existing ? "editable" : "creatable"} object types are configured for this geometry.</output>}
			{!!compatible.length && <><label htmlFor="gx-object-type">Object type *</label><HTMLSelect id="gx-object-type" fill value={String(selectedIndex)} disabled={busy || !!existing} onChange={e => { setIndex(Number(e.currentTarget.value)); onDirtyChange?.(true); }}><option value="-1" disabled>Select an object type</option>{compatible.map((item, i) => <option key={`${item.objectType.apiName}:${i}`} value={String(i)}>{item.objectType.displayName}{compatible.filter(other => other.objectType.apiName === item.objectType.apiName).length > 1 ? ` — ${item.create.displayName}` : ""}</option>)}</HTMLSelect>
			{definition && <><p className="gx-object-action-name">{definition.displayName}</p>{fields.map(([id, field]) => {
				const type = field.dataType.type.toLowerCase();
				const value = values[id];
				const set = (next: unknown) => { onDirtyChange?.(true); setValues(current => { const copy = { ...current }; if (next === undefined) delete copy[id]; else copy[id] = next; return copy; }); };
				const numeric = ["integer", "long", "short", "double", "float", "decimal"].includes(type);
				const scalar = ["string", "date", "timestamp", "boolean", "integer", "long", "short", "double", "float", "decimal"].includes(type);
				return <div className="gx-object-field" key={id}><label htmlFor={`gx-object-${id}`}>{field.displayName || id}{field.required ? " *" : ""}</label>{type === "boolean" ? <HTMLSelect id={`gx-object-${id}`} fill disabled={busy} value={value === undefined ? "" : String(value)} onChange={e => set(e.currentTarget.value === "" ? undefined : e.currentTarget.value === "true")}><option value="">Select…</option><option value="true">True</option><option value="false">False</option></HTMLSelect> : scalar ? <InputGroup id={`gx-object-${id}`} disabled={busy} type={numeric ? "number" : type === "date" ? "date" : "text"} value={value === undefined ? "" : String(value)} onValueChange={v => set(v === "" ? undefined : numeric ? Number(v) : v)} /> : <div role="alert">Unsupported parameter type: {field.dataType.type}</div>}</div>;
			})}</>}
			</>}
			{geometryError && <div role="alert">{geometryError}</div>}
			{message && <div role="alert">{message}</div>}
		</div>
		<div className="gx-object-actions"><Button text="Cancel" disabled={busy} onClick={onClose} /><Button text="Finish" intent="primary" loading={busy} disabled={!action || !definition || !!geometryError || !!error || loading || committed || fields.some(([, field]) => !["string", "date", "timestamp", "boolean", "integer", "long", "short", "double", "float", "decimal"].includes(field.dataType.type.toLowerCase()))} onClick={submit} /></div>
	</section>;
};
