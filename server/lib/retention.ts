import { kvGet, kvWriter } from "../db";
import {
	createTask,
	registerTaskHandler,
	type Task,
} from "../services/approvals";
import { recordAudit } from "./audit";
import { explicitNull } from "./gql-synth";
import {
	branches,
	files,
	me,
	resources,
	scheduleFlush,
	transactions,
	type Transaction,
} from "./store";

export const retentionNamespaceRid = "ri.compass.main.folder.home";
export const retentionTaskType = "foundry-retention:policy-v2-change-request";

type Json = Record<string, unknown>;

export type StoredPolicy = {
	id: string;
	name: string;
	description: string;
	state: "ACTIVE" | "INACTIVE";
	legacyPolicyMigratedFrom: {
		fileName: string;
		isGlobal: boolean;
		repositoryRid: string;
	} | null;
	datasetSelectors: Json[];
	transactionSelectors: Json[];
	specialBehaviors: Json[];
	createdAt: string;
	createdBy: string;
};

export type Change =
	| { type: "create"; policy: StoredPolicy }
	| { type: "update"; policy: StoredPolicy }
	| { type: "delete"; id: string };

const datasetSelectorTypes: Record<string, string> = {
	all: "RetentionDatasetSelector_All",
	inDatasets: "RetentionDatasetSelector_InDatasets",
	inResources: "RetentionDatasetSelector_InResources",
	isDerived: "RetentionDatasetSelector_IsDerived",
	latestTransactionOlderThan:
		"RetentionDatasetSelector_LatestTransactionIsOlderThan",
	inTrash: "RetentionDatasetSelector_InTrash",
	isTransforms: "RetentionDatasetSelector_IsTransformsDataset",
};

const transactionSelectorTypes: Record<string, string> = {
	isNotInBranch: "RetentionTransactionSelector_IsNotInBranch",
	isOnlyInBranches: "RetentionTransactionSelector_IsOnlyInBranches",
	isDerived: "RetentionTransactionSelector_IsDerived",
	isOlderThan: "RetentionTransactionSelector_IsOlderThan",
	isOnlyInViewsOlderThan: "RetentionTransactionSelector_IsOnlyInViewsOlderThan",
	noFilesInActiveView: "RetentionTransactionSelector_NoFilesInActiveView",
	transactionCount: "RetentionTransactionSelector_TransactionCount",
	viewCount: "RetentionTransactionSelector_ViewCount",
	hasBeenProjected: "RetentionTransactionSelector_HasBeenProjected",
};

const cid = (s: string) => Buffer.from(`fossantir:${s}`).toString("base64");

const isObject = (value: unknown): value is Json =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const clean = (value: unknown): Json => {
	if (!isObject(value)) return {};
	const { __typename, _id, ...rest } = value;
	return rest;
};

const selectorOf = (entry: unknown, types: Record<string, string>) => {
	if (!isObject(entry)) return undefined;
	const key = Object.keys(types).find((name) => name in entry);
	if (!key) return undefined;
	return { key, payload: clean(entry[key] === true ? {} : entry[key]) };
};

const normalizeSelectors = (
	entries: unknown,
	types: Record<string, string>,
): Json[] =>
	(Array.isArray(entries) ? entries : []).flatMap((entry) => {
		const selector = selectorOf(entry, types);
		return selector ? [{ [selector.key]: selector.payload }] : [];
	});

const normalizeBehaviors = (entries: unknown): Json[] =>
	(Array.isArray(entries) ? entries : []).flatMap((entry) => {
		if (!isObject(entry) || !isObject(entry.allowDeletingFromLatestView))
			return [];
		return [
			{
				allowDeletingFromLatestView: {
					abortOpenTransactions:
						entry.allowDeletingFromLatestView.abortOpenTransactions === true,
				},
			},
		];
	});

export const toPolicy = (
	input: unknown,
	id: string,
	previous?: StoredPolicy,
): StoredPolicy | undefined => {
	if (!isObject(input)) return undefined;
	const name = typeof input.name === "string" ? input.name.trim() : "";
	if (!name) return undefined;
	const dataset = isObject(input.policy?.dataset) ? input.policy.dataset : {};
	const origin = isObject(input.legacyPolicyMigratedFrom)
		? input.legacyPolicyMigratedFrom
		: undefined;
	return {
		id,
		name,
		description:
			typeof input.description === "string" ? input.description : "",
		state: input.state === "INACTIVE" ? "INACTIVE" : "ACTIVE",
		legacyPolicyMigratedFrom: origin
			? {
					fileName: String(origin.fileName ?? ""),
					isGlobal: origin.isGlobal === true,
					repositoryRid: String(origin.repositoryRid ?? ""),
				}
			: null,
		datasetSelectors: normalizeSelectors(
			dataset.datasetSelectors,
			datasetSelectorTypes,
		),
		transactionSelectors: normalizeSelectors(
			dataset.transactionSelectors,
			transactionSelectorTypes,
		),
		specialBehaviors: normalizeBehaviors(dataset.specialBehaviors),
		createdAt: previous?.createdAt ?? new Date().toISOString(),
		createdBy: previous?.createdBy ?? me.id,
	};
};

const stored = (await kvGet<StoredPolicy[]>("retention", "policies")) ?? [];
export const policies: StoredPolicy[] = stored;
const save = kvWriter("retention", "policies", () => policies);

export const applyChanges = (changes: Change[]) => {
	for (const change of changes) {
		if (change.type === "create") {
			policies.push(change.policy);
			continue;
		}
		const index = policies.findIndex(
			(entry) => entry.id === (change.type === "delete" ? change.id : change.policy.id),
		);
		if (index < 0) continue;
		if (change.type === "delete") policies.splice(index, 1);
		else policies[index] = change.policy;
	}
	save();
};

const legacyAll = {
	__typename: "LegacyRetentionDatasetSelector_All",
	filterType: "SELECT",
};

const systemPolicies = [
	{
		id: "ri.retention.main.policy.system-aborted-transactions",
		name: "Delete aborted transactions",
		transactionSelectors: [
			{ __typename: "LegacyRetentionTransactionSelector_IsAborted" },
		],
	},
	{
		id: "ri.retention.main.policy.system-orphaned-transactions",
		name: "Delete transactions not reachable from any branch",
		transactionSelectors: [
			{ __typename: "LegacyRetentionTransactionSelector_IsOrphaned" },
		],
	},
].map((entry) => ({
	__typename: "RetentionPolicy_Legacy",
	_id: cid(`RetentionPolicy:${entry.id}`),
	...entry,
	flags: [],
	policyOrigin: { __typename: "LegacyRetentionPolicyOrigin_Default" },
	datasetSelectors: [legacyAll],
}));

const selectorView = (entry: Json, types: Record<string, string>) => {
	const selector = selectorOf(entry, types);
	if (!selector) return undefined;
	return {
		__typename: types[selector.key],
		...(types === datasetSelectorTypes && selector.key !== "all"
			? { filterType: "SELECT" }
			: {}),
		...selector.payload,
	};
};

export const policyView = (policy: StoredPolicy) => ({
	__typename: "RetentionPolicy_Namespace",
	_id: cid(`RetentionPolicy:${policy.id}`),
	id: policy.id,
	name: policy.name,
	description: policy.description,
	state: policy.state,
	legacyPolicyMigratedFrom: policy.legacyPolicyMigratedFrom
		? {
				__typename: "LegacyPolicyMigratedFrom",
				fileName: policy.legacyPolicyMigratedFrom.fileName,
				origin: {
					__typename: policy.legacyPolicyMigratedFrom.isGlobal
						? "LegacyRetentionPolicyOrigin_Global"
						: "LegacyRetentionPolicyOrigin_Namespace",
					repositoryRid: policy.legacyPolicyMigratedFrom.repositoryRid,
				},
			}
		: explicitNull,
	policy: {
		__typename: "TypeSpecificRetentionPolicy_Dataset",
		datasetSelectors: policy.datasetSelectors.flatMap((entry) => {
			const view = selectorView(entry, datasetSelectorTypes);
			return view ? [view] : [];
		}),
		transactionSelectors: policy.transactionSelectors.flatMap((entry) => {
			const view = selectorView(entry, transactionSelectorTypes);
			return view ? [view] : [];
		}),
		specialBehaviors: policy.specialBehaviors.map((entry) => ({
			__typename: "RetentionSpecialDatasetDataPolicyBehavior_AllowDeletingFromLatestView",
			abortOpenTransactions:
				entry.allowDeletingFromLatestView.abortOpenTransactions === true,
		})),
	},
});

export const retentionPoliciesView = () => ({
	__typename: "RetentionPolicies",
	policies: [...systemPolicies, ...policies.map(policyView)],
	canEditRetentionPolicies: true,
});

export const dataLifetimeRetentionPoliciesView = () => ({
	__typename: "DataLifetimeRetentionPolicy",
	_id: cid("DataLifetimeRetentionPolicy:default"),
	rid: "ri.retention.main.data-lifetime-policy.default",
	name: "Default dataset lifetime",
	description: "Retains active datasets unless a namespace retention policy removes old transactions.",
	appliedDatasets: {
		__typename: "AppliedDatasetsPage",
		datasetRids: resources
			.filter((resource) => resource.type === "dataset")
			.slice(0, 100)
			.map((resource) => resource.rid),
	},
	lineageAwareRetentionPolicy: {
		__typename: "LineageAwareDataLifetimeRetentionPolicy_Inherited",
	},
});

const activePolicyMatchesDataset = (policy: StoredPolicy, datasetRid: string) => {
	if (policy.state !== "ACTIVE") return false;
	if (policy.datasetSelectors.length === 0) return true;
	const dataset = resources.find((resource) => resource.rid === datasetRid);
	return policy.datasetSelectors.some((entry) => {
		if ("all" in entry) return true;
		if (isObject(entry.inDatasets)) {
			const rids = entry.inDatasets.rids;
			return Array.isArray(rids) && rids.includes(datasetRid);
		}
		if (isObject(entry.inResources)) {
			const rids = entry.inResources.rids;
			return (
				Array.isArray(rids) &&
				dataset !== undefined &&
				(rids.includes(dataset.rid) || rids.includes(dataset.parent))
			);
		}
		if ("inTrash" in entry) return dataset?.trashedStatus === "DIRECTLY_TRASHED";
		return false;
	});
};

const selectorDuration = (selector: Json) => {
	if (!isObject(selector.isOlderThan)) return undefined;
	const hours = Number(selector.isOlderThan.durationInHours);
	return Number.isFinite(hours) && hours > 0 ? hours : undefined;
};

const transactionIsLatestCommitted = (transaction: Transaction) =>
	transactions
		.filter(
			(entry) =>
				entry.datasetRid === transaction.datasetRid &&
				entry.branchId === transaction.branchId &&
				entry.status === "COMMITTED",
		)
		.sort((a, b) => a.startedAt.localeCompare(b.startedAt))
		.at(-1)?.rid === transaction.rid;

const policyAllowsLatestDeletion = (policy: StoredPolicy) =>
	policy.specialBehaviors.some(
		(entry) =>
			isObject(entry.allowDeletingFromLatestView) &&
			entry.allowDeletingFromLatestView.abortOpenTransactions === true,
	);

const transactionMatches = (
	policy: StoredPolicy,
	transaction: Transaction,
	referenceTime: Date,
) => {
	if (policy.transactionSelectors.length === 0) return false;
	return policy.transactionSelectors.every((selector) => {
		const hours = selectorDuration(selector);
		if (hours !== undefined) {
			const timestamp = transaction.closedAt ?? transaction.startedAt;
			return referenceTime.getTime() - new Date(timestamp).getTime() >= hours * 60 * 60 * 1000;
		}
		if ("isNotInBranch" in selector)
			return !branches.some(
				(branch) =>
					branch.datasetRid === transaction.datasetRid &&
					branch.id === transaction.branchId,
			);
		if ("noFilesInActiveView" in selector)
			return !files.some((file) => file.transactionRid === transaction.rid);
		return false;
	});
};

export type SweepResult = {
	removedTransactions: string[];
	removedFiles: number;
	freedBytes: number;
};

export const sweepRetentionPolicies = (
	referenceTime = new Date(),
	options: { dryRun?: boolean } = {},
): SweepResult => {
	const removedTransactionRids = new Set<string>();
	for (const policy of policies) {
		for (const transaction of [...transactions]) {
			if (removedTransactionRids.has(transaction.rid)) continue;
			if (!activePolicyMatchesDataset(policy, transaction.datasetRid)) continue;
			if (!transactionMatches(policy, transaction, referenceTime)) continue;
			if (transactionIsLatestCommitted(transaction) && !policyAllowsLatestDeletion(policy))
				continue;
			if (!options.dryRun && transaction.status === "OPEN") {
				transaction.status = "ABORTED";
				transaction.closedAt = referenceTime.toISOString();
			}
			removedTransactionRids.add(transaction.rid);
		}
	}
	const doomedFiles = files.filter((file) => removedTransactionRids.has(file.transactionRid));
	const summary: SweepResult = {
		removedTransactions: [...removedTransactionRids],
		removedFiles: doomedFiles.length,
		freedBytes: doomedFiles.reduce((total, file) => total + file.sizeBytes, 0),
	};
	if (removedTransactionRids.size === 0 || options.dryRun) return summary;
	for (let index = files.length - 1; index >= 0; index--) {
		if (removedTransactionRids.has(files[index].transactionRid)) files.splice(index, 1);
	}
	for (let index = transactions.length - 1; index >= 0; index--) {
		if (removedTransactionRids.has(transactions[index].rid)) transactions.splice(index, 1);
	}
	scheduleFlush();
	return summary;
};

export const retentionSweepIntervalMinutes = (raw: string | undefined) => {
	if (raw === undefined) return 60;
	const minutes = Number(raw);
	return Number.isFinite(minutes) && minutes > 0 ? minutes : 0;
};

export const executeRetentionSweep = async (
	options: { dryRun?: boolean; referenceTime?: Date; trigger: string },
) => {
	const referenceTime = options.referenceTime ?? new Date();
	const dryRun = options.dryRun === true;
	const result = sweepRetentionPolicies(referenceTime, { dryRun });
	await recordAudit({
		action: "retention.sweep",
		outcome: "success",
		detail: {
			trigger: options.trigger,
			dryRun,
			referenceTime: referenceTime.toISOString(),
			transactions: result.removedTransactions.length,
			files: result.removedFiles,
			bytes: result.freedBytes,
			removedTransactions: result.removedTransactions,
		},
	});
	return result;
};

export const startRetentionSweeper = (
	options: { intervalMinutes?: number } = {},
) => {
	const minutes =
		options.intervalMinutes ??
		retentionSweepIntervalMinutes(process.env.FOSSANTIR_RETENTION_SWEEP_MINUTES);
	if (!(minutes > 0)) return undefined;
	const timer = setInterval(() => {
		executeRetentionSweep({ trigger: "timer" }).catch((error) =>
			console.error("[retention] scheduled sweep failed", error),
		);
	}, minutes * 60_000);
	timer.unref();
	return () => clearInterval(timer);
};

const changesOf = (task: Task): Change[] =>
	((task.request as Json | undefined)?.changes ?? []) as Change[];

const changeView = (change: Change) => {
	if (change.type === "delete") {
		const current = policies.find((entry) => entry.id === change.id);
		return {
			__typename: "RetentionPolicyChange_Delete",
			oldPolicyId: change.id,
			policy: current ? policyView(current) : explicitNull,
		};
	}
	const view = policyView(change.policy);
	if (change.type === "create")
		return {
			__typename: "RetentionPolicyChange_Create",
			name: view.name,
			description: view.description,
			policy: view.policy,
		};
	const current = policies.find((entry) => entry.id === change.policy.id);
	return {
		__typename: "RetentionPolicyChange_Update",
		name: view.name,
		description: view.description,
		state: view.state,
		policy: view.policy,
		currentPolicy: current ? policyView(current) : explicitNull,
	};
};

registerTaskHandler(retentionTaskType, {
	invoke: (task) => applyChanges(changesOf(task)),
	subRequest: (task, _subtask, lookup) => ({
		__typename: "RetentionPolicyChangeSubRequest",
		changes: changesOf(task).map(changeView),
		namespace: {
			__typename: "Namespace",
			rid: retentionNamespaceRid,
			metadata: lookup({ rid: retentionNamespaceRid }),
		},
	}),
});

const changeOf = (entry: unknown): Change | undefined => {
	if (!isObject(entry)) return undefined;
	if (typeof entry.deletePolicyId === "string") {
		const id = entry.deletePolicyId;
		return policies.some((policy) => policy.id === id)
			? { type: "delete", id }
			: undefined;
	}
	if (isObject(entry.create)) {
		const policy = toPolicy(entry.create, `ri.retention.main.policy.${crypto.randomUUID()}`);
		return policy ? { type: "create", policy } : undefined;
	}
	if (isObject(entry.update) && typeof entry.update.id === "string") {
		const id = entry.update.id;
		const previous = policies.find((policy) => policy.id === id);
		const policy = previous && toPolicy(entry.update, id, previous);
		return policy ? { type: "update", policy } : undefined;
	}
	return undefined;
};

export const retentionResolvers = {
	createNamespaceRetentionPoliciesChangeRequest: (
		args: Record<string, unknown>,
	) => {
		const entries = Array.isArray(args.policies) ? args.policies : [];
		const changes = entries.flatMap((entry) => {
			const change = changeOf(entry);
			return change ? [change] : [];
		});
		if (
			args.namespaceRid !== retentionNamespaceRid ||
			changes.length === 0 ||
			changes.length !== entries.length
		)
			return null;
		const task = createTask(
			{
				taskType: retentionTaskType,
				title: String(args.title ?? ""),
				description: typeof args.description === "string" ? args.description : "",
				invokeWhenReady: true,
				subtasks: [{ id: crypto.randomUUID(), version: "1" }],
				request: { namespaceRid: retentionNamespaceRid, changes },
			},
			me.id,
		);
		return {
			__typename: "RetentionPolicyChangeRequest",
			rid: task.taskRid,
			_id: `ApprovalRequest:${task.taskRid}`,
		};
	},
};
