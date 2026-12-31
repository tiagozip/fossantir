import { mlTrainers } from "../lib/ml/trainers";
import {
	addApprovalCheck,
	addCheck,
	archiveSubmission,
	configs,
	createObjective,
	createSubmission,
	evaluateSubmission,
	leaderboard,
	ObjectiveError,
	type ObjectiveMetric,
	type ObjectiveTask,
	objectiveByRid,
	objectiveMetadata,
	objectives,
	type Predictor,
	saveObjectiveEngine,
	searchObjectives,
	searchSubmissions,
	setConfig,
	type Submission,
	type SubmissionQuery,
	type SubmissionStatus,
	submissionByRid,
	submissions,
} from "../lib/objectives";
import {
	branches,
	branchesOf,
	byRid,
	flush,
	fileBody,
	files,
	isDataset,
	me,
	notifyTransactionCommit,
	resources,
	transactions,
	txnsOf,
} from "../lib/store";
import { type ConjureErrorCode, conjureErrorResponse } from "../lib/conjure";
import { type Ctx, json, type Service } from "../router";
import models from "./models";
import { checkFields, missesRequiredMetadata, objectiveDetails, readObjectiveDetails, recordCheckDetails, recordObjectiveSettings, recordSubmissionDetails, submissionDetailView } from "./foundryml-objective-details";
import { submissionFilter } from "./_foundryml-submission-filter";
import { currentUser } from "../lib/current-user";
import { listOf, referencesIn, saveList, type Comment } from "./comments";

const prefix = "/foundry-ml/api";
const missing = (thing: string) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: `FoundryExternalModelImportService:${thing}NotFound`,
		},
		{ status: 404 },
	);

const clientErrors: Record<string, ConjureErrorCode> = {
	NoSuchSubmission: "NOT_FOUND",
	DuplicateObjectiveSubmissionName: "CONFLICT",
	InvalidSubmissionName: "INVALID_ARGUMENT",
	InvalidSubmissionMetadata: "INVALID_ARGUMENT",
};

const failure = ({ code, message }: ObjectiveError) =>
	conjureErrorResponse(
		clientErrors[code] ?? (code.endsWith("NotFound") ? "NOT_FOUND" : "INVALID_ARGUMENT"),
		`${clientErrors[code] ? "FoundryMl" : "ObjectiveService"}:${code}`,
		{ message },
	);

const modelPredictor: Predictor = async (modelRid, modelVersionRid, row) => {
	const url = new URL(
		`http://localhost/models/api/models/${encodeURIComponent(modelRid)}/predict`,
	);
	const response = await models.handle({
		url,
		path: url.pathname,
		method: "POST",
		req: new Request(url, { method: "POST" }),
		body: async () => ({ modelVersionRid, rows: [row] }),
	});
	if (response?.status !== 200)
		throw new ObjectiveError("ModelNotFound", "the model could not predict");
	return (await response.json()).predictions[0];
};

const submissionView = (submission: Submission) => ({ ...submission });

const csv = (value: string | null) =>
	value ? value.split(",").filter(Boolean) : undefined;

const handleObjective = async (ctx: Ctx, objectiveRid: string, rest: string) => {
	const objective = objectiveByRid(objectiveRid);
	if (!objective) return failure(new ObjectiveError("ObjectiveNotFound", "unknown objective"));
	try {
		const { method } = ctx;
		const params = ctx.url.searchParams;
		if (rest === "configuration/v2" && method === "POST") {
			const { task, metric, evaluationDatasetRid, targetColumn, positiveLabel, ...settings } = (await ctx.body()) ?? {};
			const evaluation = { task, metric, evaluationDatasetRid, targetColumn, positiveLabel };
			const configures = Object.values(evaluation).some((value) => value !== undefined);
			if (!configures && !Object.keys(settings).length)
				throw new ObjectiveError("InvalidConfig", "the configuration is empty");
			if (configures) {
				setConfig(objectiveRid, {
					...evaluation,
					task: task as ObjectiveTask,
					metric: metric as ObjectiveMetric,
				});
				await saveObjectiveEngine();
			}
			await recordObjectiveSettings(objectiveRid, settings);
			return json({ ...configs.get(objectiveRid), ...settings });
		}
		if (rest === "description" && method === "GET")
			return json(objective.description);
		if (rest === "description" && method === "POST") {
			const body = await ctx.body();
			objective.description = typeof body === "string" ? body : (body?.description ?? "");
			objective.updatedAt = new Date().toISOString();
			await saveObjectiveEngine();
			return new Response(null, { status: 204 });
		}
		if (rest === "summary" && method === "POST") {
			const body = await ctx.body();
			objective.summary = typeof body === "string" ? body : (body?.summary ?? "");
			objective.updatedAt = new Date().toISOString();
			await saveObjectiveEngine();
			return new Response(null, { status: 204 });
		}
		if ((rest === "checks" || rest === "checks/v2") && method === "POST") {
			const body = await ctx.body();
			const fields = checkFields(body);
			const approval = body?.type === "manualApprovalObjectiveCheckRequest";
			if (approval && (typeof fields.name !== "string" || !fields.name.trim() || !fields.approvalRequirement))
				throw new ObjectiveError("InvalidCheck", "an approval check needs a name and an approval requirement");
			const check = approval
				? addApprovalCheck(objectiveRid, fields.name)
				: addCheck(objectiveRid, {
						name: fields.name,
						metric: fields.metric,
						comparator: fields.comparator,
						threshold: fields.threshold,
					});
			await saveObjectiveEngine();
			if (body?.type) await recordCheckDetails(check, fields);
			return json(check);
		}
		if (rest === "submissions/count" && method === "GET")
			return json(submissions.filter((item) => item.objectiveRid === objectiveRid && !item.archived).length);
		if (rest === "submissions/leaderboard" && method === "GET") {
			const metric = params.get("metric") as ObjectiveMetric | null;
			return json({
				entries: leaderboard(objectiveRid, {
					passingOnly: params.get("passingOnly") === "true",
					metric: metric ?? undefined,
				}).map((entry) => ({ ...entry, submission: submissionView(entry.submission) })),
			});
		}
		if (
			(rest === "submissions" ||
				rest === "submissions/v3" ||
				rest === "submissions/v4") &&
			method === "GET"
		) {
			const result = searchSubmissions(objectiveRid, {
				text: params.get("submissionName") ?? undefined,
				exactMatch: params.get("exactMatch") === "true",
				includeArchived: params.get("includeArchived") === "true",
				dateFromInclusive: params.get("dateFromInclusive") ?? undefined,
				dateToInclusive: params.get("dateToInclusive") ?? undefined,
				pageSize: params.has("pageSize") ? Number(params.get("pageSize")) : undefined,
				pageToken: params.get("pageStartToken") ?? undefined,
			});
			const state = await readObjectiveDetails(objectiveRid);
			return json({
				values: result.values.map((submission) => submissionDetailView(submission, state)),
				nextPageToken: result.nextPageToken,
			});
		}
		if (rest === "submissions/search/v3" && method === "POST") {
			const body = await ctx.body();
			const filter = body?.filter ? await submissionFilter(objectiveRid, body.filter, body.evaluationDataset) : undefined;
			const query: SubmissionQuery = {
				matches: filter?.matches,
				text: body?.text ?? body?.submissionName,
				statuses: Array.isArray(body?.statuses)
					? (body.statuses as SubmissionStatus[])
					: csv(params.get("statuses")) as SubmissionStatus[] | undefined,
				modelRid: body?.modelRid,
				passed: typeof body?.passed === "boolean" ? body.passed : undefined,
				createdBy: body?.createdBy,
				dateFromInclusive: body?.dateFromInclusive,
				dateToInclusive: body?.dateToInclusive,
				includeArchived: body?.includeArchived === true || filter?.includeArchived,
				sortBy: body?.sortBy,
				descending: body?.descending === true,
				pageSize: body?.pageSize,
				pageToken: body?.pageToken ?? body?.pageStartToken,
			};
			const result = searchSubmissions(objectiveRid, query);
			return json({
				total: result.total,
				values: result.values.map(submissionView),
				nextPageToken: result.nextPageToken,
			});
		}
		if (
			(rest === "submissions" || rest === "submissions/modelVersion") &&
			method === "POST"
		) {
			const body = (await ctx.body()) ?? {};
			if (body.datasetRid && !txnsOf(body.datasetRid).some((txn) => txn.rid === body.transactionRid && txn.status === "COMMITTED"))
				return missing("Transaction");
			const { submissionsMetadataSchema } = await readObjectiveDetails(objectiveRid);
			if (typeof body.name === "string" && !body.name.trim())
				throw new ObjectiveError("InvalidSubmissionName", "the submission name cannot be empty");
			if (missesRequiredMetadata(submissionsMetadataSchema, body.metadata))
				throw new ObjectiveError("InvalidSubmissionMetadata", "a required metadata field is missing");
			const name = body.name ?? body.modelVersionRid ?? body.transactionRid;
			if (submissions.some((item) => item.objectiveRid === objectiveRid && !item.archived && item.name === name))
				throw new ObjectiveError("DuplicateObjectiveSubmissionName", "a submission with this name already exists");
			const created = createSubmission(objectiveRid, {
				name: body.name,
				modelRid: body.modelRid ?? body.modelAssetRid ?? body.datasetRid,
				modelVersionRid: body.modelVersionRid ?? body.transactionRid,
			});
			const exportDataset = await recordSubmissionDetails(created, body);
			await saveObjectiveEngine();
			if (exportDataset && isDataset(exportDataset.datasetRid)) {
				const fileName = "metadata.json";
				const latest = latestFile(exportDataset.datasetRid, fileName);
				const rows = JSON.parse(latest?.content ?? "[]");
				commitFile(exportDataset.datasetRid, fileName, JSON.stringify([...rows, { submissionRid: created.rid, metadata: body.metadata ?? {} }]));
				await flush();
			}
			return json({ rid: created.rid });
		}
		const detail = await objectiveDetails(ctx, objective, rest, createDataset);
		if (detail) return detail;
		const submissionRoute = rest.match(
			/^submissions\/([^/]+)(?:\/(v3|v4|rerun|evaluate|hardDelete|checks(?:\/v2)?))?$/,
		);
		if (!submissionRoute) return undefined;
		const submission = submissionByRid(
			objectiveRid,
			decodeURIComponent(submissionRoute[1]),
		);
		if (!submission)
			return failure(new ObjectiveError("NoSuchSubmission", "unknown submission"));
		const action = submissionRoute[2];
		if (method === "GET" && (!action || action === "v3" || action === "v4"))
			return json(submissionView(submission));
		if (method === "GET" && action?.startsWith("checks"))
			return json(submission.checkResults);
		if (
			(method === "PUT" && action === "rerun") ||
			(method === "POST" && action === "evaluate")
		) {
			await evaluateSubmission(submission, modelPredictor);
			await saveObjectiveEngine();
			return json(submissionView(submission));
		}
		if (method === "DELETE" && !action) {
			archiveSubmission(submission);
			await saveObjectiveEngine();
			return new Response(null, { status: 204 });
		}
		return undefined;
	} catch (error) {
		if (error instanceof ObjectiveError) return failure(error);
		throw error;
	}
};

const ids = (value: unknown): string[] =>
	Array.isArray(value) ? [...new Set(value.filter((id) => typeof id === "string"))] : [];

const searchLinks = async (ctx: Ctx, path: string) => {
	const route = `${ctx.method} ${path}`;
	if (route === "POST /objectives/search/linked-objectives" || route === "POST /objectives/search/linked-resources") {
		const body = await ctx.body();
		const resourcesOf = (rid: string) => [
			configs.get(rid)?.evaluationDatasetRid,
			...submissions.filter((item) => item.objectiveRid === rid && !item.archived).map((item) => item.modelRid),
		].filter((rid): rid is string => !!rid);
		if (route.endsWith("linked-resources")) {
			return json({ resourceRids: [...new Set(ids(body?.objectiveRids).filter(objectiveByRid).flatMap(resourcesOf))] });
		}
		const resourceRids = new Set(ids(body?.resourceRids));
		return json({ objectiveRids: objectives.filter((objective) => resourcesOf(objective.rid).some((rid) => resourceRids.has(rid))).map((objective) => objective.rid) });
	}
	if (route === "PUT /objectives/search/linked-models" || route === "POST /objectives/search/objectives-linked-to-models") {
		const body = await ctx.body();
		const modelRids = ids(body?.modelRids ?? body?.modelAssetRids ?? body);
		const matches = submissions.filter((item) => modelRids.includes(item.modelRid) && !item.archived);
		if (ctx.method === "PUT") return json({ submissions: matches.map(submissionView) });
		return json({ modelRidToObjectiveRids: Object.fromEntries(modelRids.map((rid) => [rid, [...new Set(matches.filter((item) => item.modelRid === rid).map((item) => item.objectiveRid))]])) });
	}
	return undefined;
};

const createDataset = (
	name: string,
	parentRid: string | null,
	fileName: string,
	fileContent: string,
) => {
	const datasetRid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	const createdAt = new Date().toISOString();
	resources.push({
		rid: datasetRid,
		name,
		type: "dataset",
		parent: parentRid,
		createdBy: me.id,
		createdAt,
		updatedAt: createdAt,
	});
	branches.push({
		id: "master",
		rid: `ri.foundry-catalog.main.branch.${crypto.randomUUID()}`,
		datasetRid,
		parentBranchId: null,
		createdAt,
	});
	return { datasetRid, transactionRid: commitFile(datasetRid, fileName, fileContent) };
};

const commitFile = (datasetRid: string, path: string, content: string) => {
	const at = new Date().toISOString();
	const transactionRid = `ri.foundry-catalog.main.transaction.${crypto.randomUUID()}`;
	transactions.push({
		rid: transactionRid,
		datasetRid,
		branchId: "master",
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: at,
		closedAt: at,
	});
	files.push({ path, datasetRid, transactionRid, sizeBytes: Buffer.byteLength(content), content });
	notifyTransactionCommit(datasetRid);
	return transactionRid;
};

const latestFile = (datasetRid: string, path: string) => {
	const committed = txnsOf(datasetRid).filter((txn) => txn.branchId === "master" && txn.status === "COMMITTED").at(-1);
	return files.find((file) => file.transactionRid === committed?.rid && file.path === path);
};

const executionEnvironments = () => {
	const found = new Set(mlTrainers.map((trainer) => trainer.python.framework));
	for (const file of files) {
		if (file.path !== "model_metadata.json" || !file.content) continue;
		try {
			const parsed = JSON.parse(file.content);
			const modelType = parsed?.modelType ?? parsed?.v1?.modelType;
			if (typeof modelType === "string" && modelType) found.add(modelType);
		} catch {}
	}
	return [...found].sort();
};

export const submissionCommentsService = {
	name: "submission-comments",
	prefix,
	async handle(ctx: Ctx) {
		const route = ctx.path.slice(prefix.length).match(/^\/objective\/([^/]+)\/submission\/([^/]+)\/(comment|comments|comments-v2|comments\/count)$/);
		if (!route) return undefined;
		const objectiveRid = decodeURIComponent(route[1]);
		const submissionRid = decodeURIComponent(route[2]);
		if (!objectiveByRid(objectiveRid) || !submissionByRid(objectiveRid, submissionRid))
			return failure(new ObjectiveError("NoSuchSubmission", "unknown submission"));
		const resourceId = `${objectiveRid}:${submissionRid}`;
		if (route[3] === "comment" && ctx.method === "POST") {
			const request = await ctx.body();
			const text = typeof request === "string" ? request : request?.text ?? request?.content?.text;
			if (typeof text !== "string" || !text.trim()) return failure(new ObjectiveError("InvalidComment", "comment text is required"));
			const time = new Date().toISOString();
			const comment: Comment = {
				id: crypto.randomUUID(),
				locator: typeof request?.locator === "string" ? request.locator : null,
				...(request?.context !== undefined ? { context: request.context } : {}),
				...(typeof request?.threadId === "string" ? { threadId: request.threadId } : {}),
				content: { text, references: Array.isArray(request?.content?.references) ? request.content.references : [] },
				createdBy: { userId: currentUser().id, time },
				lastModifiedBy: { userId: currentUser().id, time },
				reactions: {},
			};
			await saveList(resourceId, [...listOf(resourceId), comment]);
			return json(comment);
		}
		if (ctx.method !== "GET") return undefined;
		const comments = listOf(resourceId);
		if (route[3] === "comments/count") {
			const locatorCounts: Record<string, number> = { [submissionRid]: 0 };
			for (const { locator } of comments) {
				const key = locator ?? submissionRid;
				locatorCounts[key] = (locatorCounts[key] ?? 0) + 1;
			}
			return json({ locatorCounts });
		}
		const token = route[3] === "comments" ? ctx.url.searchParams.get("pageOffset") : ctx.url.searchParams.get("nextPageToken");
		const parsedOffset = Number(token);
		if (token !== null && (!Number.isSafeInteger(parsedOffset) || parsedOffset < 0))
			return failure(new ObjectiveError("InvalidComment", "invalid page token"));
		const offset = parsedOffset;
		const values = comments.slice(offset, offset + 50);
		return json({
			comments: values, values,
			nextPageToken: offset + 50 < comments.length ? String(offset + 50) : null,
			resolvedReferences: referencesIn(values.map((comment) => comment.content.text)),
			totalCommentCount: comments.length,
		});
	},
} satisfies Service;

export default {
	name: "foundryml",
	prefix,
	async handle(ctx: Ctx) {
		const path = ctx.path.slice(prefix.length);
		if (ctx.method === "GET" && path === "/import/v1/environments")
			return json(executionEnvironments());
		const objectiveRoute = path.match(
			/^\/objectives\/v1\/objective\/([^/]+)\/(.+)$/,
		);
		if (objectiveRoute)
			return handleObjective(
				ctx,
				decodeURIComponent(objectiveRoute[1]),
				objectiveRoute[2],
			);
		const linkedSearch = await searchLinks(ctx, path);
		if (linkedSearch) return linkedSearch;
		if (ctx.method !== "POST") return undefined;
		if (path === "/objectives/search/v1") {
			const body = await ctx.body();
			const paged = body?.pageSize !== undefined || body?.pageToken !== undefined;
			const result = searchObjectives({
				text: typeof body?.text === "string" ? body.text : undefined,
				status: body?.status === "ARCHIVED" ? "ARCHIVED" : undefined,
				pageSize: typeof body?.pageSize === "number" ? body.pageSize : undefined,
				pageToken: typeof body?.pageToken === "string" ? body.pageToken : undefined,
			});
			return json({
				searchLimitHit: result.total > 200,
				objectiveRids: result.values.map((objective) => objective.rid),
				...(paged ? { nextPageToken: result.nextPageToken } : {}),
			});
		}
		if (path === "/objectives/v1/objective/metadata") {
			const body = await ctx.body();
			const rids: string[] = Array.isArray(body?.objectiveRids)
				? body.objectiveRids
				: [];
			return json({
				objectives: rids
					.map(objectiveByRid)
					.filter((objective) => objective !== undefined)
					.map(objectiveMetadata),
			});
		}
		if (path === "/objectives/v1/create") {
			const body = await ctx.body();
			const parent = body?.parentResource;
			const parentRid =
				typeof parent === "string" ? parent : (parent?.rid ?? parent?.resourceRid);
			if (typeof parentRid !== "string" || !byRid(parentRid))
				return missing("ParentResource");
			const objective = createObjective({
				name: body?.objectiveName ?? "New modeling objective",
				summary: body?.objectiveDescription?.summary,
				description: body?.objectiveDescription?.description,
				parentRid,
			});
			await saveObjectiveEngine();
			await flush();
			return json(objective.rid);
		}
		if (path === "/import/v1/transforms/import") {
			const body = await ctx.body();
			if (!isDataset(body?.inputDatasetRid)) return missing("Dataset");
			if (
				!branchesOf(body.inputDatasetRid).some(
					(branch) => branch.id === body.inputDatasetBranch,
				)
			)
				return missing("Branch");
			const inputResource = byRid(body.inputDatasetRid);
			const outputName =
				typeof body.outputDatasetName === "string" && body.outputDatasetName
					? body.outputDatasetName
					: `Imported ${inputResource?.name ?? "model"}`;
			const metadata = JSON.stringify({
				importFunctionLocator: body.importFunctionLocator ?? null,
				inputDatasetRid: body.inputDatasetRid,
				inputDatasetBranch: body.inputDatasetBranch,
				transformParams: body.transformParams ?? {},
				transformProfiles: body.transformProfiles ?? [],
			});
			const { datasetRid: outputDatasetRid } = createDataset(
				outputName,
				inputResource?.parent ?? null,
				"model_metadata.json",
				metadata,
			);
			return json({ outputDatasetRid });
		}
		const metadataMatch = path.match(
			/^\/import\/v1\/dataset\/([^/]+)\/transaction\/([^/]+)\/file\/(.+)$/,
		);
		if (metadataMatch) {
			const datasetRid = decodeURIComponent(metadataMatch[1]);
			const transactionRid = decodeURIComponent(metadataMatch[2]);
			const fileName = decodeURIComponent(metadataMatch[3]);
			if (!isDataset(datasetRid)) return missing("Dataset");
			if (
				!txnsOf(datasetRid).some(
					(transaction) => transaction.rid === transactionRid,
				)
			)
				return missing("Transaction");
			const body = await ctx.body();
			const path = "model_metadata.json";
			const content = JSON.stringify(fileName === path ? body : { ...body, fileName });
			const entry = { path, datasetRid, transactionRid, sizeBytes: Buffer.byteLength(content), content };
			const index = files.findIndex((file) => file.transactionRid === transactionRid && file.path === path);
			if (index < 0) files.push(entry);
			else files[index] = entry;
			return new Response(null, { status: 204 });
		}
		const newMatch = path.match(
			/^\/import\/v1\/parent\/([^/]+)\/file\/([^/]+)$/,
		);
		const existingMatch = path.match(
			/^\/import\/v1\/dataset\/([^/]+)\/branch\/([^/]+)\/file\/([^/]+)$/,
		);
		if (!newMatch && !existingMatch) return undefined;
		const parentRid = newMatch ? decodeURIComponent(newMatch[1]) : undefined;
		const parent = parentRid ? byRid(parentRid) : undefined;
		if (
			newMatch &&
			(!parent || !["compass-folder", "compass-project"].includes(parent.type))
		)
			return missing("ParentResource");
		const datasetRid = existingMatch
			? decodeURIComponent(existingMatch[1])
			: `ri.foundry.main.dataset.${crypto.randomUUID()}`;
		const branchId = existingMatch
			? decodeURIComponent(existingMatch[2])
			: "master";
		if (existingMatch && !isDataset(datasetRid)) return missing("Dataset");
		if (
			existingMatch &&
			!branchesOf(datasetRid).some((branch) => branch.id === branchId)
		)
			return missing("Branch");
		const fileName = decodeURIComponent(
			newMatch?.[2] ?? existingMatch?.[3] ?? "",
		);
		const bytes = new Uint8Array(await ctx.req.arrayBuffer());
		const createdAt = new Date().toISOString();
		const transactionRid = `ri.foundry-catalog.main.transaction.${crypto.randomUUID()}`;
		if (newMatch) {
			resources.push({
				rid: datasetRid,
				name: fileName,
				type: "dataset",
				parent: parentRid ?? null,
				createdBy: me.id,
				createdAt,
				updatedAt: createdAt,
			});
			branches.push({
				id: branchId,
				rid: `ri.foundry-catalog.main.branch.${crypto.randomUUID()}`,
				datasetRid,
				parentBranchId: null,
				createdAt,
			});
		}
		transactions.push({
			rid: transactionRid,
			datasetRid,
			branchId,
			status: "COMMITTED",
			type: "SNAPSHOT",
			startedAt: createdAt,
			closedAt: createdAt,
		});
		notifyTransactionCommit(datasetRid);
		files.push({
			path: fileName,
			datasetRid,
			transactionRid,
			sizeBytes: bytes.byteLength,
			...fileBody(bytes),
		});
		const resource = byRid(datasetRid);
		if (resource) resource.updatedAt = createdAt;
		return json({ datasetRid, transactionRid });
	},
} satisfies Service;
