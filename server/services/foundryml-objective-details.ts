import { kvGet, kvSet, pg, transaction } from "../db";
import {
	checksOf,
	configs,
	submissionByRid,
	submissions,
	removeSubmission,
	saveObjectiveEngine,
	type CheckComparator,
	type Objective,
	type ObjectiveCheck,
	type Submission,
} from "../lib/objectives";
import { getUser } from "../lib/accounts";
import { conjureErrorResponse, permissionDenied } from "../lib/conjure";
import { assertAccess, requireWrite } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { branchesOf, byRid, flush, isDataset, resources } from "../lib/store";
import { execute } from "../query/executor";
import { limit, scan } from "../query/plan";
import { type Ctx, json } from "../router";

type State = Record<string, any>;
const namespace = "foundryml-objective-details";
type CondaProfile = {
	condaDependencies?: unknown[];
	condaSolveStatus?: {
		type: string;
		success?: { packages?: { name: string; version: string }[] };
	};
};
const hasDatedPython = (config: State | undefined) => {
	const python = config?.environmentConfiguration?.python;
	const declared = asArray(python?.packageDependencies).filter(
		(item) => item.packageName === "python",
	);
	const profiles: Record<string, CondaProfile> = python?.condaProfiles ?? {};
	const solved = Object.values(profiles)
		.flatMap((profile) => profile?.condaSolveStatus?.success?.packages ?? [])
		.filter((item) => item.name === "python");
	return [...declared, ...solved].some((item) => {
		const version = String(item.version?.exact?.version ?? item.version);
		const match = version.match(/^(\d+)\.(\d+)/);
		return Boolean(
			match &&
				(Number(match[1]) < 3 ||
					(Number(match[1]) === 3 && Number(match[2]) < 10)),
		);
	});
};
const noContent = () => new Response(null, { status: 204 });
const missing = (name: string) =>
	json(
		{ errorCode: "NOT_FOUND", errorName: `ObjectiveService:${name}NotFound` },
		{ status: 404 },
	);
const invalid = (name: string) =>
	json(
		{ errorCode: "INVALID_ARGUMENT", errorName: `ObjectiveService:${name}` },
		{ status: 400 },
	);
const noSuchSubmission = () => conjureErrorResponse("NOT_FOUND", "FoundryMl:NoSuchSubmission");
const defaultMetadataPreferences = ["DATE_SUBMITTED", "SUBMITTER", "MODEL_OWNER", "FILE_SIZE", "STAGES"].map((defaultMetadataName) => ({
	defaultMetadataName,
	metadataPreference: { isEnabledForModelSummary: false, isEnabledForSubmissions: false },
}));
const read = async (rid: string) => (await kvGet<State>(namespace, rid)) ?? {};
const save = async (rid: string, state: State) => kvSet(namespace, rid, state);
const asArray = (value: unknown): any[] => (Array.isArray(value) ? value : []);
const submissionState = (state: State, rid: string): State =>
	state.submissions?.[rid] ?? {};
const setSubmission = async (
	rid: string,
	state: State,
	submissionRid: string,
	data: State,
) => {
	state.submissions = { ...state.submissions, [submissionRid]: data };
	await save(rid, state);
};
const update = async (
	rid: string,
	state: State,
	field: string,
	value: unknown,
) => {
	state[field] = value;
	await save(rid, state);
	return noContent();
};
export const submissionDetailView = (submission: Submission, state: State) => ({
	...submission,
	...submissionState(state, submission.rid),
});
export const readObjectiveDetails = read;
export const missesRequiredMetadata = (schema: State | undefined, metadata: State | undefined) => {
	const values = new Map(asArray(metadata?.fields).map(({ name, value }) => [name, value?.[value?.type]]));
	return asArray(schema?.fields).some((field) => field?.required === true && !values.get(field.name)?.length);
};
export const recordSubmissionDetails = async (
	submission: Submission,
	input: State,
) =>
	transaction(async () => {
		const rid = submission.objectiveRid;
		await lock(rid);
		const state = await read(rid);
		const {
			metadata,
			owners,
			submissionDependencyConfigurations,
			submissionRuntimeConfigurations,
		} = input;
		await setSubmission(rid, state, submission.rid, {
			metadata,
			owners,
			dependencyConfigurations: submissionDependencyConfigurations,
			runtimeConfiguration: submissionRuntimeConfigurations,
		});
		return state.exportDataset as { datasetRid: string } | undefined;
	});

export const recordObjectiveSettings = async (rid: string, settings: State) =>
	transaction(async () => {
		await lock(rid);
		const state = await read(rid);
		state.configuration = { ...state.configuration, ...settings };
		await save(rid, state);
	});

const comparators: Record<string, CheckComparator> = {
	EQUALS: "EQ",
	GREATER_THAN: "GT",
	GREATER_THAN_OR_EQUAL_TO: "GTE",
	LESS_THAN: "LT",
	LESS_THAN_OR_EQUAL_TO: "LTE",
};

export const checkFields = (request: State | null | undefined): State => {
	const input = request?.[request.type] ?? request ?? {};
	const requirement = input.metricRequirement;
	if (!requirement) return input;
	const value = requirement.metricValue;
	return {
		...input,
		metric: requirement.metricName,
		comparator: comparators[requirement.comparator] ?? requirement.comparator,
		threshold: Number(value?.[value?.type] ?? Number.NaN),
	};
};

const mergeCheckDetails = (state: State, checkRid: string, fields: State) => {
	const { rid, objectiveRid, ...changes } = fields;
	state.checkOverrides = {
		...state.checkOverrides,
		[checkRid]: { ...state.checkOverrides?.[checkRid], ...changes },
	};
};

export const recordCheckDetails = async (
	check: ObjectiveCheck,
	fields: State,
) =>
	transaction(async () => {
		await lock(check.objectiveRid);
		const state = await read(check.objectiveRid);
		mergeCheckDetails(state, check.rid, fields);
		await save(check.objectiveRid, state);
	});

const satisfies = (
	requirement: State | undefined,
	userId: string,
	groups: string[],
): boolean => {
	if (requirement?.type === "anyOf")
		return asArray(requirement.anyOf?.anyOf).some((item) =>
			satisfies(item, userId, groups),
		);
	if (requirement?.type === "anyOfUsers")
		return asArray(requirement.anyOfUsers?.userIds).includes(userId);
	if (requirement?.type === "anyOfGroups")
		return asArray(requirement.anyOfGroups?.groupIds).some((id) =>
			groups.includes(id),
		);
	return false;
};

const lock = (rid: string) =>
	pg`select pg_advisory_xact_lock(hashtext(${namespace}), hashtext(${rid}))`;
type CreateDataset = (
	name: string,
	parentRid: string,
	fileName: string,
	fileContent: string,
) => { datasetRid: string; transactionRid: string };

export const objectiveDetails = async (
	ctx: Ctx,
	objective: Objective,
	rest: string,
	createDataset: CreateDataset,
): Promise<Response | undefined> => {
	if (ctx.method === "GET")
		return handleDetails(ctx, objective, rest, createDataset);
	const response = await transaction(async () => {
		await lock(objective.rid);
		return handleDetails(ctx, objective, rest, createDataset);
	});
	if (
		rest === "submissionMetadataExportDataset" &&
		ctx.method === "POST" &&
		response?.ok
	)
		await flush();
	return response;
};

const handleDetails = async (
	ctx: Ctx,
	objective: Objective,
	rest: string,
	createDataset: CreateDataset,
): Promise<Response | undefined> => {
	const rid = objective.rid;
	const { method } = ctx;
	const state = await read(rid);
	const body = () => ctx.body();

	if (rest === "configuration" && method === "GET")
		return json({
			...configs.get(rid),
			...state.configuration,
			objectiveCheckRequirementsConfiguration: state.requirements ?? {
				stagingRequiresPassingChecks: false,
				productionRequiresPassingChecks: false,
			},
		});
	if (rest === "checks/requirements" && method === "POST") {
		const input = await body();
		if (
			typeof input?.stagingRequiresPassingChecks !== "boolean" ||
			typeof input?.productionRequiresPassingChecks !== "boolean"
		)
			return invalid("InvalidRequirements");
		return update(rid, state, "requirements", input);
	}
	const checkRoute = rest.match(/^checks\/([^/]+)(?:\/v2)?$/);
	if (checkRoute && method === "PUT") {
		const check = checksOf(rid).find(
			(item) => item.rid === decodeURIComponent(checkRoute[1]),
		);
		if (!check) return missing("Check");
		const input = checkFields(await body());
		if (
			input.threshold !== undefined &&
			(typeof input.threshold !== "number" || !Number.isFinite(input.threshold))
		)
			return invalid("InvalidCheck");
		if (
			input.comparator !== undefined &&
			!["GT", "GTE", "LT", "LTE", "EQ"].includes(input.comparator)
		)
			return invalid("InvalidCheck");
		if (
			input.metric !== undefined &&
			!["rmse", "r2", "accuracy", "f1", "auc"].includes(input.metric)
		)
			return invalid("InvalidCheck");
		if (typeof input.name === "string") check.name = input.name;
		if (input.metric !== undefined) check.metric = input.metric;
		if (input.comparator !== undefined) check.comparator = input.comparator;
		if (input.threshold !== undefined) check.threshold = input.threshold;
		if (typeof input.isDisabled === "boolean")
			check.isDisabled = input.isDisabled;
		await saveObjectiveEngine();
		mergeCheckDetails(state, check.rid, input);
		await save(rid, state);
		return noContent();
	}
	if ((rest === "checks" || rest === "checks/v2") && method === "GET") {
		return json(
			checksOf(rid).map((check) => ({
				...check,
				...state.checkOverrides?.[check.rid],
			})),
		);
	}

	const replaceable: Record<string, unknown> = {
		linkedDatasets: { categories: [] },
		linkedObjects: { categories: [] },
		experimentalDatasets: [],
		validationSets: [],
		submissionsMetadataSchema: { fields: [] },
	};
	if (rest === "metadataPreference") {
		const saved = state.metadataPreference;
		const preferences = {
			customMetadataPreferences: saved?.customMetadataPreferences ?? [],
			defaultMetadataPreferences: saved?.defaultMetadataPreferences?.length
				? saved.defaultMetadataPreferences
				: defaultMetadataPreferences,
		};
		if (method === "GET") return json(preferences);
		if (method === "POST") {
			const input = await body();
			if (!Array.isArray(input?.[input?.type]))
				return invalid("InvalidMetadataPreference");
			if (input?.type === "customMetadataPreference")
				preferences.customMetadataPreferences = input.customMetadataPreference;
			else if (input?.type === "defaultMetadataPreference")
				preferences.defaultMetadataPreferences =
					input.defaultMetadataPreference;
			else return invalid("InvalidMetadataPreference");
			return update(rid, state, "metadataPreference", preferences);
		}
	}
	if (Object.hasOwn(replaceable, rest)) {
		if (method === "GET") return json(state[rest] ?? replaceable[rest]);
		if (method === "POST") return update(rid, state, rest, await body());
	}
	if (rest === "inputDatasets") {
		if (method === "GET") return json(state.inputDatasets ?? []);
		if (method === "POST") {
			const input = (await body()) ?? {};
			const datasetRid = input.inputDataset?.datasetRid ?? input.datasetRid;
			if (!isDataset(datasetRid)) return missing("Dataset");
			await assertAccess(datasetRid);
			const branch = input.inputDataset?.branchName ?? "master";
			if (!branchesOf(datasetRid).some((item) => item.id === branch))
				return missing("Branch");
			const names = new Set(submissions.filter((item) => item.objectiveRid === rid && !item.archived).map((item) => item.name));
			if (input.inferenceFolder && resources.some((item) => item.parent === input.inferenceFolder && isDataset(item.rid) && names.has(item.name)))
				return conjureErrorResponse("CONFLICT", "FoundryMl:InferenceFolderAlreadyContainsDatasetsWithSubmissionNames");
			const entry = { ...input, uuid: crypto.randomUUID() };
			state.inputDatasets = [...asArray(state.inputDatasets), entry];
			await save(rid, state);
			return json(entry);
		}
	}
	const inputRoute = rest.match(/^inputDatasets\/([^/]+)(?:\/(rerun))?$/);
	if (inputRoute) {
		const entries = asArray(state.inputDatasets);
		const entry = entries.find(
			(item) => item.uuid === decodeURIComponent(inputRoute[1]),
		);
		if (!entry) return missing("InputDataset");
		if (method === "DELETE" && !inputRoute[2]) {
			state.inputDatasets = entries.filter((item) => item !== entry);
			await save(rid, state);
			return noContent();
		}
		if (method === "PUT" && inputRoute[2] === "rerun") {
			const result = await execute(
				limit(
					scan(
						entry.inputDataset?.datasetRid ?? entry.datasetRid,
						undefined,
						entry.inputDataset?.branchName,
					),
					100_000,
				),
			);
			entry.lastRerunAt = new Date().toISOString();
			entry.rowsValidated = result.rows.length;
			entry.columns = result.columns.map((column) => column.name);
			await save(rid, state);
			return json(entry);
		}
	}
	if (rest === "metricTabs") {
		const tabs = asArray(state.metricTabs);
		if (method === "GET") return json(tabs);
		if (method === "PUT") {
			const input = await body();
			if (
				!Array.isArray(input) ||
				input.some(
					(tab) =>
						typeof tab?.rid !== "string" || typeof tab?.name !== "string",
				) ||
				new Set(input.map((tab) => tab.rid)).size !== input.length
			)
				return invalid("InvalidMetricTabs");
			return update(rid, state, "metricTabs", input);
		}
		if (method === "POST") {
			const input = await body();
			const name = typeof input === "string" ? input : input?.name;
			if (typeof name !== "string" || !name.trim())
				return invalid("InvalidMetricTab");
			const tab = {
				name,
				rid: `ri.foundry-ml.main.metric-tab.${crypto.randomUUID()}`,
			};
			state.metricTabs = [...tabs, tab];
			await save(rid, state);
			return json(tab);
		}
	}
	const tabRoute = rest.match(/^metricTabs\/([^/]+)$/);
	if (tabRoute && (method === "PUT" || method === "DELETE")) {
		const tabs = asArray(state.metricTabs);
		const tab = tabs.find(
			(item) => item.rid === decodeURIComponent(tabRoute[1]),
		);
		if (!tab) return missing("MetricTab");
		if (method === "PUT") {
			const input = await body();
			const name = typeof input === "string" ? input : input?.name;
			if (typeof name !== "string" || !name.trim())
				return invalid("InvalidMetricTab");
			tab.name = name;
		}
		state.metricTabs =
			method === "DELETE" ? tabs.filter((item) => item !== tab) : tabs;
		await save(rid, state);
		return noContent();
	}
	if (rest === "typespec/v3" && method === "PUT") {
		const input = await body();
		if (!input || typeof input !== "object" || Array.isArray(input))
			return invalid("InvalidTypespec");
		const tag = input.tag ?? input.objectiveTypespecTag ?? crypto.randomUUID();
		if (typeof tag !== "string" || !tag) return invalid("InvalidTypespecTag");
		state.typespecs = { ...state.typespecs, [tag]: input };
		await save(rid, state);
		return json({ tag });
	}
	if (rest.startsWith("typespec/v3/tag/") && method === "GET") {
		const tag = decodeURIComponent(rest.slice("typespec/v3/tag/".length));
		const spec =
			state.typespecs && Object.hasOwn(state.typespecs, tag)
				? state.typespecs[tag]
				: undefined;
		return spec === undefined ? missing("ObjectiveTypespec") : json(spec);
	}
	if (rest === "submissionMetadataExportDataset") {
		if (method === "GET") 
			return json(
				state.exportDataset
					? { metadataExportDataset: { datasetRid: state.exportDataset.datasetRid, branchName: "master" } }
					: {},
			);
		if (method === "DELETE") return update(rid, state, "exportDataset", null);
		if (method === "POST") {
			const input = await body();
			const info = input?.datasetInfo?.datasetInfoAndParentRid;
			if (!info?.parentFolderRid || !byRid(info.parentFolderRid))
				return missing("ParentResource");
			if (typeof info.datasetName !== "string" || !info.datasetName.trim())
				return invalid("InvalidDatasetName");
			await requireWrite(info.parentFolderRid);
			const content = JSON.stringify(
				input.includeExistingSubmissions
					? submissions
							.filter((item) => item.objectiveRid === rid)
							.map((item) => ({
								submissionRid: item.rid,
								metadata: submissionState(state, item.rid).metadata ?? {},
							}))
					: [],
			);
			const entry = createDataset(
				info.datasetName,
				info.parentFolderRid,
				"metadata.json",
				content,
			);
			state.exportDataset = entry;
			await save(rid, state);
			return json(entry);
		}
	}
	if (rest === "modelRunners/import" && method === "POST") {
		const input = await body();
		const runners = input?.runners ?? input;
		if (
			!Array.isArray(runners) ||
			runners.some(
				(item) => typeof item?.imageDigest !== "string" || !item.imageDigest,
			)
		)
			return invalid("InvalidModelRunners");
		const existing = new Map(
			asArray(state.modelRunners).map((item) => [item.imageDigest, item]),
		);
		for (const runner of runners)
			existing.set(runner.imageDigest, {
				...runner,
				rid:
					existing.get(runner.imageDigest)?.rid ??
					`ri.foundry-ml.main.model-runner.${crypto.randomUUID()}`,
			});
		state.modelRunners = [...existing.values()];
		await save(rid, state);
		return json(state.modelRunners);
	}
	if (rest === "modelRunners" && method === "GET")
		return json(
			asArray(state.modelRunners).filter(
				(item) =>
					ctx.url.searchParams.get("includeRunnersWithoutImageDigest") ===
						"true" || item.imageDigest,
			),
		);
	if (rest === "modelRunners/enabled" && method === "GET")
		return json(asArray(state.modelRunners).length > 0);
	if (rest === "defaultCondaProfileDependencies" && method === "GET") {
		const configs: Record<string, State> = state.submissions ?? {};
		const profiles = Object.values(configs).flatMap((data) => {
			const entries: Record<string, CondaProfile> =
				data.dependencyConfigurations?.environmentConfiguration?.python
					?.condaProfiles ?? {};
			return Object.entries(entries);
		});
		return json(
			Object.fromEntries(
				profiles.map(([profile, value]) => [
					profile,
					value?.condaDependencies ?? [],
				]),
			),
		);
	}
	if (rest === "submissions/checkDatedPython" && method === "POST") {
		const rids = await body();
		if (!Array.isArray(rids) || rids.some((id) => typeof id !== "string"))
			return invalid("InvalidSubmissionRids");
		return json(
			Object.fromEntries(
				rids.map((id) => [
					id,
					Boolean(
						submissionByRid(rid, id) &&
							hasDatedPython(
								submissionState(state, id).dependencyConfigurations,
							),
					),
				]),
			),
		);
	}
	if (rest === "submissions/checks" || rest === "submissions/checks/v2") {
		if (method === "POST") {
			const ids = await body();
			if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string"))
				return invalid("InvalidSubmissionRids");
			return json(
				Object.fromEntries(
					ids.flatMap((id) => {
						const submission = submissionByRid(rid, id);
						return submission
							? [
									[
										id,
										[
											...submission.checkResults,
											...asArray(submissionState(state, id).checkHistory),
										],
									],
								]
							: [];
					}),
				),
			);
		}
	}
	const subRoute = rest.match(/^submissions\/([^/]+)\/(.+)$/);
	if (!subRoute) return undefined;
	const subRid = decodeURIComponent(subRoute[1]);
	const submission = submissionByRid(rid, subRid);
	if (!submission) return noSuchSubmission();
	const action = subRoute[2];
	const data = submissionState(state, subRid);
	if ((action === "v3" || action === "v4") && method === "GET")
		return json(submissionDetailView(submission, state));
	if (action === "hardDelete" && method === "DELETE") {
		delete state.submissions?.[subRid];
		await save(rid, state);
		removeSubmission(submission);
		await saveObjectiveEngine();
		return noContent();
	}
	if ((action === "checks" || action === "checks/v2") && method === "GET")
		return json([...submission.checkResults, ...asArray(data.checkHistory)]);
	const checkAction = action.match(/^checks\/([^/]+)$/);
	if (checkAction && method === "POST") {
		const check = checksOf(rid).find(
			(item) => item.rid === decodeURIComponent(checkAction[1]),
		);
		if (!check) return missing("Check");
		const input = await body();
		if (typeof input?.actionRequest?.type !== "string")
			return invalid("InvalidCheckAction");
		const requirement = state.checkOverrides?.[check.rid]?.approvalRequirement;
		if (
			requirement &&
			["approve", "reject"].includes(input.actionRequest.type) &&
			!satisfies(
				requirement,
				currentUser().id,
				(await getUser(currentUser().id))?.groups ?? [],
			)
		)
			return permissionDenied();
		const entry = {
			checkRid: check.rid,
			actionRequest: input.actionRequest,
			createdBy: currentUser().id,
			createdAt: new Date().toISOString(),
		};
		data.checkHistory = [...asArray(data.checkHistory), entry];
		await setSubmission(rid, state, subRid, data);
		return json(entry);
	}
	if (action === "reviews") {
		if (method === "GET") return json(data.reviews ?? []);
		if (method === "POST") {
			const input = await body();
			if (!["ACCEPT", "NEUTRAL", "REJECT"].includes(input?.status))
				return invalid("InvalidReview");
			const entry = {
				status: input.status,
				reviewRid: crypto.randomUUID(),
				createdBy: currentUser().id,
				createdAt: new Date().toISOString(),
			};
			data.reviews = [...asArray(data.reviews), entry];
			await setSubmission(rid, state, subRid, data);
			return json(entry);
		}
	}
	if (action === "dependencyConfigurations/v1") {
		if (method === "GET") 
			return json(
				data.dependencyConfigurations ?? {
					environmentConfiguration: { type: "python", python: { packageDependencies: [], condaProfiles: {} } },
				},
			);
		if (method === "POST") {
			const input = await body();
			if (
				!input?.environmentConfiguration ||
				typeof input.environmentConfiguration.type !== "string"
			)
				return invalid("InvalidDependencyConfiguration");
			data.dependencyConfigurations = input;
			await setSubmission(rid, state, subRid, data);
			return noContent();
		}
	}
	const profileRoute = action.match(
		/^dependencyConfigurations\/v1\/([^/]+)(?:\/(rerun))?$/,
	);
	if (profileRoute) {
		const profile = decodeURIComponent(profileRoute[1]);
		const profiles =
			data.dependencyConfigurations?.environmentConfiguration?.python
				?.condaProfiles;
		const value = profiles && Object.hasOwn(profiles, profile) ? profiles[profile] : undefined;
		if (value === undefined) return missing("CondaProfile");
		if (method === "GET" && !profileRoute[2])
			return json(
				value.condaSolveStatus ?? {
					type: "solveOnExecution",
					solveOnExecution: {},
				},
			);
		if (method === "POST" && profileRoute[2]) {
			const dependencies = asArray(value.condaDependencies);
			const packages = dependencies.map((dependency) => ({
				name: String(dependency.packageName ?? dependency.name ?? ""),
				version: String(
					dependency.version?.exact?.version ??
						dependency.version?.version ??
						dependency.version ??
						"latest",
				),
			}));
			value.condaSolveStatus = {
				type: "success",
				success: { packages },
			};
			await setSubmission(rid, state, subRid, data);
			return json(value.condaSolveStatus);
		}
	}
	if (["metadata", "processors", "runtimeConfiguration"].includes(action)) {
		if (method === "GET" && action === "runtimeConfiguration")
			return json(data[action] ?? { sparkProfiles: {} });
		if (method === "PUT") {
			data[action] = await body();
			await setSubmission(rid, state, subRid, data);
			return noContent();
		}
	}
	return undefined;
};
