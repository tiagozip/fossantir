import { col, type Plan, scan } from "../query/plan";
import { type ObjectTypeDef, objectTypeDefs } from "./store";

export const isMultiSource = (def: ObjectTypeDef | undefined) => (def?.datasources?.length ?? 0) > 1;

export const datasourcePlan = (id: string, primaryKey: string, branch?: string): Plan | undefined => {
	const def = objectTypeDefs.find((item) => item.id === id);
	const sources = def?.datasources;
	if (!sources || !isMultiSource(def)) return;
	const names = new Set<string>();
	let plan: Plan | undefined;
	for (const source of sources) {
		if (!source.propertyMapping[primaryKey]) throw new Error(`datasource ${source.rid} has no primary key mapping`);
		const columns = Object.entries(source.propertyMapping).filter(([name]) => name === primaryKey || !names.has(name));
		const right: Plan = { kind: "project", input: scan(source.datasetRid, undefined, branch ?? source.branchId), columns: columns.map(([name, column]) => ({ name, expr: col(column) })) };
		if (!plan) plan = right;
		else {
			const previous = [...names];
			const added = columns.map(([name]) => name).filter((name) => name !== primaryKey);
			const key = `__datasource_key_${names.size}`;
			plan = {
				kind: "project",
				input: {
					kind: "join", left: plan, right, type: "full", on: [[primaryKey, primaryKey]],
					selectColumns: [
						...previous.map((name) => ({ side: "left" as const, col: name, alias: name })),
						{ side: "right", col: primaryKey, alias: key },
						...added.map((name) => ({ side: "right" as const, col: name, alias: name })),
					],
				},
				columns: [...previous, ...added].map((name) => ({ name, expr: name === primaryKey ? { op: "when", cond: { op: "isNull", arg: col(primaryKey) }, yes: col(key), no: col(primaryKey) } : col(name) })),
			};
		}
		for (const [name] of columns) names.add(name);
	}
	return plan;
};
