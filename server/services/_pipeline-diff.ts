import { isDeepStrictEqual } from "node:util";

type Json = Record<string, unknown>;

export type DiffSide = {
	snapshot?: Json;
	display?: Json;
	packaging?: Json;
	unitTests?: unknown;
};

const list = (value: unknown): Json[] =>
	Array.isArray(value)
		? value.filter((item): item is Json => !!item && typeof item === "object")
		: [];

const record = (value: unknown): Json =>
	value && typeof value === "object" && !Array.isArray(value)
		? (value as Json)
		: {};

const keyed = (items: Json[], key: (item: Json) => unknown) => {
	const out = new Map<string, Json>();
	for (const item of items) {
		const id = key(item);
		if (typeof id === "string") out.set(id, item);
	}
	return out;
};

const compare = <T>(
	left: Map<string, Json>,
	right: Map<string, Json>,
	handlers: {
		added: (id: string, item: Json) => T;
		deleted: (id: string, item: Json) => T;
		modified: (id: string, from: Json, to: Json) => T;
	},
) => {
	const changes: T[] = [];
	for (const [id, item] of right)
		if (!left.has(id)) changes.push(handlers.added(id, item));
	for (const [id, item] of left)
		if (!right.has(id)) changes.push(handlers.deleted(id, item));
	for (const [id, to] of right) {
		const from = left.get(id);
		if (from && !isDeepStrictEqual(from, to))
			changes.push(handlers.modified(id, from, to));
	}
	return changes;
};

export const parameterChanges = (from: Json, to: Json) => {
	const before = record(from.arguments);
	const after = record(to.arguments);
	const changes: Json[] = [];
	for (const parameterId of new Set([
		...Object.keys(before),
		...Object.keys(after),
	])) {
		if (!(parameterId in before))
			changes.push({ type: "parameterAdded", parameterAdded: { parameterId } });
		else if (!(parameterId in after))
			changes.push({
				type: "parameterDeleted",
				parameterDeleted: { parameterId },
			});
		else if (!isDeepStrictEqual(before[parameterId], after[parameterId]))
			changes.push({
				type: "parameterModified",
				parameterModified: {
					parameterId,
					modification: { type: "unspecified", unspecified: {} },
				},
			});
	}
	if (from.transformId !== to.transformId)
		changes.push({
			type: "parameterModified",
			parameterModified: {
				parameterId: "transformId",
				modification: { type: "unspecified", unspecified: {} },
			},
		});
	return changes;
};

const transformId = (item: Json) => item.id;
const groupId = (item: Json) =>
	item.transformId ?? record(item.definition).id ?? item.id;
const expressionId = (item: Json) => record(item.definition).id ?? item.id;
const targetId = (item: Json) => item.id ?? record(item.target).id;
const textNodeId = (item: Json) => item.id;
const testId = (item: Json) => item.id;
const dataId = (item: Json) => item.dataId ?? item.id;

const diffTransforms = (from: Json, to: Json) =>
	compare(
		keyed(list(from.transforms), transformId),
		keyed(list(to.transforms), transformId),
		{
			added: (id) => ({
				type: "transformAdded",
				transformAdded: { instantiatedTransformId: id },
			}),
			deleted: (id) => ({
				type: "transformDeleted",
				transformDeleted: { instantiatedTransformId: id },
			}),
			modified: (id, a, b) => ({
				type: "transformModified",
				transformModified: {
					instantiatedTransformId: id,
					modifications: parameterChanges(a, b),
				},
			}),
		},
	);

const diffGroups = (from: Json, to: Json) =>
	compare(
		keyed(list(from.groups), groupId),
		keyed(list(to.groups), groupId),
		{
			added: (id) => ({ type: "groupAdded", groupAdded: { transformId: id } }),
			deleted: (id) => ({
				type: "groupDeleted",
				groupDeleted: { transformId: id },
			}),
			modified: (id) => ({
				type: "groupModified",
				groupModified: { transformId: id, modifications: [] },
			}),
		},
	);

const diffExpressions = (from: Json, to: Json) =>
	compare(
		keyed(list(from.groupedExpressions), expressionId),
		keyed(list(to.groupedExpressions), expressionId),
		{
			added: (id) => ({
				type: "groupedExpressionAdded",
				groupedExpressionAdded: { definitionId: id },
			}),
			deleted: (id) => ({
				type: "groupedExpressionDeleted",
				groupedExpressionDeleted: { definitionId: id },
			}),
			modified: (id) => ({
				type: "groupedExpressionModified",
				groupedExpressionModified: {
					definitionId: id,
					definitionModified: [],
					implementationModified: { modifications: [] },
				},
			}),
		},
	);

const diffTargets = (from: Json, to: Json) =>
	compare(
		keyed(list(from.targets), targetId),
		keyed(list(to.targets), targetId),
		{
			added: (id) => ({ type: "targetAdded", targetAdded: { targetId: id } }),
			deleted: (id) => ({
				type: "targetDeleted",
				targetDeleted: { targetId: id },
			}),
			modified: (id) => ({
				type: "targetModified",
				targetModified: {
					type: "dataset",
					dataset: { targetId: id, markingsModifications: [] },
				},
			}),
		},
	);

const diffArguments = (from: Json, to: Json) => {
	const before = record(from.arguments);
	const after = record(to.arguments);
	const changes: Json[] = [];
	for (const argumentId of new Set([
		...Object.keys(before),
		...Object.keys(after),
	])) {
		if (!(argumentId in before))
			changes.push({ type: "argumentAdded", argumentAdded: { argumentId } });
		else if (!(argumentId in after))
			changes.push({
				type: "argumentDeleted",
				argumentDeleted: { argumentId },
			});
		else if (!isDeepStrictEqual(before[argumentId], after[argumentId]))
			changes.push({
				type: "argumentModified",
				argumentModified: { argumentId },
			});
	}
	return changes;
};

const emptyDiff = { type: "none", none: {} };

const textNodeChanges = (from: Json, to: Json) =>
	compare(
		keyed(list(from.textNodes), textNodeId),
		keyed(list(to.textNodes), textNodeId),
		{
			added: (id) => ({
				type: "textNodeAdded",
				textNodeAdded: { textNodeId: id },
			}),
			deleted: (id) => ({
				type: "textNodeDeleted",
				textNodeDeleted: { textNodeId: id },
			}),
			modified: (id) => ({
				type: "textNodeModified",
				textNodeModified: { textNodeId: id },
			}),
		},
	);

const inputChanges = (from: Json, to: Json, key: string) =>
	compare(
		keyed(list(from[key]), (item) => item.rid),
		keyed(list(to[key]), (item) => item.rid),
		{
			added: (id) => id,
			deleted: (id) => id,
			modified: (id) => id,
		},
	);

const diffDisplay = (from: Json, to: Json) => {
	const textNodes = textNodeChanges(from, to);
	const datasets = inputChanges(from, to, "datasets");
	const mediaSets = inputChanges(from, to, "mediaSets");
	if (textNodes.length + datasets.length + mediaSets.length === 0)
		return emptyDiff;
	return {
		type: "modified",
		modified: {
			clusterChanges: [],
			chartChanges: [],
			textNodeChanges: textNodes,
			datasetInputChanges: datasets,
			mediaSetInputChanges: mediaSets,
		},
	};
};

const unitTestParts = (value: unknown) => {
	const source = record(value);
	return {
		tests: list(Array.isArray(value) ? value : source.tests),
		data: list(source.data),
	};
};

const diffUnitTests = (from: unknown, to: unknown) => {
	const before = unitTestParts(from);
	const after = unitTestParts(to);
	const unitTestChanged = compare(
		keyed(before.tests, testId),
		keyed(after.tests, testId),
		{
			added: (id) => ({
				type: "unitTestAdded",
				unitTestAdded: { unitTestId: id },
			}),
			deleted: (id) => ({
				type: "unitTestDeleted",
				unitTestDeleted: { unitTestId: id },
			}),
			modified: (id) => ({
				type: "unitTestModified",
				unitTestModified: {
					unitTestId: id,
					parameterModifications: [],
					testInputModified: [],
					testOutputModified: [],
				},
			}),
		},
	);
	const testDataChanged = compare(
		keyed(before.data, dataId),
		keyed(after.data, dataId),
		{
			added: (id) => ({
				type: "testDataAdded",
				testDataAdded: { testDataId: id },
			}),
			deleted: (id) => ({
				type: "testDataDeleted",
				testDataDeleted: { testDataId: id },
			}),
			modified: (id) => ({
				type: "testDataModified",
				testDataModified: { testDataId: id },
			}),
		},
	);
	if (unitTestChanged.length + testDataChanged.length === 0) return emptyDiff;
	return { type: "modified", modified: { unitTestChanged, testDataChanged } };
};

const diffPackaging = (from: Json, to: Json) => {
	const changes = compare(
		keyed(list(from.inputDatasets), (item) => item.dataset),
		keyed(list(to.inputDatasets), (item) => item.dataset),
		{
			added: (id) => ({ type: "added", added: { datasetRid: id } }),
			deleted: (id) => ({ type: "deleted", deleted: { datasetRid: id } }),
			modified: (id) => ({ type: "modified", modified: { datasetRid: id } }),
		},
	);
	if (changes.length === 0) return emptyDiff;
	return { type: "modified", modified: { inputDatasetChanges: changes } };
};

export const computePipelineDiff = (from: DiffSide, to: DiffSide) => {
	const before = record(from.snapshot);
	const after = record(to.snapshot);
	return {
		diff: {
			instantiatedTransformChanges: diffTransforms(before, after),
			groupedTransformChanges: diffGroups(before, after),
			groupedExpressionChanges: diffExpressions(before, after),
			targetChanges: diffTargets(before, after),
			pipelineArgumentChanges: diffArguments(before, after),
		},
		unitTestDiff: diffUnitTests(from.unitTests, to.unitTests),
		packagingDiff: diffPackaging(record(from.packaging), record(to.packaging)),
		displayDiff: diffDisplay(record(from.display), record(to.display)),
	};
};
