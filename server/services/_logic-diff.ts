import { isDeepStrictEqual } from "node:util";

const record = (value: unknown): Record<string, unknown> =>
	value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const indexBy = (values: unknown, idOf: (value: unknown) => unknown) =>
	Object.fromEntries((Array.isArray(values) ? values : []).flatMap((value) => {
		const id = idOf(value);
		return typeof id === "string" ? [[id, value]] : [];
	}));

const changes = (prefix: string, idField: string, left: unknown, right: unknown, detail?: (a: unknown, b: unknown) => object) => {
	const before = record(left);
	const after = record(right);
	return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap((id) => {
		const a = Object.hasOwn(before, id) ? before[id] : undefined;
		const b = Object.hasOwn(after, id) ? after[id] : undefined;
		if (isDeepStrictEqual(a, b)) return [];
		const type = `${prefix}${a === undefined ? "Added" : b === undefined ? "Deleted" : "Modified"}`;
		return [{type, [type]: {[idField]: id, before: a, after: b, ...(a !== undefined && b !== undefined ? detail?.(a, b) : {})}}];
	});
};

const implementation = (value: unknown) => record(record(value).implementation);
const transforms = (value: unknown) => indexBy(implementation(value).transforms, (item) => record(item).id);
const functionDetails = (a: unknown, b: unknown) => ({
	topLevelTransforms: changes("transform", "instantiatedTransformId", transforms(a), transforms(b), () => ({modifications: []})),
	groups: [],
	outputChanges: changes("output", "outputParameterId", implementation(a).outputs, implementation(b).outputs),
});

export const computeLogicDiff = (left: unknown, right: unknown) => {
	const a = record(left);
	const b = record(right);
	const functions = (side: typeof a) => indexBy(record(side.logic ?? side).functions, (item) => record(record(item).definition).id);
	return {
		functionChanges: changes("function", "logicFunctionId", functions(a), functions(b), functionDetails),
		testChanges: changes("test", "logicFunctionId", record(a.tests).testsPerFunction, record(b.tests).testsPerFunction),
		displayChanges: changes("functionDisplay", "logicFunctionId", record(a.display).displayPerFunction, record(b.display).displayPerFunction,
			(before, after) => ({transforms: changes("transformDisplay", "instantiatedTransformId", record(before).transforms, record(after).transforms)})),
		configurationChanges: changes("configuration", "key", a.config ?? a.configuration, b.config ?? b.configuration),
		resourceChanges: changes("resource", "logicFunctionId", a.resourcesByFunction, b.resourcesByFunction),
	};
};
