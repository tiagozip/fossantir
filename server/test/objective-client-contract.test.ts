import { beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { type CurrentUser, fallbackUser, userContext } from "../lib/current-user";
import { files, resources, txnsOf } from "../lib/store";
import { conjureRequest } from "./helpers/conjure-request";

const suffix = crypto.randomUUID().slice(0, 8);
const foreignDataset = `ri.foundry.main.dataset.objective-foreign-${suffix}`;
let alice: CurrentUser;
let bob: CurrentUser;

const as = (user: CurrentUser, method: string, path: string, body?: unknown) =>
	userContext.run(user, () => conjureRequest(method, `/foundry-ml/api/objectives/v1${path}`, body));
const value = async (response: Response) => {
	expect(response.status).toBe(200);
	return response.json();
};
const member = async (name: string) => {
	const { id, username } = await createUser({ username: `${name}-${suffix}`, isAdmin: false });
	return { id, username, displayName: username, email: "", isAdmin: false } as CurrentUser;
};
const createObjective = async (user: CurrentUser) =>
	(await value(await as(user, "POST", "/create", {
		objectiveName: `contract-${crypto.randomUUID()}`,
		parentResource: "ri.compass.main.folder.root",
	}))) as string;
const submit = async (objective: string, name: string, extra: Record<string, unknown> = {}, user = fallbackUser) =>
	(await value(await as(user, "POST", `/objective/${objective}/submissions/modelVersion`, {
		name,
		modelRid: "ri.models.main.model.contract",
		modelVersionRid: `version-${name}`,
		...extra,
	}))).rid as string;

beforeAll(async () => {
	alice = await member("objective-alice");
	bob = await member("objective-bob");
	const stranger = await member("objective-stranger");
	setOrganizationMembers(createOrganization(`objective-a-${suffix}`).rid, [alice.id, bob.id]);
	setOrganizationMembers(createOrganization(`objective-b-${suffix}`).rid, [stranger.id]);
	const stamp = new Date().toISOString();
	resources.push({ rid: foreignDataset, name: `objective-foreign-${suffix}`, type: "dataset", parent: "ri.compass.main.folder.0", createdBy: stranger.id, createdAt: stamp, updatedAt: stamp });
});

test("submitting a model version returns the submission rid the client destructures", async () => {
	const objective = await createObjective(fallbackUser);
	const rid = await submit(objective, "first");
	expect(rid).toStartWith("ri.foundry-ml.main.submission.");
	expect((await value(await as(fallbackUser, "GET", `/objective/${objective}/submissions/${rid}/v4`))).name).toBe("first");
});

test("advanced settings persist without an evaluation configuration", async () => {
	const objective = await createObjective(fallbackUser);
	const path = `/objective/${objective}/configuration`;
	const loaded = await value(await as(fallbackUser, "GET", path));
	await value(await as(fallbackUser, "POST", `${path}/v2`, { ...loaded, enableAutoInference: true }));
	const next = await value(await as(fallbackUser, "GET", path));
	expect(next.enableAutoInference).toBe(true);
	await value(await as(fallbackUser, "POST", `${path}/v2`, { ...next, metricsDisplay: "ALL" }));
	expect(await value(await as(fallbackUser, "GET", path))).toMatchObject({ enableAutoInference: true, metricsDisplay: "ALL" });
	expect((await as(fallbackUser, "POST", `${path}/v2`, { task: "unknown" })).status).toBe(400);
});

test("submission search applies the client's filter tree", async () => {
	const objective = await createObjective(fallbackUser);
	const search = async (filter: unknown) => {
		const { values } = await value(await as(fallbackUser, "POST", `/objective/${objective}/submissions/search/v3`, {
			filter,
			evaluationDataset: { type: "datasetAndBranch", datasetAndBranch: { datasetRid: foreignDataset, branchName: "master" } },
		}));
		return values.map((submission: { rid: string }) => submission.rid);
	};
	const field = (text: string) => ({ fields: [{ name: "market", value: { type: "singleValue", singleValue: text } }] });
	const north = await submit(objective, "north", { metadata: field("north"), owners: [alice.id] });
	const south = await submit(objective, "south", { metadata: field("south") });
	const metadata = (text: string) => ({ type: "metadataFilter", metadataFilter: { metadata: { name: "market", value: { type: "singleValue", singleValue: text } } } });
	const owner = { type: "ownerFilter", ownerFilter: { userId: alice.id } };
	expect(await search(metadata("north"))).toEqual([north]);
	expect(await search(owner)).toEqual([north]);
	expect(await search({ type: "andFilter", andFilter: { filters: [owner, metadata("south")] } })).toEqual([]);
	expect((await search({ type: "orFilter", orFilter: { filters: [owner, metadata("south")] } })).sort()).toEqual([north, south].sort());
	expect(await search({ type: "creatorFilter", creatorFilter: { userId: bob.id } })).toEqual([]);
	await as(fallbackUser, "POST", `/objective/${objective}/submissions/${south}/reviews`, { status: "ACCEPT" });
	expect(await search({ type: "reviewFilter", reviewFilter: { reviewStatus: "ACCEPT" } })).toEqual([south]);
	await value(await conjureRequest("POST", "/foundry-ml/api/metrics/v1/values", {
		metricSetDatasetRid: foreignDataset,
		metricSetTransactionRid: `metrics-${suffix}`,
		inputDatasetRid: foreignDataset,
		inputDatasetBranch: "master",
		model: { type: "submission", submission: { objectiveRid: objective, submissionRid: north } },
		values: [{ metric: "r2", metricType: "NUMERIC", subsetUuid: "all", value: { type: "double", double: 0.9 } }],
	}));
	const metric = (minInclusive: number) => ({ type: "metricFilter", metricFilter: { metricName: "r2", subsetName: { type: "propertyFiltersV1", propertyFiltersV1: {} }, metricValueFilter: { type: "numericalFilter", numericalFilter: { numericalCondition: { minInclusive } } } } });
	expect(await search(metric(0.8))).toEqual([north]);
	expect(await search(metric(0.95))).toEqual([]);
	await as(fallbackUser, "DELETE", `/objective/${objective}/submissions/${south}`);
	expect(await search({ type: "archivedFilter", archivedFilter: { includeArchived: false } })).toEqual([north]);
	expect((await search({ type: "archivedFilter", archivedFilter: { includeArchived: true } })).sort()).toEqual([north, south].sort());
	expect((await as(fallbackUser, "POST", `/objective/${objective}/submissions/search/v3`, { filter: { type: "bogus" } })).status).toBe(400);
});

test("checks accept the request union and approvals are limited to the required reviewers", async () => {
	const objective = await createObjective(alice);
	const checks = `/objective/${objective}/checks/v2`;
	const metricCheck = await value(await as(alice, "POST", checks, {
		type: "evaluationBasedObjectiveCheckRequest",
		evaluationBasedObjectiveCheckRequest: {
			name: "fit",
			metricRequirement: { metricName: "r2", metricValue: { type: "double", double: 0.5 }, comparator: "GREATER_THAN" },
		},
	}));
	const approval = await value(await as(alice, "POST", checks, {
		type: "manualApprovalObjectiveCheckRequest",
		manualApprovalObjectiveCheckRequest: {
			name: "sign off",
			description: "",
			approvalRequirement: { type: "anyOf", anyOf: { anyOf: [{ type: "anyOfUsers", anyOfUsers: { userIds: [alice.id] } }, { type: "anyOfGroups", anyOfGroups: { groupIds: [] } }] } },
		},
	}));
	expect(await value(await as(bob, "GET", checks))).toMatchObject([
		{ rid: metricCheck.rid, name: "fit", metric: "r2", comparator: "GT", threshold: 0.5 },
		{ rid: approval.rid, name: "sign off" },
	]);
	const submission = await submit(objective, "reviewed", {}, alice);
	const action = `/objective/${objective}/submissions/${submission}/checks/${approval.rid}`;
	const decide = (user: CurrentUser, type: string) => as(user, "POST", action, { actionRequest: { type, [type]: {} } });
	expect((await decide(bob, "approve")).status).toBe(403);
	expect((await decide(bob, "reject")).status).toBe(403);
	expect((await decide(bob, "comment")).status).toBe(200);
	expect((await decide(alice, "approve")).status).toBe(200);
	const history = await value(await as(alice, "GET", `/objective/${objective}/submissions/${submission}/checks/v2`));
	expect(history.map((entry: { createdBy: string; actionRequest: { type: string } }) => [entry.createdBy, entry.actionRequest.type])).toEqual([[bob.id, "comment"], [alice.id, "approve"]]);
});

const rejection = async (response: Response) => ({ status: response.status, name: (await response.json()).errorName });

test("settings and model pages get defaults they can read before anything is saved", async () => {
	const objective = await createObjective(fallbackUser);
	const submission = await submit(objective, "bare");
	const path = `/objective/${objective}`;
	expect(await value(await as(fallbackUser, "GET", `${path}/submissionMetadataExportDataset`))).toEqual({});
	expect(await value(await as(fallbackUser, "GET", `${path}/submissions/${submission}/runtimeConfiguration`))).toEqual({ sparkProfiles: {} });
	expect(await value(await as(fallbackUser, "GET", `${path}/submissions/${submission}/dependencyConfigurations/v1`))).toEqual({
		environmentConfiguration: { type: "python", python: { packageDependencies: [], condaProfiles: {} } },
	});
	const { defaultMetadataPreferences } = await value(await as(fallbackUser, "GET", `${path}/metadataPreference`));
	expect(defaultMetadataPreferences.map((item: { defaultMetadataName: string }) => item.defaultMetadataName)).toEqual(["DATE_SUBMITTED", "SUBMITTER", "MODEL_OWNER", "FILE_SIZE", "STAGES"]);
	expect(defaultMetadataPreferences[0].metadataPreference).toEqual({ isEnabledForModelSummary: false, isEnabledForSubmissions: false });
});

test("the export dataset is reported under metadataExportDataset and follows new submissions", async () => {
	const objective = await createObjective(fallbackUser);
	const path = `/objective/${objective}/submissionMetadataExportDataset`;
	await submit(objective, "before");
	const created = await value(await as(fallbackUser, "POST", path, {
		datasetInfo: { type: "datasetInfoAndParentRid", datasetInfoAndParentRid: { parentFolderRid: "ri.compass.main.folder.root", datasetName: `export-${suffix}` } },
		includeExistingSubmissions: false,
	}));
	expect(await value(await as(fallbackUser, "GET", path))).toEqual({ metadataExportDataset: { datasetRid: created.datasetRid, branchName: "master" } });
	const metadata = { fields: [{ name: "market", value: { type: "singleValue", singleValue: "north" } }] };
	const after = await submit(objective, "after", { metadata });
	const latest = txnsOf(created.datasetRid).filter((txn) => txn.status === "COMMITTED").at(-1);
	const content = files.find((file) => file.transactionRid === latest?.rid)?.content ?? "";
	expect(JSON.parse(content)).toEqual([{ submissionRid: after, metadata }]);
	expect((await as(fallbackUser, "DELETE", path)).status).toBe(204);
	expect(await value(await as(fallbackUser, "GET", path))).toEqual({});
});

test("submission failures use the error names the client explains", async () => {
	const objective = await createObjective(fallbackUser);
	const path = `/objective/${objective}`;
	const taken = await submit(objective, "taken");
	const post = (name: string, extra: Record<string, unknown> = {}) =>
		as(fallbackUser, "POST", `${path}/submissions/modelVersion`, { name, modelRid: "ri.models.main.model.contract", modelVersionRid: "version", ...extra });
	expect(await rejection(await post("taken"))).toEqual({ status: 409, name: "FoundryMl:DuplicateObjectiveSubmissionName" });
	expect(await rejection(await post("  "))).toEqual({ status: 400, name: "FoundryMl:InvalidSubmissionName" });
	await as(fallbackUser, "POST", `${path}/submissionsMetadataSchema`, { fields: [{ name: "market", required: true, type: { type: "freeText", freeText: {} } }] });
	expect(await rejection(await post("unlabelled"))).toEqual({ status: 400, name: "FoundryMl:InvalidSubmissionMetadata" });
	expect((await post("labelled", { metadata: { fields: [{ name: "market", value: { type: "singleValue", singleValue: "north" } }] } })).status).toBe(200);
	expect(await rejection(await as(fallbackUser, "GET", `${path}/submissions/missing/dependencyConfigurations/v1`))).toEqual({ status: 404, name: "FoundryMl:NoSuchSubmission" });
	expect((await as(fallbackUser, "DELETE", `${path}/submissions/${taken}`)).status).toBe(204);
	expect((await post("taken", { metadata: { fields: [{ name: "market", value: { type: "singleValue", singleValue: "north" } }] } })).status).toBe(200);
});

test("an inference folder that already holds a dataset named like a submission is refused by name", async () => {
	const objective = await createObjective(fallbackUser);
	const stamp = new Date().toISOString();
	const folder = `ri.compass.main.folder.inference-${suffix}`;
	resources.push({ rid: folder, name: `inference-${suffix}`, type: "compass-folder", parent: "ri.compass.main.folder.root", createdBy: fallbackUser.id, createdAt: stamp, updatedAt: stamp });
	resources.push({ rid: `ri.foundry.main.dataset.clash-${suffix}`, name: "clash", type: "dataset", parent: folder, createdBy: fallbackUser.id, createdAt: stamp, updatedAt: stamp });
	const add = () => as(fallbackUser, "POST", `/objective/${objective}/inputDatasets`, { inputDataset: { datasetRid: "ri.foundry.main.dataset.flights", branchName: "master" }, inferenceFolder: folder });
	expect((await add()).status).toBe(200);
	await submit(objective, "clash");
	expect(await rejection(await add())).toEqual({ status: 409, name: "FoundryMl:InferenceFolderAlreadyContainsDatasetsWithSubmissionNames" });
});
