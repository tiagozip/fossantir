import { kvGet, kvWriter } from "../db";
import { currentUser } from "../lib/current-user";
import { byRid, resources } from "../lib/store";
import { type Ctx, json, type Service } from "../router";

type Version = {
	__typename: string;
	_id: string;
	id: string;
	content: string;
	sequenceId: number;
	displayName: string;
	created: { time: string };
	executionConfig: { options: unknown[] };
};
type Staging = { __typename: string; content: string; lastUpdated: string };
type BranchState = {
	name?: string;
	versions: Version[];
	stagingByUser?: Record<string, Staging>;
};
type Worksheet = {
	rid: string;
	name: string;
	ownerId?: string;
	createdBy?: string;
	folderRid?: string;
	versions: Version[];
	staging?: Staging;
	stagingByUser?: Record<string, Staging>;
	branches?: Record<string, BranchState>;
};
const DEFAULT_BRANCH = "DEFAULT";
const normalizeBranch = (branch: unknown): string => {
	if (typeof branch === "string" && branch.trim()) return branch.trim();
	if (branch && typeof branch === "object") {
		const record = branch as {
			branchRid?: string;
			id?: string;
			type?: string;
		};
		if (record.type === "default") return DEFAULT_BRANCH;
		if (typeof record.branchRid === "string" && record.branchRid.trim())
			return record.branchRid.trim();
		if (typeof record.id === "string" && record.id.trim())
			return record.id.trim();
	}
	return DEFAULT_BRANCH;
};
const worksheets = new Map<string, Worksheet>(
	(await kvGet<Array<[string, Worksheet]>>("sql-studio", "worksheets")) ?? [],
);
const persist = kvWriter("sql-studio", "worksheets", () => [...worksheets]);
let pending: Promise<unknown> = Promise.resolve();
const creatorIdOf = (value: Worksheet) =>
	value.createdBy ?? value.ownerId ?? currentUser().id;
const isOwnedScratch = (value: Worksheet, userId = currentUser().id) =>
	!value.folderRid && (value.ownerId ?? value.createdBy ?? userId) === userId;
const branchStateOf = (
	value: Worksheet,
	branchKey: string,
	create = false,
): BranchState => {
	if (branchKey === DEFAULT_BRANCH) {
		return {
			name: value.name,
			versions: value.versions,
			stagingByUser: value.stagingByUser,
		};
	}
	const branches = value.branches;
	if (branches && Object.hasOwn(branches, branchKey)) return branches[branchKey];
	const state: BranchState = {
		name: value.name,
		versions: structuredClone(value.versions),
		stagingByUser: {},
	};
	if (create) value.branches = { ...branches, [branchKey]: state };
	return state;
};
const registerResource = (value: Worksheet) => {
	if (!value.folderRid) return;
	const existing = byRid(value.rid);
	if (existing) {
		existing.name = value.name;
		existing.parent = value.folderRid;
		existing.updatedAt = new Date().toISOString();
		return;
	}
	resources.push({
		rid: value.rid,
		name: value.name,
		type: "sql-worksheet",
		parent: value.folderRid,
		createdBy: creatorIdOf(value),
		createdAt: value.versions[0]?.created.time ?? new Date().toISOString(),
		updatedAt: new Date().toISOString(),
	});
};
for (const value of worksheets.values()) registerResource(value);
const save = (value: Worksheet, branch = DEFAULT_BRANCH) => {
	registerResource(value);
	worksheets.set(value.rid, value);
	pending = persist();
	return worksheet(value, undefined, branch);
};
const version = (
	rid: string,
	content: string,
	sequenceId: number,
): Version => ({
	__typename: "SqlWorksheetVersion",
	_id: `${rid}:${sequenceId}`,
	id: String(sequenceId),
	content,
	sequenceId,
	displayName: `Version ${sequenceId}`,
	created: { time: new Date().toISOString() },
	executionConfig: { options: [] },
});
const worksheet = (
	value: Worksheet,
	versionId?: string,
	branch: unknown = DEFAULT_BRANCH,
) => {
	const branchKey = normalizeBranch(branch);
	const state = branchStateOf(value, branchKey);
	const versions = state.versions;
	const latest = versions.at(-1);
	const userId = currentUser().id;
	const staging =
		state.stagingByUser?.[userId] ??
		(branchKey === DEFAULT_BRANCH ? value.staging : undefined) ??
		null;
	const activeName = state.name ?? value.name;
	const folder = value.folderRid ? byRid(value.folderRid) : undefined;
	const ancestors = [];
	let parent = folder;
	while (parent) {
		ancestors.unshift({
			__typename: "ResourceMetadata",
			_id: `metadata:${parent.rid}`,
			rid: parent.rid,
			name: parent.name,
			openUrl: `/workspace/compass/view/${parent.rid}`,
			permissions: { canOpenLink: true },
		});
		parent = parent.parent ? byRid(parent.parent) : undefined;
	}
	const metadata = folder
		? {
				__typename: "ResourceMetadata",
				_id: `metadata:${value.rid}`,
				rid: value.rid,
				name: value.name,
				resourceType: "SQL_WORKSHEET",
				type: {
					__typename: "ResourceTypeMetadata",
					service: "foundry-sql-server",
					type: "worksheet",
					name: "SQL worksheet",
					iconName: "sql-file",
				},
				permissions: { canOpenLink: true, canEditMetadata: true },
				openUrl: `/workspace/sql-studio/${value.rid}`,
				parent: {
					__typename: "ResourceMetadata",
					_id: `metadata:${folder.rid}`,
					rid: folder.rid,
					name: folder.name,
				},
				ancestors,
				path: `${ancestors.map((parent) => parent.name).join("/")}/${value.name}`,
				statusInfo: { __typename: "ResourceStatusInfo_Active" },
				trashedStatus: "NOT_TRASHED",
				projectRid:
					folder.type === "compass-project" ? folder.rid : folder.parent,
				createdBy: { id: creatorIdOf(value) },
				resource: {
					__typename: "SqlWorksheet",
					_id: value.rid,
					rid: value.rid,
				},
			}
		: null;
	return {
		__typename: "SqlWorksheet",
		_id: value.rid,
		rid: value.rid,
		scratchMetadataV2: folder
			? null
			: { __typename: "SqlScratchWorksheetMetadata", name: activeName },
		metadata,
		latestVersionV2: latest,
		versionV2: versions.find((v) => v.id === versionId) ?? latest,
		userStagingV2: staging,
		versionsV2: { values: [...versions].reverse(), nextPageToken: null },
		ontologyStoredProcedure: null,
		storedProcedures: { values: [], nextPageToken: null },
	};
};

export const getSqlWorksheet = (rid: string, branch?: unknown) => {
	const value = worksheets.get(rid);
	if (!value) return undefined;
	if (!value.folderRid && !isOwnedScratch(value)) return undefined;
	return worksheet(value, undefined, branch);
};

export const resolveSqlStudio = (
	name: string | undefined,
	variables: unknown,
) => {
	const args = (variables ?? {}) as {
		pageToken?: string;
		pageSize?: number;
		name: string;
		newName?: string;
		content: string;
		location?: { scratch?: boolean; folderRid?: string };
		worksheetRid: string;
		folderRid?: string;
		versionId?: string;
		branch?: unknown;
	};
	const branchKey = normalizeBranch(args.branch);
	const userId = currentUser().id;
	if (name === "SqlWorksheetSelectScratchWorksheetQuery") {
		const values = [...worksheets.values()].filter((value) =>
			isOwnedScratch(value, userId),
		);
		const offset = Math.max(0, Number(args.pageToken) || 0);
		const size = Math.max(1, Math.min(100, Number(args.pageSize) || 50));
		return {
			sqlScratchWorksheetsV2: {
				values: values
					.slice(offset, offset + size)
					.map((value) => worksheet(value, undefined, branchKey)),
				nextPageToken:
					offset + size < values.length ? String(offset + size) : null,
			},
		};
	}
	if (name === "SqlWorksheetSelectWorksheetQuery")
		return {
			recents: [...worksheets.values()]
				.filter((value) => value.folderRid)
				.map((value) => {
					const projected = worksheet(value, undefined, branchKey);
					return {
						recent: { ...projected.metadata, resource: projected },
					};
				}),
		};
	if (name === "UseSqlEndpointReservedKeywordsQuery")
		return {
			sqlExecutionMetadata: {
				_id: "sql-metadata",
				ossInfo: { _id: "oss-info", reservedKeywords: [] },
				sqlServerInfo: { _id: "sql-info", reservedKeywords: [] },
			},
		};
	if (
		name === "CreateSqlWorksheetMutation" ||
		(name === "SaveSqlWorksheetMutation" && args.location)
	) {
		const rid = `ri.foundry-sql-server.main.worksheet.${crypto.randomUUID()}`;
		const initialVersions = [version(rid, args.content, 1)];
		const value: Worksheet = {
			rid,
			name: args.name,
			ownerId: args.location?.folderRid ? undefined : userId,
			createdBy: userId,
			folderRid: args.location?.folderRid,
			versions: initialVersions,
			stagingByUser: {},
			branches:
				branchKey === DEFAULT_BRANCH
					? undefined
					: {
							[branchKey]: {
								name: args.name,
								versions: structuredClone(initialVersions),
								stagingByUser: {},
							},
						},
		};
		return { createSqlWorksheetV2: save(value, branchKey) };
	}
	const value = worksheets.get(args.worksheetRid);
	if (!value) return undefined;
	if (!value.folderRid && !isOwnedScratch(value, userId)) return undefined;
	if (
		name === "SqlStudioWorksheetQuery" ||
		name === "SqlWorksheetVersionsQuery" ||
		name === "StoredProcedureButtonQuery" ||
		name === "PublishSqlFunctionButtonQuery"
	)
		return { sqlWorksheet: worksheet(value, args.versionId, branchKey) };
	if (
		name === "RenamePrivateWorksheetMutation" ||
		name === "UpdateSqlWorksheetNameMutation"
	) {
		const nextName = args.newName ?? args.name;
		if (branchKey === DEFAULT_BRANCH) value.name = nextName;
		else branchStateOf(value, branchKey, true).name = nextName;
		return { updateScratchSqlWorksheetV2: save(value, branchKey) };
	}
	if (name === "RenameCompassWorksheetMutation") {
		value.name = args.newName ?? args.name;
		return {
			renameResource: {
				error: null,
				resource: save(value, branchKey).metadata,
			},
		};
	}
	if (name === "WorksheetUtilsMarkRecentMutation")
		return { view: { __typename: "SqlWorksheet" } };
	if (name === "WorksheetUpdateMutation") {
		const nextStaging: Staging = {
			__typename: "SqlWorksheetStagingContent",
			content: args.content,
			lastUpdated: new Date().toISOString(),
		};
		if (branchKey === DEFAULT_BRANCH) {
			value.stagingByUser ??= {};
			value.stagingByUser[userId] = nextStaging;
		} else {
			const state = branchStateOf(value, branchKey, true);
			state.stagingByUser ??= {};
			state.stagingByUser[userId] = nextStaging;
		}
		return { updateSqlWorksheetStagingContentV2: save(value, branchKey) };
	}
	if (name === "CommitSqlWorksheetMutation") {
		if (branchKey === DEFAULT_BRANCH) {
			const staged = value.stagingByUser?.[userId] ?? value.staging;
			value.versions.push(
				version(
					value.rid,
					staged?.content ?? value.versions.at(-1)?.content ?? "",
					value.versions.length + 1,
				),
			);
			if (value.stagingByUser) delete value.stagingByUser[userId];
			value.staging = undefined;
		} else {
			const state = branchStateOf(value, branchKey, true);
			const staged = state.stagingByUser?.[userId];
			state.versions.push(
				version(
					value.rid,
					staged?.content ?? state.versions.at(-1)?.content ?? "",
					state.versions.length + 1,
				),
			);
			if (state.stagingByUser) delete state.stagingByUser[userId];
		}
		return { commitSqlWorksheetStagingContentV2: save(value, branchKey) };
	}
	if (name === "SaveSqlWorksheetMutation") {
		value.folderRid = args.folderRid;
		value.ownerId = undefined;
		value.name = args.name;
		return { saveScratchSqlWorksheetV2: save(value, branchKey) };
	}
	return undefined;
};

const prefix = "/foundry-sql-server/api/worksheets";
const missingWorksheet = () => json({ errorName: "SqlWorksheet:WorksheetNotFound" }, 404);
const invalidWorksheetRequest = () => json({ errorName: "SqlWorksheet:InvalidRequest" }, 400);
const accessible = (rid: string) => {
	const value = worksheets.get(rid);
	return value && (value.folderRid || isOwnedScratch(value)) ? value : undefined;
};
const page = <T>(values: T[], token?: string | null) => {
	const offset = Math.max(0, Math.floor(Number(token) || 0));
	return {
		values: values.slice(offset, offset + 50),
		nextPageToken: offset + 50 < values.length ? String(offset + 50) : null,
	};
};
type WorksheetRequest = {
	worksheetRid?: string;
	name?: string;
	content?: string;
	folderRid?: string;
	location?: { scratch?: boolean; folderRid?: string };
	branchRid?: string;
	branch?: unknown;
	version?: string;
	versionId?: string;
	expectedVersionId?: string;
	pageToken?: string;
	includeStaging?: boolean;
};
const refVersion = (ref: WorksheetRequest) => ref.version ?? ref.versionId;
const project = (value: Worksheet, ref: WorksheetRequest) => {
	const branch = normalizeBranch(ref.branchRid ?? ref.branch);
	const { userStagingV2, ...result } = worksheet(value, refVersion(ref), branch);
	return { ...result, name: branchStateOf(value, branch).name ?? value.name, userStagingV2: ref.includeStaging ? userStagingV2 : null };
};

const worksheetHandler = async ({ path, method, url, body }: Ctx) => {
		const endpoint = path.slice(prefix.length);
		const query = url.searchParams;
		const queryBranch = normalizeBranch(query.get("branchRid"));
		if (method === "GET" && endpoint === "/scratch") {
			const scratch = [...worksheets.values()].filter((value) => isOwnedScratch(value));
			return json(page(scratch.map((value) => project(value, { branchRid: queryBranch })), query.get("pageToken")));
		}
		if (method === "DELETE" && endpoint === "/scratch/bulk") {
			for (const rid of query.getAll("worksheetRids")) {
				const existing = worksheets.get(rid);
				if (!existing || !isOwnedScratch(existing)) continue;
				if (queryBranch !== DEFAULT_BRANCH) {
					if (existing.branches?.[queryBranch]) {
						delete existing.branches[queryBranch];
						save(existing);
					}
					continue;
				}
				worksheets.delete(rid);
				pending = persist();
			}
			return json({});
		}
		if (method === "PUT" && (endpoint === "/get/bulk" || endpoint === "/resolve/bulk")) {
			const batch = await body();
			const refs = Array.isArray(batch) ? batch : batch?.worksheetRids ?? batch?.worksheets;
			if (!Array.isArray(refs)) return invalidWorksheetRequest();
			return json(Object.fromEntries(refs.flatMap((item: WorksheetRequest | string) => {
				const ref = typeof item === "string" ? { worksheetRid: item } : item;
				const value = ref?.worksheetRid && accessible(ref.worksheetRid);
				if (!value) return [];
				const projected = project(value, { ...batch, ...ref });
				if (refVersion(ref) && projected.versionV2?.id !== refVersion(ref)) return [];
				return [[value.rid, endpoint === "/resolve/bulk" ? projected.versionV2 : projected]];
			})));
		}
		if (method === "POST" && endpoint === "/create") {
			const args = (await body()) as WorksheetRequest | undefined;
			if (!args || typeof args.name !== "string" || typeof args.content !== "string") return invalidWorksheetRequest();
			const folderRid = args.location?.folderRid ?? args.folderRid;
			return json(resolveSqlStudio("CreateSqlWorksheetMutation", {
				...args, branch: args.branchRid ?? args.branch, location: { folderRid },
			})?.createSqlWorksheetV2);
		}
		if ((method === "POST" && endpoint === "/scratch/save") ||
			(method === "PUT" && ["/update", "/staging/update", "/staging/clear", "/staging/commit"].includes(endpoint))) {
			const args = (await body()) as WorksheetRequest | undefined;
			if (!args || typeof args.worksheetRid !== "string") return invalidWorksheetRequest();
			const value = accessible(args.worksheetRid);
			if (!value) return missingWorksheet();
			const branch = normalizeBranch(args.branchRid ?? args.branch);
			const current = branchStateOf(value, branch);
			const expected = args.expectedVersionId ?? args.versionId;
			if (expected !== undefined && expected !== current.versions.at(-1)?.id) return json({ errorName: "SqlWorksheet:VersionConflict" }, 409);
			if (endpoint === "/scratch/save") {
				const folderRid = args.folderRid ?? args.location?.folderRid;
				if (!isOwnedScratch(value)) return missingWorksheet();
				if (!folderRid || !byRid(folderRid)) return invalidWorksheetRequest();
				return json(resolveSqlStudio("SaveSqlWorksheetMutation", { worksheetRid: value.rid, folderRid, name: args.name ?? value.name, branch })?.saveScratchSqlWorksheetV2);
			}
			if (endpoint === "/staging/update") {
				if (typeof args.content !== "string") return invalidWorksheetRequest();
				return json(resolveSqlStudio("WorksheetUpdateMutation", { ...args, branch })?.updateSqlWorksheetStagingContentV2);
			}
			if (endpoint === "/staging/commit") {
				return json(resolveSqlStudio("CommitSqlWorksheetMutation", { ...args, branch })?.commitSqlWorksheetStagingContentV2);
			}
			if (endpoint === "/staging/clear") {
				if (current.stagingByUser) delete current.stagingByUser[currentUser().id];
				if (branch === DEFAULT_BRANCH) value.staging = undefined;
				return json(save(value, branch));
			}
			if (typeof args.content !== "string" && typeof args.name !== "string") return invalidWorksheetRequest();
			const state = branchStateOf(value, branch, true);
			if (typeof args.content === "string") state.versions.push(version(value.rid, args.content, state.versions.length + 1));
			if (typeof args.name === "string") {
				if (branch === DEFAULT_BRANCH) value.name = args.name;
				else state.name = args.name;
			}
			return json(save(value, branch));
		}
		const match = /^\/([^/]+)(?:\/(history(?:\/ref)?|merge-base))?$/.exec(endpoint);
		if (!match || (match[2] === "history/ref" ? method !== "POST" : method !== "GET")) return undefined;
		const value = accessible(decodeURIComponent(match[1]));
		if (!value) return missingWorksheet();
		const ref: WorksheetRequest = match[2] === "history/ref" ? (await body()) ?? {} : {
			branchRid: queryBranch,
			version: query.get("version") ?? undefined,
			includeStaging: query.get("includeStaging") === "true",
			pageToken: query.get("pageToken") ?? undefined,
		};
		const history = branchStateOf(value, normalizeBranch(ref.branchRid ?? ref.branch)).versions;
		const anchor = refVersion(ref) ? history.findIndex((v) => v.id === refVersion(ref)) : history.length - 1;
		if (anchor < 0) return missingWorksheet();
		if (match[2] === "history" || match[2] === "history/ref") return json(page(history.slice(0, anchor + 1).reverse(), ref.pageToken));
		if (match[2] === "merge-base") {
			const base = history.findIndex((v) => v.id === query.get("baseVersion"));
			if (base < 0) return missingWorksheet();
			return json(history[Math.min(anchor, base)]);
		}
		return json(project(value, ref));
};

export default {
	name: "sql-studio-worksheets",
	prefix,
	async handle(ctx: Ctx) {
		const response = await worksheetHandler(ctx);
		await pending;
		return response;
	},
} satisfies Service;
