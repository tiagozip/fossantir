import { conjureErrorResponse } from "../lib/conjure";
import { authorize, deniedResponse, READ, visibilityFor, WRITE } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { kvGet, kvSet, pg, transaction } from "../db";
import { byRid, me, org, type Resource, resources } from "../lib/store";
import { json, type Service } from "../router";
import { isTrashed, trashedRids } from "./compass";

const PREFIX = "/carbon-server/api";
const forbidden = () => json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, 403);
const workspaceAccess = async (rid: string, operation: string) => {
	const decision = await authorize(rid, operation);
	return decision.allowed ? undefined : deniedResponse(decision);
};
const HOME_WORKSPACE_RID = "ri.carbon.main.workspace.home";
const HOME_FOLDER_RID = "ri.compass.main.folder.home";
const RECENT_LIMIT = 8;
const UNIQUE_VIOLATION = "23505";

type Metadata = {
	displayMetadata: {
		title: string;
		description?: string;
		[key: string]: unknown;
	};
	discoverableModules: unknown[];
	versionMetadata: {
		version: number;
		isMarkedAsPublished: boolean;
		timestamp: string;
		userId: string;
		parentVersion?: number;
		description?: string;
	};
};
type Row = {
	rid: string;
	version: number;
	configuration: Record<string, unknown>;
	metadata: Metadata;
};
type Selector = { type?: string; specificVersion?: number };
type LegacyState = {
	workspaces: [
		string,
		{
			rid: string;
			configuration: Record<string, unknown>;
			metadata: Metadata;
		}[],
	][];
	members: [string, string[]][];
};

const hidden = (rid: string) => {
	const resource = byRid(rid);
	return resource ? isTrashed(resource) : false;
};

type OrganizationState = {
	version: number;
	timestamp: string;
	workspaces: string[];
	displayMetadata?: unknown;
	landingPageConfiguration?: unknown;
};

const defaultOrganizationDisplayMetadata = () => ({
	enableDarkMode: false,
	headerMenuOptions: { coreFoundryLinksSection: { coreFoundryLinks: [] } },
});

const loadOrganization = async (): Promise<OrganizationState> =>
	(await kvGet<OrganizationState>("carbon", "organization")) ?? {
		version: 1,
		timestamp: new Date().toISOString(),
		workspaces: [],
	};

const organizationView = async () => {
	const state = await loadOrganization();
	const known = new Set(
		(await pg`select distinct rid from carbon_workspace_versions`).map(
			(row) => row.rid as string,
		),
	);
	return {
		versionMetadata: {
			version: state.version,
			isMarkedAsPublished: true,
			timestamp: state.timestamp,
			userId: me.id,
		},
		workspaces: state.workspaces.filter(
			(rid) => known.has(rid) && !hidden(rid),
		),
		displayMetadata:
			state.displayMetadata ?? defaultOrganizationDisplayMetadata(),
		...(state.landingPageConfiguration === undefined
			? {}
			: { landingPageConfiguration: state.landingPageConfiguration }),
	};
};

const now = () => new Date().toISOString();

const defaultColumns = () => [
	{ sections: [{ contents: { type: "modules", modules: {} } }] },
	{ sections: [{ contents: { type: "objectTypes", objectTypes: {} } }] },
	{
		sections: [
			{ contents: { type: "savedExplorations", savedExplorations: {} } },
		],
	},
];

const defaultConfiguration = () => ({
	parameters: [],
	homePage: {
		type: "internalHomePage",
		internalHomePage: { columns: defaultColumns() },
	},
	moduleShortcuts: { primary: [], secondary: [] },
});

const withThreeColumns = (configuration: Record<string, unknown>) => {
	const home = configuration.homePage as
		| { type?: string; internalHomePage?: { columns?: unknown[] } }
		| undefined;
	if (home?.type !== "internalHomePage" || !home.internalHomePage)
		return configuration;
	if (home.internalHomePage.columns?.length === 3) return configuration;
	return {
		...configuration,
		homePage: {
			...home,
			internalHomePage: { ...home.internalHomePage, columns: defaultColumns() },
		},
	};
};

const registerWorkspace = (
	rid: string,
	name: string,
	parent: string,
	stamp: string,
) => {
	if (byRid(rid)) return;
	resources.push({
		rid,
		name,
		type: "carbon-workspace",
		parent,
		createdBy: me.id,
		createdAt: stamp,
		updatedAt: stamp,
	});
};

const importLegacyState = async () => {
	const legacy = await kvGet<LegacyState>("carbon", "state");
	if (!legacy) return;
	await pg.begin(async (tx) => {
		for (const [rid, versions] of legacy.workspaces)
			for (const workspace of versions)
				await tx`insert into carbon_workspace_versions (rid, version, is_published, configuration, metadata)
					values (${rid}, ${workspace.metadata.versionMetadata.version}, ${workspace.metadata.versionMetadata.isMarkedAsPublished === true}, ${workspace.configuration}, ${workspace.metadata})
					on conflict (rid, version) do nothing`;
		for (const [rid, groups] of legacy.members)
			await tx`insert into carbon_workspace_members (rid, group_ids) values (${rid}, ${groups})
				on conflict (rid) do nothing`;
		await tx`delete from kv where namespace = 'carbon' and key = 'state'`;
	});
	for (const [rid, versions] of legacy.workspaces) {
		const latest = versions.at(-1);
		if (rid === HOME_WORKSPACE_RID || !latest) continue;
		registerWorkspace(
			rid,
			latest.metadata.displayMetadata.title,
			HOME_FOLDER_RID,
			latest.metadata.versionMetadata.timestamp,
		);
	}
};

const homeMetadata = (): Metadata => ({
	displayMetadata: { title: "Home", description: "fossantir home workspace" },
	discoverableModules: [],
	versionMetadata: {
		version: 1,
		isMarkedAsPublished: true,
		timestamp: now(),
		userId: me.id,
	},
});

await importLegacyState();
await pg`insert into carbon_workspace_versions (rid, version, is_published, configuration, metadata)
	values (${HOME_WORKSPACE_RID}, 1, true, ${defaultConfiguration()}, ${homeMetadata()})
	on conflict (rid, version) do nothing`;

const latestRow = async (rid: string) =>
	(
		await pg`select rid, version, configuration, metadata from carbon_workspace_versions
			where rid = ${rid} order by version desc limit 1`
	)[0] as Row | undefined;

const publishedRow = async (rid: string) =>
	(
		await pg`select rid, version, configuration, metadata from carbon_workspace_versions
			where rid = ${rid} and is_published order by version desc limit 1`
	)[0] as Row | undefined;

const specificRow = async (rid: string, version: number) =>
	(
		await pg`select rid, version, configuration, metadata from carbon_workspace_versions
			where rid = ${rid} and version = ${version}`
	)[0] as Row | undefined;

const rowFor = (rid: string, selector?: Selector) => {
	if (selector?.type === "specificVersion")
		return Number.isInteger(selector.specificVersion)
			? specificRow(rid, selector.specificVersion as number)
			: undefined;
	if (selector?.type === "latestPublished") return publishedRow(rid);
	return latestRow(rid);
};

const workspaceOf = (row: Row) => ({
	rid: row.rid,
	configuration: withThreeColumns(row.configuration),
	metadata: row.metadata,
});

const recents = (visible: (rid: string) => boolean) =>
	resources
		.filter(({ rid }) => visible(rid))
		.sort((a: Resource, b: Resource) => b.updatedAt.localeCompare(a.updatedAt))
		.slice(0, RECENT_LIMIT)
		.map(({ rid, name, type, updatedAt }) => ({ rid, name, type, updatedAt }));

const svc: Service = {
	name: "carbonApi",
	prefix: PREFIX,
	handle: async ({ path, method, body }) => {
		const rest = path.slice(PREFIX.length);

		if (method === "GET" && rest === "/configuration/organizations")
			return json({ configurations: { [org.rid]: await organizationView() } });
		const organizationUpdate = rest.match(
			/^\/configuration\/organization\/([^/]+)\/update$/,
		);
		if (method === "POST" && organizationUpdate) {
			if (!currentUser().isAdmin) return forbidden();
			if (decodeURIComponent(organizationUpdate[1]) !== org.rid)
				return conjureErrorResponse("NOT_FOUND");
			const req = await body();
			const current = await loadOrganization();
			if (req.expectedCurrentVersion !== current.version)
				return conjureErrorResponse("CONFLICT");
			const next: OrganizationState = {
				version: current.version + 1,
				timestamp: now(),
				workspaces: Array.isArray(req.workspaces)
					? req.workspaces.filter((rid: unknown) => typeof rid === "string")
					: current.workspaces,
				displayMetadata: req.displayMetadata ?? current.displayMetadata,
				landingPageConfiguration:
					req.landingPageConfiguration ?? current.landingPageConfiguration,
			};
			await kvSet("carbon", "organization", next);
			return json({ newVersion: next.version });
		}
		if (
			method === "GET" &&
			rest === "/configuration/organization-display-metadata"
		)
			return json(
				(await loadOrganization()).displayMetadata ??
					defaultOrganizationDisplayMetadata(),
			);
		if (method === "GET" && rest === "/configuration/organization-configuration")
			return json(await organizationView());
		const organizationEditors = rest.match(
			/^\/configuration\/organization\/([^/]+)\/editors(\/update)?$/,
		);
		if (organizationEditors) {
			if (decodeURIComponent(organizationEditors[1]) !== org.rid)
				return conjureErrorResponse("NOT_FOUND");
			if (method === "GET" && !organizationEditors[2])
				return json({
					groupsWhoAreEditors:
						(await kvGet<string[]>("carbon", "organization-editors")) ?? [],
				});
			if (method === "POST" && organizationEditors[2]) {
				if (!currentUser().isAdmin) return forbidden();
				const req = await body();
				const groups = req?.groupsWhoAreEditors;
				if (
					!Array.isArray(groups) ||
					groups.some((group: unknown) => typeof group !== "string")
				)
					return conjureErrorResponse("INVALID_ARGUMENT");
				await kvSet("carbon", "organization-editors", [...new Set(groups)]);
				return json({});
			}
		}
		const latestHomepage = rest.match(
			/^\/configuration\/workspaceV2\/loadLatestInternalHomepageConfiguration\/([^/]+)$/,
		);
		if (method === "GET" && latestHomepage) {
			const rid = decodeURIComponent(latestHomepage[1]);
			if (hidden(rid))
				return conjureErrorResponse("NOT_FOUND");
			const rows = (await pg`select configuration from carbon_workspace_versions
				where rid = ${rid} order by version desc`) as Pick<
				Row,
				"configuration"
			>[];
			if (!rows.length)
				return conjureErrorResponse("NOT_FOUND");
			for (const { configuration } of rows) {
				const home = configuration.homePage as
					| { type?: string; internalHomePage?: unknown }
					| undefined;
				if (home?.type === "internalHomePage" && home.internalHomePage)
					return json({
						homePageConfiguration: (
							withThreeColumns(configuration).homePage as {
								internalHomePage: unknown;
							}
						).internalHomePage,
					});
			}
			return json({
				homePageConfiguration: { columns: defaultColumns() },
			});
		}
		const resourceUpdates = rest.match(/^\/resource-updates\/([^/]+)(?:\/(new|all|write))?$/);
		if (resourceUpdates) {
			const rid = decodeURIComponent(resourceUpdates[1]);
			const denied = await workspaceAccess(rid, method === "PUT" ? WRITE : READ);
			if (denied) return denied;
			const action = resourceUpdates[2];
			if (method === "PUT" && action === "write") {
				const req = await body();
				const updates = Array.isArray(req?.updates) ? req.updates : [];
				await pg.begin(async (tx) => {
					for (const update of updates) {
						const item = update?.archivableWelcomePageUpdateContent ?? update?.welcomePageUpdateContent ?? update;
						const content = item?.welcomePageUpdateContent ?? item;
						if (typeof content?.contentRid !== "string") continue;
						const archived = item?.toBeArchived === true || content?.archivedAt != null;
						await tx`insert into carbon_resource_updates (content_rid, resource_rid, content, updated_at, archived_at)
							values (${content.contentRid}, ${rid}, ${content}, now(), ${archived ? now() : null})
							on conflict (content_rid) do update set content = excluded.content, updated_at = now(), archived_at = excluded.archived_at
							where carbon_resource_updates.resource_rid = excluded.resource_rid`;
					}
				});
				return json({});
			}
			if (method === "GET" && !action) {
				const rows = await pg`select content from carbon_resource_updates where resource_rid = ${rid} and archived_at is null order by updated_at, content_rid`;
				return json({ updates: { welcomePage: rows.map((row) => row.content) }, userLastSeen: now() });
			}
			if (method === "POST" && action === "new") {
				const req = await body();
				const since = typeof req?.lastSeen === "string" ? req.lastSeen : typeof req?.userLastSeen === "string" ? req.userLastSeen : typeof req === "string" ? req : "1970-01-01T00:00:00Z";
				const rows = await pg`select content from carbon_resource_updates where resource_rid = ${rid} and archived_at is null and updated_at > ${Number.isNaN(Date.parse(since)) ? "1970-01-01T00:00:00Z" : since}::timestamptz order by updated_at, content_rid`;
				return json({ updates: { welcomePage: rows.map((row) => row.content) }, userLastSeen: now() });
			}
			if (method === "POST" && action === "all") {
				const req = await body();
				const archived = req?.filterToArchivedOnly === true;
				const rows = await pg`select content, archived_at from carbon_resource_updates where resource_rid = ${rid} and (archived_at is not null) = ${archived} order by updated_at, content_rid`;
				return json({ updateElements: rows.map((row) => ({ type: "welcomePageUpdateContent", welcomePageUpdateContent: { ...row.content, ...(row.archived_at ? { archivedAt: row.archived_at } : {}) } })) });
			}
		}

		if (
			method === "GET" &&
			(rest === "/configuration/config-for-carbon-session" ||
				rest === "/configuration/config-for-carbon-sessionV2")
		) {
			const rows = await pg`select rid from carbon_workspace_versions
				group by rid order by min(created_at), rid`;
			return json({
				allAvailableWorkspaces: rows
					.map((row) => row.rid as string)
					.filter((rid) => !hidden(rid)),
			});
		}

		if (
			method === "POST" &&
			(rest === "/configuration/workspace/search" ||
				rest === "/configuration/workspaceV2/search")
		) {
			const req = (await body()) as {
				query?: { keywords?: string; limit?: number };
			};
			const keywords = (req.query?.keywords ?? "").toLowerCase();
			const rows = (await pg`select distinct on (rid) rid, metadata
				from carbon_workspace_versions order by rid, version desc`) as {
				rid: string;
				metadata: Metadata;
			}[];
			const visible = await visibilityFor();
			const results = rows
				.filter((row) => !hidden(row.rid) && visible(row.rid))
				.map((row) => ({ rid: row.rid, ...row.metadata }))
				.filter((workspace) =>
					workspace.displayMetadata.title.toLowerCase().includes(keywords),
				)
				.slice(0, req.query?.limit ?? 10);
			return json({ results, recents: recents(visible) });
		}

		if (method === "POST" && rest === "/configuration/workspaces/metadatas") {
			const req = (await body()) as {
				workspaces?: Array<{ rid?: string; version?: Selector }>;
			};
			const requested = Array.isArray(req?.workspaces) ? req.workspaces : [];
			const found = await Promise.all(
				requested.map(async (w) => {
					const row = hidden(w.rid ?? "")
						? undefined
						: await rowFor(w.rid ?? "", w.version);
					return row ? [[row.rid, row.metadata]] : [];
				}),
			);
			return json({ workspaces: Object.fromEntries(found.flat()) });
		}

		const history = rest.match(
			/^\/configuration\/workspace\/([^/]+)\/version-history$/,
		);
		if (method === "POST" && history) {
			const req = (await body()) as { limit?: number; pageToken?: number };
			const limit = Number.isInteger(req?.limit)
				? (req.limit as number)
				: undefined;
			const before = Number.isInteger(req?.pageToken)
				? (req.pageToken as number)
				: 2147483647;
			const rows =
				(await pg`select version, metadata from carbon_workspace_versions
				where rid = ${decodeURIComponent(history[1])} and version < ${before}
				order by version desc limit ${limit === undefined ? null : limit + 1}`) as {
					version: number;
					metadata: Metadata;
				}[];
			const page = limit === undefined ? rows : rows.slice(0, limit);
			const more = limit !== undefined && rows.length > limit;
			return json({
				versionHistory: page.map((row) => row.metadata.versionMetadata),
				nextPageToken: more ? (page.at(-1)?.version ?? null) : null,
			});
		}

		const members = rest.match(
			/^\/configuration\/workspace\/([^/]+)\/members$/,
		);
		if (method === "GET" && members) {
			const [row] = await pg`select group_ids from carbon_workspace_members
				where rid = ${decodeURIComponent(members[1])}`;
			return json({ groupsWhoAreMembers: row?.group_ids ?? [] });
		}
		const updateContent = rest.match(/^\/resource-updates\/([^/]+)\/content$/);
		if (method === "GET" && updateContent) {
			const [row] = await pg`select content, resource_rid from carbon_resource_updates where content_rid = ${decodeURIComponent(updateContent[1])}`;
			if (!row) return conjureErrorResponse("NOT_FOUND");
			const denied = await workspaceAccess(row.resource_rid, READ);
			return denied ?? json({ content: row.content });
		}

		const update = rest.match(
			/^\/configuration\/workspace(?:V2)?\/([^/]+)\/update$/,
		);
		if (method === "POST" && update) {
			const rid = decodeURIComponent(update[1]);
			const denied = await workspaceAccess(rid, WRITE);
			if (denied) return denied;
			const req = await body();
			try {
				const result = await pg.begin(async (tx) => {
					const [latest] = (await tx`select version, configuration, metadata
						from carbon_workspace_versions where rid = ${rid}
						order by version desc limit 1 for update`) as Row[];
					if (!latest) return "missing";
					if (req.expectedCurrentVersion !== latest.version) return "conflict";
					const version = latest.version + 1;
					const isMarkedAsPublished =
						req.versionMetadata?.isMarkedAsPublished === true;
					const timestamp = now();
					const configuration = withThreeColumns(
						req.configuration ?? latest.configuration,
					);
					const displayMetadata =
						req.displayMetadata ?? latest.metadata.displayMetadata;
					const metadata: Metadata = {
						displayMetadata,
						discoverableModules: req.discoverableModules ?? [],
						versionMetadata: {
							...req.versionMetadata,
							version,
							isMarkedAsPublished,
							timestamp,
							userId: me.id,
						},
					};
					await tx`insert into carbon_workspace_versions (rid, version, is_published, configuration, metadata)
						values (${rid}, ${version}, ${isMarkedAsPublished}, ${configuration}, ${metadata})`;
					return {
						newVersion: version,
						title: displayMetadata.title,
						timestamp,
					};
				});
				if (result === "missing")
					return conjureErrorResponse("NOT_FOUND");
				if (result === "conflict")
					return conjureErrorResponse("CONFLICT");
				const resource = byRid(rid);
				if (resource && typeof result.title === "string") {
					resource.name = result.title;
					resource.updatedAt = result.timestamp;
				}
				return json({ newVersion: result.newVersion });
			} catch (error) {
				if ((error as { code?: string }).code === UNIQUE_VIOLATION)
					return conjureErrorResponse("CONFLICT");
				throw error;
			}
		}

		const membership = rest.match(
			/^\/configuration\/workspace\/([^/]+)\/members\/update$/,
		);
		if (method === "POST" && membership) {
			const denied = await workspaceAccess(decodeURIComponent(membership[1]), WRITE);
			if (denied) return denied;
			const req = await body();
			await pg`insert into carbon_workspace_members (rid, group_ids)
				values (${decodeURIComponent(membership[1])}, ${req.groupsWhoAreMembers ?? []})
				on conflict (rid) do update set group_ids = excluded.group_ids`;
			return json({});
		}

		const deletion = rest.match(
			/^\/configuration\/workspace\/([^/]+)\/delete$/,
		);
		if (method === "POST" && deletion) {
			const rid = decodeURIComponent(deletion[1]);
			const denied = await workspaceAccess(rid, WRITE);
			if (denied) return denied;
			if (rid === HOME_WORKSPACE_RID)
				return conjureErrorResponse("INVALID_ARGUMENT");
			const deleted = await transaction(async () => {
				const removed = await pg`delete from carbon_workspace_versions
				where rid = ${rid} returning rid`;
				if (removed.length)
					await pg`delete from carbon_workspace_members where rid = ${rid}`;
				return removed;
			});
			if (!deleted.length)
				return conjureErrorResponse("NOT_FOUND");
			const index = resources.findIndex((resource) => resource.rid === rid);
			if (index >= 0) resources.splice(index, 1);
			if (trashedRids.delete(rid))
				await kvSet("compass", "trash", [...trashedRids]);
			return json({});
		}

		if (
			method === "POST" &&
			/^\/configuration\/workspaces(?:V2)?\/create$/.test(rest)
		) {
			const req = await body();
			const title = req.displayMetadata?.title;
			if (typeof title !== "string" || !title.trim() || title.length > 40)
				return conjureErrorResponse("INVALID_ARGUMENT");
			const rid = `ri.carbon.main.workspace.${crypto.randomUUID()}`;
			const timestamp = now();
			const parent =
				typeof req.parentFolderRid === "string" && byRid(req.parentFolderRid)
					? req.parentFolderRid
					: HOME_FOLDER_RID;
			const denied = await workspaceAccess(parent, WRITE);
			if (denied) return denied;
			const configuration = withThreeColumns({
				...defaultConfiguration(),
				...req.configuration,
			});
			const metadata: Metadata = {
				displayMetadata: req.displayMetadata,
				discoverableModules: req.discoverableModules ?? [],
				versionMetadata: {
					version: 1,
					isMarkedAsPublished: true,
					timestamp,
					userId: me.id,
				},
			};
			await pg`insert into carbon_workspace_versions (rid, version, is_published, configuration, metadata)
				values (${rid}, 1, true, ${configuration}, ${metadata})`;
			registerWorkspace(rid, title, parent, timestamp);
			return json({ workspace: { rid, configuration, metadata } });
		}

		const version = rest.match(
			/^\/configuration\/workspace(?:V2)?\/([^/]+)\/version\/([^/]+)$/,
		);
		if (method === "GET" && version) {
			const number = Number(version[2]);
			const row = Number.isInteger(number)
				? await specificRow(decodeURIComponent(version[1]), number)
				: undefined;
			return row
				? json(workspaceOf(row))
				: conjureErrorResponse("NOT_FOUND");
		}

		const current = rest.match(/^\/configuration\/workspace(?:V2)?\/([^/]+)$/);
		if (method === "GET" && current) {
			const rid = decodeURIComponent(current[1]);
			const row = hidden(rid) ? undefined : await latestRow(rid);
			return row
				? json(workspaceOf(row))
				: conjureErrorResponse("NOT_FOUND");
		}

		return undefined;
	},
};

export default svc;
