import { Button } from "@blueprintjs/core";
import { useEffect, useRef } from "react";
import type { MapAnnotation } from "./gaia-content";
import { type EditableGeometry, validateObjectGeometry } from "./gaia-object-geometry";

export const GaiaAnnotationEditor = ({ annotation, geometry, canPromote, focusOnMount, onCancel, onSave, onPromote }: {
	annotation: MapAnnotation;
	geometry: EditableGeometry;
	canPromote: boolean;
	focusOnMount?: boolean;
	onCancel: () => void;
	onSave: () => void;
	onPromote: () => void;
}) => {
	const back = useRef<HTMLButtonElement>(null);
	useEffect(() => { if (focusOnMount) back.current?.focus(); }, [focusOnMount]);
	const error = validateObjectGeometry(geometry);
	return <section className="gx-object-pane" aria-label="Edit annotation" onKeyDown={(event) => {
		if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
		event.preventDefault();
		event.stopPropagation();
		onCancel();
	}}>
		<div className="gx-object-head"><Button ref={back} variant="minimal" icon="arrow-left" aria-label="Cancel annotation editing" onClick={onCancel} /><strong>Edit {annotation.kind === "point" ? "point" : "shape"}</strong><Button variant="minimal" icon="cross" aria-label="Close annotation editor" onClick={onCancel} /></div>
		<div className="gx-object-fields"><strong>{annotation.label}</strong><p>Drag the shape or its vertices to edit.</p><dl><dt>Coordinate system</dt><dd>Decimal Degrees</dd></dl><section aria-label="Coordinates"><strong>Coordinates</strong><ol>{geometry.vertices.map(([lon, lat], index) => <li key={`${index}:${lon}:${lat}`} aria-label={`Vertex ${index + 1}: latitude ${lat}, longitude ${lon}`}>{lat.toFixed(6)}, {lon.toFixed(6)}</li>)}</ol></section>{error && <div role="alert">{error}</div>}</div>
		<div className="gx-object-actions"><Button text="Cancel" onClick={onCancel} />{canPromote && <Button text="Promote to object" disabled={!!error} onClick={onPromote} />}<Button intent="primary" text="Done" disabled={!!error} onClick={onSave} /></div>
	</section>;
};
