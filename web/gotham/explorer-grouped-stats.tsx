import { Button, Checkbox, HTMLTable } from "@blueprintjs/core";
import { useMemo, useState } from "react";
import type { Obj } from "./api";
import { cellText } from "./explorer-path";
import { chartStatistic } from "./explorer-statistic";

const metrics = ["Sum", "Min", "Max", "Average", "Count"] as const;
type Metric = (typeof metrics)[number];

export const GroupedStats = ({ objects, property, group, label, filter }: { objects: Obj[]; property: string; group: string; label: string; filter: (value: string) => void }) => {
	const [visible, setVisible] = useState<Metric[]>([...metrics]);
	const [summary, setSummary] = useState(false);
	const [sort, setSort] = useState<{ key: Metric | "group"; desc: boolean }>({ key: "group", desc: false });
	const rows = useMemo(() => {
		const groups = new Map<string, Obj[]>();
		for (const object of objects) {
			const value = cellText(object[group]);
			const members = groups.get(value);
			if (members) members.push(object);
			else groups.set(value, [object]);
		}
		return [...groups].map(([value, members]) => ({ value, stats: Object.fromEntries(metrics.map((metric) => [metric, chartStatistic(members, property, metric)])) }));
	}, [objects, property, group]);
	const ordered = [...rows].sort((a, b) => {
		if (sort.key === "group") return (sort.desc ? -1 : 1) * a.value.localeCompare(b.value);
		const x = a.stats[sort.key];
		const y = b.stats[sort.key];
		if (x === y) return a.value.localeCompare(b.value);
		if (x === undefined) return 1;
		if (y === undefined) return -1;
		return sort.desc ? y - x : x - y;
	});
	const heading = (key: Metric | "group", name: string) => <th key={key} scope="col" aria-sort={sort.key !== key ? "none" : sort.desc ? "descending" : "ascending"}><Button variant="minimal" size="small" text={name} onClick={() => setSort({ key, desc: sort.key === key && !sort.desc })} /></th>;
	return <>
		<details><summary>Table options</summary>{metrics.map((metric) => <Checkbox key={metric} label={metric} checked={visible.includes(metric)} disabled={visible.length === 1 && visible[0] === metric} onChange={() => {
			if (visible.includes(metric) && sort.key === metric) setSort({ key: "group", desc: false });
			setVisible(visible.includes(metric) ? visible.filter((m) => m !== metric) : metrics.filter((m) => m === metric || visible.includes(m)));
		}} />)}<Checkbox label="Show summary row" checked={summary} onChange={() => setSummary(!summary)} /></details>
		<div style={{ overflowX: "auto" }}><HTMLTable compact aria-label={`Statistics by ${label}`}><thead><tr>{heading("group", label)}{visible.map((metric) => heading(metric, metric))}</tr></thead>
		<tbody>{ordered.map(({ value, stats }) => <tr key={value} onClick={() => filter(value)}><th scope="row"><Button size="small" variant="minimal" text={value} /></th>{visible.map((metric) => <td key={metric}>{stats[metric] ?? "No values"}</td>)}</tr>)}</tbody>
		{summary && <tfoot><tr><th scope="row">Summary</th>{visible.map((metric) => <td key={metric}>{chartStatistic(objects, property, metric) ?? "No values"}</td>)}</tr></tfoot>}</HTMLTable></div>
	</>;
};
