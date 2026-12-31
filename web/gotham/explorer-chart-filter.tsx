import { Button, HTMLSelect } from "@blueprintjs/core";
import { type ReactNode, useState } from "react";

export const ChartValueFilter = ({ children, onApply }: { children: (selected: string[], toggle: (value: string) => void) => ReactNode; onApply: (values: string[], exclude: boolean) => void }) => {
	const [selected, setSelected] = useState<string[]>([]);
	const [exclude, setExclude] = useState(false);
	const toggle = (value: string) => setSelected((current) => current.includes(value) ? current.filter((v) => v !== value) : [...current, value]);
	return <>{children(selected, toggle)}{selected.length > 0 && <div className="gx-xp-actions">
		<HTMLSelect aria-label="Filter selected values" value={exclude ? "exclude" : "keep"} onChange={(event) => setExclude(event.currentTarget.value === "exclude")} options={[{ value: "keep", label: "Keep selected values" }, { value: "exclude", label: "Exclude selected values" }]} />
		<Button size="small" intent="primary" text="Apply filter" onClick={() => { onApply(selected, exclude); setSelected([]); }} />
	</div>}</>;
};
