import { readabilityFor } from "../lib/access";
import { configs, ObjectiveError, type Submission } from "../lib/objectives";
import { readObjectiveDetails } from "./foundryml-objective-details";
import { submissionMetricSets } from "./model-metrics";

type Filter = { type?: string; [variant: string]: any };
type Matcher = (submission: Submission) => boolean;

const invalid = () => new ObjectiveError("InvalidFilter", "unknown submission filter");
const plain = (value: any) => (value && typeof value === "object" && "type" in value ? value[value.type] : value);

export const submissionFilter = async (
	objectiveRid: string,
	filter: Filter,
	evaluationDataset?: Filter,
) => {
	const state = await readObjectiveDetails(objectiveRid);
	const readable = await readabilityFor();
	const wanted = plain(evaluationDataset);
	const sets = (await submissionMetricSets(objectiveRid)).filter(
		(set) =>
			readable(set.inputDatasetRid) &&
			(!wanted?.datasetRid || set.inputDatasetRid === wanted.datasetRid) &&
			(!wanted?.branchName || !set.inputDatasetBranch || set.inputDatasetBranch === wanted.branchName) &&
			(!wanted?.transactionRid || set.inputDatasetTransactionRid === wanted.transactionRid),
	);
	const evaluatedOn = configs.get(objectiveRid)?.evaluationDatasetRid;
	const usesEngine = !wanted?.datasetRid || wanted.datasetRid === evaluatedOn;
	const detailsOf = (submission: Submission) => state.submissions?.[submission.rid] ?? {};

	const metricMatcher = (input: any): Matcher => {
		const condition = input?.metricValueFilter?.numericalFilter?.numericalCondition;
		if (typeof input?.metricName !== "string" || !condition) throw invalid();
		const { minInclusive, maxInclusive } = condition;
		const overall = !Object.keys(input.subsetName?.propertyFiltersV1 ?? {}).length;
		return (submission) => {
			const recorded = sets
				.filter((set) => (plain(set.model) as { submissionRid?: string })?.submissionRid === submission.rid)
				.flatMap((set) => set.values)
				.filter(
					(value) =>
						value.metric === input.metricName &&
						(!input.subsetName || Bun.deepEquals(value.subset.structuredName.propertyFiltersV1, input.subsetName.propertyFiltersV1)),
				)
				.map((value) => plain(value.value));
			const computed = usesEngine && overall ? submission.metrics[input.metricName] : undefined;
			return [...recorded, computed].some(
				(value) =>
					typeof value === "number" &&
					(minInclusive == null || value >= minInclusive) &&
					(maxInclusive == null || value <= maxInclusive),
			);
		};
	};

	const metadataMatcher = (input: any): Matcher => {
		const name = input?.metadata?.name;
		if (typeof name !== "string") throw invalid();
		const expected = [plain(input.metadata.value)].flat();
		return (submission) =>
			(detailsOf(submission).metadata?.fields ?? []).some(
				(field: any) =>
					field.name === name &&
					expected.every((value) => [plain(field.value)].flat().includes(value)),
			);
	};

	const compile = (node: Filter): Matcher => {
		const input = node?.type ? node[node.type] : undefined;
		if (!input) throw invalid();
		if (node.type === "andFilter" || node.type === "orFilter") {
			if (!Array.isArray(input.filters)) throw invalid();
			const matchers: Matcher[] = input.filters.map(compile);
			return node.type === "andFilter"
				? (submission) => matchers.every((matches) => matches(submission))
				: (submission) => matchers.some((matches) => matches(submission));
		}
		if (node.type === "archivedFilter") return (submission) => input.includeArchived === true || !submission.archived;
		if (node.type === "creatorFilter") return (submission) => submission.createdBy === input.userId;
		if (node.type === "ownerFilter") return (submission) => (detailsOf(submission).owners ?? []).includes(input.userId);
		if (node.type === "reviewFilter")
			return (submission) => (detailsOf(submission).reviews ?? []).some((review: any) => review.status === input.reviewStatus);
		if (node.type === "metricFilter") return metricMatcher(input);
		if (node.type === "metadataFilter") return metadataMatcher(input);
		throw invalid();
	};

	const wantsArchived = (node: Filter): boolean =>
		node.type === "archivedFilter"
			? node.archivedFilter.includeArchived === true
			: ["andFilter", "orFilter"].includes(node.type ?? "") && node[node.type as string].filters.some(wantsArchived);

	return { matches: compile(filter), includeArchived: wantsArchived(filter) };
};
