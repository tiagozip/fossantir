import { NumericInput } from "@blueprintjs/core";
import { useEffect, useState } from "react";

export const BoundedInput = ({ label, value, min, max, fallback, disabled, onChange }: { label: string; disabled?: boolean; value: number; min: number; max: number; fallback: number; onChange: (n: number) => void }) => {
	const [text, setText] = useState(String(value));
	const [editing, setEditing] = useState(false);
	useEffect(() => {
		if (!editing) setText(String(value));
	}, [value, editing]);
	return (
		<NumericInput
			aria-label={label}
			fill
			disabled={disabled}
			min={min}
			max={max}
			value={text}
			onFocus={() => setEditing(true)}
			onBlur={() => {
				setEditing(false);
				const next = Number(text);
				const n = text.trim() && Number.isFinite(next) ? Math.max(min, Math.min(max, next)) : fallback;
				setText(String(n));
				if (n !== value) onChange(n);
			}}
			onValueChange={(_, raw) => {
				const next = Number(raw);
				if (!raw.trim() || !Number.isFinite(next)) {
					setText(raw);
					return;
				}
				if (next > max) {
					setText(String(max));
					onChange(max);
					return;
				}
				setText(raw);
				if (next >= min) onChange(next);
			}}
		/>
	);
};
