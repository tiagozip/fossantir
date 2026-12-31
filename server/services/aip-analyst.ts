import { demoData } from "../lib/demo-data";
import { pg } from "../db";
import {
	type AnalystStep,
	runAnalysisStep,
} from "../lib/analyst-runner";
import { currentUser } from "../lib/current-user";
import { catalog, findModel } from "../lib/llm-providers";
import {
	byRid,
	now,
	principals,
	type Resource,
	resources,
	scheduleFlush,
} from "../lib/store";
import { type Ctx, json, type Service } from "../router";

type Content = Record<string, any>;
type Version = {
	rid: string;
	version: number;
	content: Content | null;
	createdBy: string;
	createdAt: string;
};

const analyses = new Map<string, Version[]>();
for (const row of (await pg`select * from aip_analyst_versions order by rid, version`) as {
	rid: string;
	version: number;
	content: Content | null;
	created_by: string;
	created_at: Date;
}[]) {
	const versions = analyses.get(row.rid) ?? [];
	versions.push({
		rid: row.rid,
		version: row.version,
		content: row.content,
		createdBy: row.created_by,
		createdAt: row.created_at.toISOString(),
	});
	analyses.set(row.rid, versions);
}

const prefix = "/aip-analyst/api";
const HOME_FOLDER_RID = "ri.compass.main.folder.home";
const PAGE_SIZE = 20;
export const ANALYSES_FOLDER_NAME = "AIP Analyses";

if (
	byRid(HOME_FOLDER_RID) &&
	!resources.some(
		(r) => r.parent === HOME_FOLDER_RID && r.name === ANALYSES_FOLDER_NAME,
	)
) {
	const stamp = now();
	resources.push({
		rid: "ri.compass.main.folder.aip-analyses",
		name: ANALYSES_FOLDER_NAME,
		type: "compass-folder",
		parent: HOME_FOLDER_RID,
		createdBy: byRid(HOME_FOLDER_RID)?.createdBy ?? "system",
		createdAt: stamp,
		updatedAt: stamp,
	});
	scheduleFlush();
}
export const ENROLLMENT_RID = "ri.multipass..enrollment.0000";
export const EVERYONE_GROUP_ID = "cddb1cdc-0eff-4dda-a2ff-80c7b405ac00";
const SEED_GROUP_SKILLS: Record<string, { skillRid: string; enabled: boolean }[]> =
	{
		[EVERYONE_GROUP_ID]: [
			{
				skillRid: "ri.aip-agents.main.skill.flights-ops-briefing",
				enabled: true,
			},
		],
	};

type GroupSkillEntry = { target: { skill: { skillRid: string } }; enabled: boolean };

const skillEntry = (input: unknown): GroupSkillEntry | null => {
	if (typeof input === "string")
		return { target: { skill: { skillRid: input } }, enabled: true };
	if (typeof input !== "object" || input === null) return null;
	const value = input as Content;
	const skillRid =
		value.target?.skill?.skillRid ?? value.skillRid ?? value.rid ?? null;
	if (typeof skillRid !== "string") return null;
	return {
		target: { skill: { skillRid } },
		enabled: value.enabled ?? value.enabledForModel ?? true,
	};
};

const groupSkillEntries = (stored: unknown): GroupSkillEntry[] =>
	(Array.isArray(stored) ? stored : [])
		.map(skillEntry)
		.filter((entry): entry is GroupSkillEntry => entry !== null);

const fail = (status: number, errorCode: string, errorName: string) =>
	json({ errorCode, errorName }, { status });
const missing = () =>
	fail(404, "NOT_FOUND", "AipAnalystAnalysisService:AnalysisNotFound");

const view = (version: Version) => ({
	analysisRid: version.rid,
	analysisVersion: version.version,
	analysisContent: version.content,
	createdBy: version.createdBy,
	createdAt: version.createdAt,
});

const isFolder = (resource: Resource | undefined) =>
	resource?.type === "compass-folder" || resource?.type === "compass-project";

const budgetTypenames = {
	openAiThinkingBudget: "AipAnalystOpenAiThinkingBudget",
	geminiThinkingBudget: "AipAnalystGeminiThinkingBudget",
	anthropicThinkingBudget: "AipAnalystAnthropicThinkingBudget",
} as const;
const presetFields = {
	openAiThinkingBudget: ["AipAnalystOpenAiThinkingPreset", "openAiPreset"],
	geminiThinkingBudget: ["AipAnalystGeminiThinkingPreset", "geminiPreset"],
	anthropicThinkingBudget: [
		"AipAnalystAnthropicThinkingPreset",
		"anthropicPreset",
	],
} as const;

const thinkingView = (thinking: Content | undefined) => {
	const budget = thinking?.thinkingBudget;
	const kind = budget?.type as keyof typeof budgetTypenames | undefined;
	const inner = kind ? budget[kind] : undefined;
	if (!kind || !inner) return null;
	const [presetType, presetKey] = presetFields[kind];
	const value =
		inner.type === "preset"
			? {
					__typename: presetType,
					[presetKey]: inner.preset?.preset,
					preset: inner.preset?.preset,
				}
			: inner.type === "custom"
				? {
						__typename: "AipAnalystThinkingBudgetCustom",
						thinkingBudget:
							inner.custom?.thinkingBudget ?? inner.thinkingBudget,
					}
				: inner.type === "disabled"
					? { __typename: "AipAnalystThinkingBudgetDisabled" }
					: { __typename: "AipAnalystThinkingBudgetAuto" };
	return {
		thinkingBudget: {
			__typename: budgetTypenames[kind],
			budget: value,
		},
	};
};

const settingsView = (settings: Content = {}) => {
	const model = settings.modelSettings ?? {};
	const config = model.modelConfig;
	return {
		contextItemDefaults: {
			objectSetToolSemanticSearchThreshold:
				settings.contextItemDefaults?.objectSetToolSemanticSearchThreshold ??
				null,
		},
		defaultCollapseTools: settings.defaultCollapseTools ?? null,
		modelSettings: {
			languageModelRid: model.modelRid ?? "ri.dummy..dummy.dummy",
			modelCategory: model.modelCategory ?? null,
			modelConfig:
				config?.type === "registeredModelConfig"
					? { __typename: "AipAnalystRegisteredModelConfig" }
					: config
						? {
								__typename: "AipAnalystLmsModelConfig",
								thinking: thinkingView(config.lmsModelConfig?.thinking),
							}
						: null,
		},
		objectTypeGroups: (settings.objectTypeGroupRids ?? []).map(
			(objectTypeGroupRid: string) => ({ objectTypeGroupRid }),
		),
		objectTypeVisibilities: settings.objectTypeVisibilities ?? null,
		objectTypeStatuses: settings.objectTypeStatuses ?? null,
		disableUserRecents: settings.disableUserRecents ?? null,
		disableUserFavorites: settings.disableUserFavorites ?? null,
		disableAnalystResourcesInRecentsAndFavorites:
			settings.disableAnalystResourcesInRecentsAndFavorites ?? null,
		memoriesSettings: settings.memoriesSettings ? { _empty: true } : null,
		ontology: settings.ontologyRid
			? { ontologyRid: settings.ontologyRid }
			: null,
		projects: (settings.compassProjectRids ?? []).map((projectRid: string) => ({
			projectRid,
		})),
		enabledTools: settings.enabledTools?.toolNames
			? {
					__typename: "AipAnalystToolNames",
					toolNames: settings.enabledTools.toolNames,
				}
			: null,
	};
};

const tabView = (tab: Content) => ({
	tabId: tab.tabId,
	tabTitle: tab.tabTitle,
	truncatedContextItemIds: tab.truncatedContextItemIds ?? [],
	collapsedContextItemIds: tab.collapsedContextItemIds ?? [],
	inputContextItemIds: tab.inputContextItemIds ?? [],
	createdAtTime: tab.createdAtTime,
	updatedAtTime: tab.updatedAtTime,
	contextItems: (tab.contextItems ?? [])
		.filter((item: Content) => item.contextItem?.frontendContextItem)
		.map((item: Content) => ({
			contextItemId: item.contextItemId,
			contextItem: {
				__typename: "AipAnalystFrontendContextItem",
				content: item.contextItem.frontendContextItem.content,
			},
		})),
});

const user = (userId = currentUser().id) => {
	const principal = principals.find((item) => item.id === userId);
	return {
		__typename: "User",
		displayName: principal?.displayName ?? currentUser().displayName,
		_id: `User:${userId}`,
	};
};

export const analysisVersionView = (rid: string, number?: number) => {
	const versions = analyses.get(rid);
	const version = versions?.[number ?? (versions?.length ?? 0) - 1];
	if (!version) return null;
	const content = version.content?.analystAnalysisContentV1;
	return {
		__typename: "AipAnalystAnalysisVersion",
		version: version.version,
		_id: `AipAnalystAnalysisVersion:${rid}:${version.version}`,
		content: {
			__typename: "AipAnalystAnalysisContent",
			activeTabId: content?.activeTabId ?? null,
			settings: settingsView(content?.settings),
			tabs: (content?.tabs ?? []).map(tabView),
		},
	};
};

export const analysisVersionsPage = (
	rid: string,
	pageToken: unknown,
	pageSize: unknown,
) => {
	const versions = [...(analyses.get(rid) ?? [])].reverse();
	const offset = Math.max(0, Number(pageToken) || 0);
	const size = Math.min(100, Math.max(1, Number(pageSize) || PAGE_SIZE));
	return {
		__typename: "AipAnalystAnalysisVersionHistoryPage",
		versions: versions.slice(offset, offset + size).map((version) => ({
			__typename: "AipAnalystAnalysisVersionEntry",
			version: version.version,
			created: { time: version.createdAt, user: user(version.createdBy) },
		})),
		nextPageToken:
			offset + size < versions.length ? String(offset + size) : null,
	};
};

const stepsOf = (rid: string): AnalystStep[] => {
	const versions = analyses.get(rid);
	return versions?.at(-1)?.content?.queryRunner?.steps ?? [];
};

const pathTo = (steps: AnalystStep[], stepId: string | null | undefined) => {
	if (!stepId) return steps;
	const byId = new Map(steps.map((step) => [step.stepId, step]));
	const chain: AnalystStep[] = [];
	for (
		let current = byId.get(stepId);
		current;
		current = current.parentStepId ? byId.get(current.parentStepId) : undefined
	)
		chain.unshift(current);
	return chain;
};

const appendVersion = async (rid: string, content: Content) => {
	const versions = analyses.get(rid) as Version[];
	const entry: Version = {
		rid,
		version: versions.length,
		content,
		createdBy: currentUser().id,
		createdAt: now(),
	};
	versions.push(entry);
	try {
		await pg`insert into aip_analyst_versions (rid, version, content, created_by, created_at)
			values (${entry.rid}, ${entry.version}, ${pg.json(entry.content as object)}, ${entry.createdBy}, ${entry.createdAt})`;
	} catch (error) {
		versions.pop();
		throw error;
	}
	const resource = byRid(rid);
	if (resource) {
		resource.updatedAt = entry.createdAt;
		scheduleFlush();
	}
	return entry.version;
};

const stepView = (step: AnalystStep) => ({ ...step });

const groupSkillsRoute =
	/^\/group-skills\/([^/]+)\/(groups\/skills(?:\/set)?|groups\/list|groups\/metadata|skills\/groups)$/;

export default {
	name: "aip-analyst",
	prefix,
	async handle(ctx: Ctx) {
		const path = ctx.path.slice(prefix.length);

		if (ctx.method === "POST" && path === "/analysis/create") {
			const body = await ctx.body();
			const name =
				typeof body?.analysisName === "string" ? body.analysisName.trim() : "";
			if (!name)
				return fail(
					400,
					"INVALID_ARGUMENT",
					"AipAnalystAnalysisService:InvalidName",
				);
			const folderRid = body.folderRid ?? HOME_FOLDER_RID;
			if (!isFolder(byRid(folderRid)))
				return fail(
					404,
					"NOT_FOUND",
					"AipAnalystAnalysisService:FolderNotFound",
				);
			const rid = `ri.aip-analyst..analysis.${crypto.randomUUID()}`;
			const stamp = now();
			const actorId = currentUser().id;
			await pg`insert into aip_analyst_versions (rid, version, content, created_by)
				values (${rid}, 0, null, ${actorId})`;
			analyses.set(rid, [
				{
					rid,
					version: 0,
					content: null,
					createdBy: actorId,
					createdAt: stamp,
				},
			]);
			resources.push({
				rid,
				name,
				type: "aip-analyst-analysis",
				parent: folderRid,
				createdBy: actorId,
				createdAt: stamp,
				updatedAt: stamp,
			});
			scheduleFlush();
			return json({ analysisRid: rid });
		}

		if (ctx.method === "POST" && path === "/analysis/update") {
			const body = await ctx.body();
			const versions = analyses.get(body?.analysisRid);
			if (!versions) return missing();
			if (body.expectedLatestVersion !== versions.length - 1)
				return fail(
					409,
					"CONFLICT",
					"AipAnalystAnalysisService:VersionConflict",
				);
			const entry: Version = {
				rid: body.analysisRid,
				version: versions.length,
				content: body.analysisContent
					? {
							...(versions.at(-1)?.content?.queryRunner
								? { queryRunner: versions.at(-1)?.content?.queryRunner }
								: {}),
							...body.analysisContent,
						}
					: null,
				createdBy: currentUser().id,
				createdAt: now(),
			};
			versions.push(entry);
			try {
				await pg`insert into aip_analyst_versions (rid, version, content, created_by, created_at)
					values (${entry.rid}, ${entry.version}, ${pg.json(entry.content as object)}, ${entry.createdBy}, ${entry.createdAt})`;
			} catch (error) {
				versions.pop();
				throw error;
			}
			const resource = byRid(entry.rid);
			if (resource) {
				resource.updatedAt = entry.createdAt;
				scheduleFlush();
			}
			return json({ analysisVersion: entry.version });
		}

		const read = path.match(/^\/analysis\/get-latest\/(.+)$/);
		const versioned = path.match(/^\/analysis\/get\/([^/]+)\/([^/]+)$/);
		if (ctx.method === "GET" && versioned) {
			const decoded = (() => {
				try {
					return versioned.slice(1).map(decodeURIComponent);
				} catch {
					return undefined;
				}
			})();
			if (!decoded) return missing();
			const [rid, value] = decoded;
			const version = Number(value);
			if (!/^\d+$/.test(value) || version > 2147483647) return missing();
			const [entry] = await pg`select content, created_by, created_at
				from aip_analyst_versions where rid = ${rid} and version = ${version}`;
			return entry
				? json(view({
						rid,
						version,
						content: entry.content,
						createdBy: entry.created_by,
						createdAt: new Date(entry.created_at).toISOString(),
					}))
				: missing();
		}
		if (ctx.method === "GET" && read) {
			const version = analyses.get(decodeURIComponent(read[1]))?.at(-1);
			return version ? json(view(version)) : missing();
		}

		if (ctx.method === "POST" && path === "/analysis/version-history") {
			const body = await ctx.body();
			if (!analyses.has(body?.analysisRid)) return missing();
			const versions = [
				...(analyses.get(body.analysisRid) as Version[]),
			].reverse();
			const offset = Math.max(0, Number(body.pageToken) || 0);
			const size = Math.min(
				100,
				Math.max(1, Number(body.pageSize) || PAGE_SIZE),
			);
			return json({
				values: versions.slice(offset, offset + size).map(view),
				nextPageToken:
					offset + size < versions.length ? String(offset + size) : null,
			});
		}

		if (ctx.method === "POST" && path === "/analysis/runner/ask") {
			const body = await ctx.body();
			const rid = body?.analysisRid;
			if (!analyses.has(rid)) return missing();
			const question =
				typeof body.question === "string" ? body.question.trim() : "";
			if (!question)
				return fail(
					400,
					"INVALID_ARGUMENT",
					"AipAnalystAnalysisService:InvalidQuestion",
				);
			const model = body.modelApiName
				? findModel(body.modelApiName)
				: catalog()[0];
			if (!model)
				return fail(
					400,
					"INVALID_ARGUMENT",
					"AipAnalystAnalysisService:NoLanguageModel",
				);
			const steps = stepsOf(rid);
			const parent = body.fromStepId
				? steps.find((step) => step.stepId === body.fromStepId)
				: steps.at(-1);
			if (body.fromStepId && !parent)
				return fail(404, "NOT_FOUND", "AipAnalystAnalysisService:StepNotFound");
			const branches = parent
				? steps.some((step) => step.parentStepId === parent.stepId)
				: steps.some((step) => step.parentStepId === null);
			const step = await runAnalysisStep({
				model,
				question,
				datasetRids: body.datasetRids,
				history: pathTo(steps, parent?.stepId),
				parentStepId: parent?.stepId ?? null,
				branchId:
					branches || !parent ? crypto.randomUUID() : parent.branchId,
			});
			const latest = analyses.get(rid)?.at(-1)?.content;
			await appendVersion(rid, {
				...(latest ?? {}),
				queryRunner: { steps: [...steps, step] },
			});
			return json({ step: stepView(step) });
		}

		const stepsRoute = path.match(/^\/analysis\/runner\/steps\/(.+)$/);
		if (ctx.method === "GET" && stepsRoute) {
			const rid = decodeURIComponent(stepsRoute[1]);
			if (!analyses.has(rid)) return missing();
			return json({
				steps: pathTo(stepsOf(rid), ctx.url.searchParams.get("stepId")).map(
					stepView,
				),
			});
		}

		const groups = path.match(groupSkillsRoute);
		if (ctx.method !== "POST" || !groups) return;
		const body = await ctx.body();
		const enrollment = decodeURIComponent(groups[1]);
		if (groups[2] === "groups/skills/set") {
			if (!currentUser().isAdmin) return fail(403, "PERMISSION_DENIED", "Default:PermissionDenied");
			const entries = Object.entries(body?.groupSkills ?? {}).filter(([, v]) =>
				Array.isArray(v),
			);
			await pg.begin(async (tx) => {
				for (const [groupId, skills] of entries) {
					const normalized = groupSkillEntries(skills);
					await tx`insert into aip_analyst_group_skills (enrollment, group_id, skills)
						values (${enrollment}, ${groupId}, ${tx.json(normalized as object)})
						on conflict (enrollment, group_id) do update set skills = excluded.skills`;
				}
			});
			return new Response(null, { status: 204 });
		}
		if (groups[2] === "groups/skills") {
			const ids: string[] = body?.groupIds ?? [];
			const rows = ids.length
				? await pg`select group_id, skills from aip_analyst_group_skills
					where enrollment = ${enrollment} and group_id in ${pg(ids)}`
				: [];
			const stored = new Map(
				rows.map((row: { group_id: string; skills: unknown[] }) => [
					row.group_id,
					row.skills,
				]),
			);
			const defaults =
				enrollment === ENROLLMENT_RID && demoData() ? SEED_GROUP_SKILLS : {};
			return json({
				groupSkills: Object.fromEntries(
					ids.map((id) => [
						id,
						groupSkillEntries(stored.get(id) ?? defaults[id] ?? []),
					]),
				),
			});
		}
		const rows = await pg`select group_id, skills from aip_analyst_group_skills where enrollment = ${enrollment}`;
		const stored = new Map(rows.map((row: { group_id: string; skills: unknown[] }) => [row.group_id, groupSkillEntries(row.skills)]));
		if (enrollment === ENROLLMENT_RID && demoData())
			for (const [groupId, skills] of Object.entries(SEED_GROUP_SKILLS))
				if (!stored.has(groupId)) stored.set(groupId, groupSkillEntries(skills));
		if (groups[2] === "groups/list") {
			const ids = [...stored.keys()].sort();
			const offset = Number(body?.pageToken ?? 0) || 0;
			const limit = Math.max(1, Math.min(100, Number(body?.pageSize ?? 20) || 20));
			return json({ values: ids.slice(offset, offset + limit).map((groupId) => ({ groupId })), nextPageToken: offset + limit < ids.length ? String(offset + limit) : null });
		}
		if (groups[2] === "groups/metadata") {
			const ids: string[] = body?.groupIds ?? [...stored.keys()];
			return json({ groupMetadata: Object.fromEntries(ids.filter((id) => stored.has(id)).map((groupId) => [groupId, { groupId, skillCount: stored.get(groupId)?.length ?? 0 }])) });
		}
		const ids: string[] = body?.skillRids ?? body?.skills ?? [];
		return json({ groupsForSkills: Object.fromEntries(ids.map((rid) => [rid, [...stored.entries()].filter(([, skills]) => skills.some((entry) => entry.target.skill.skillRid === rid)).map(([groupId]) => groupId)])) });
	},
} satisfies Service;
