import { defaultProjectRid, demoData, onDemoPurge } from "../lib/demo-data";
import { kvGet, kvWriter, pg } from "../db";
import {
	commitToBranch,
	createBranch,
	defaultBranchOf,
	filesAt as codeFilesAt,
	headOf,
} from "../lib/code-repo";
import { seedRid } from "../lib/code-seed";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { assertAccess, READ, readabilityFor, visibilityFor, WRITE } from "../lib/access";
import { refuseCrossSite } from "../lib/cross-site";
import { currentUser } from "../lib/current-user";
import { byRid, me, org, principals, type Resource } from "../lib/store";
import { json, type Service } from "../router";

const prefix = "/interventions/api";

type ResourceStatus = "PENDING" | "COMPLETE";

type IgnoredState = {
	time: string;
	userId: string;
} | null;

type TimelineRecord =
	| {
			kind: "Reported";
			time: string;
	  }
	| {
			kind: "InterventionAssigneeUpdate";
			time: string;
			userId: string;
			assigneeIds: string[];
			assigneeHeuristic: string;
			isFirstAssign: boolean;
	  }
	| {
			kind: "InterventionIgnoredUpdate";
			time: string;
			userId: string;
			ignored: boolean;
	  }
	| {
			kind: "InterventionEntryStatusUpdate";
			time: string;
			userId: string;
			status: ResourceStatus;
	  };

type StoredInterventionResource = {
	id: string;
	kind: "COMPASS" | "DATASET_BRANCH";
	compassRid: string;
	branchName?: string;
	compassResourceType: string;
	projectRid: string;
	organizationRid: string;
	status: ResourceStatus;
	ignored: IgnoredState;
	assigneeIds: string[];
	assigneeHeuristic: string;
	lastUpdatedAt: string;
	timeline: TimelineRecord[];
};

type StoredIntervention = {
	rid: string;
	key: string;
	title: string;
	description: string;
	dueAt: string;
	publishedAt: string;
	finishedAt: string | null;
	entryType: "COMPASS" | "DATASET_AND_BRANCH";
	entrySource: "DETERMINED_BY_SCOPE" | "SUPPLIED_BY_SERVICE";
	upgradeType:
		| "VERSION_UPDATE"
		| "SECURITY"
		| "BREAKING_CHANGE"
		| "REMEDIATION"
		| "MODEL_MIGRATION"
		| "ADMIN_ACTION";
	status: "PUBLISHED" | "FINISHED";
	impactMarkdown: string;
	requiredActionsMarkdown: string;
	impactedResourcesMarkdown: string;
	contextMarkdown: string;
	resources: StoredInterventionResource[];
	viewers?: string[];
	media?: Record<string, { contentType: string; base64: string }>;
};

type StatsBucket = {
	nonIgnored: number;
	ignored: number;
};

type InterventionStats = {
	numPendingResources: StatsBucket;
	numCompleteResources: StatsBucket;
};

const defaultAdminId = () => me.id || "78cdaabc-5f0d-49d8-a4c1-5251f635f027";

const initialInterventions = (): StoredIntervention[] => {
	const adminId = defaultAdminId();
	return [
		{
			rid: "ri.interventions.main.intervention.python-39-upgrade",
			key: "transforms-python:python-39-upgrade",
			title: "Upgrade Python 3.9 Transforms and Datasets to Python 3.11",
			description:
				"Migrate transforms pipelines and backed datasets from deprecated Python 3.9 runtimes to Python 3.11 before end-of-life.",
			dueAt: "2027-06-30T00:00:00.000Z",
			publishedAt: "2026-01-15T09:00:00.000Z",
			finishedAt: null,
			entryType: "COMPASS",
			entrySource: "DETERMINED_BY_SCOPE",
			upgradeType: "VERSION_UPDATE",
			status: "PUBLISHED",
			impactMarkdown:
				"Transforms builds still targeting Python 3.9 will fail scheduled executions after {{DUE_DATE}}.",
			requiredActionsMarkdown:
				"1. Open each impacted dataset or repository in **Demo Project**.\n2. Upgrade the runtime environment to `python >=3.11`.\n3. Verify the build succeeds and mark the resource complete.",
			impactedResourcesMarkdown:
				"Compass datasets and transforms outputs in **Demo Project** (`ri.compass.main.folder.proj-demo`).",
			contextMarkdown:
				"Python 3.9 has reached upstream end-of-life. Upgrading to Python 3.11 provides faster build startup and ongoing security patches.",
			resources: [
				{
					id: "ri.foundry.main.dataset.flights",
					kind: "COMPASS",
					compassRid: "ri.foundry.main.dataset.flights",
					compassResourceType: "DATASET",
					projectRid: "ri.compass.main.folder.proj-demo",
					organizationRid: org.rid,
					status: "PENDING",
					ignored: null,
					assigneeIds: [adminId],
					assigneeHeuristic: "COMPASS_PROJECT_OWNERS",
					lastUpdatedAt: "2026-01-16T10:30:00.000Z",
					timeline: [
						{
							kind: "Reported",
							time: "2026-01-15T09:00:00.000Z",
						},
						{
							kind: "InterventionAssigneeUpdate",
							time: "2026-01-15T09:05:00.000Z",
							userId: adminId,
							assigneeIds: [adminId],
							assigneeHeuristic: "COMPASS_PROJECT_OWNERS",
							isFirstAssign: true,
						},
					],
				},
				{
					id: "ri.foundry.main.dataset.airports",
					kind: "COMPASS",
					compassRid: "ri.foundry.main.dataset.airports",
					compassResourceType: "DATASET",
					projectRid: "ri.compass.main.folder.proj-demo",
					organizationRid: org.rid,
					status: "COMPLETE",
					ignored: null,
					assigneeIds: [adminId],
					assigneeHeuristic: "COMPASS_PROJECT_OWNERS",
					lastUpdatedAt: "2026-02-01T14:20:00.000Z",
					timeline: [
						{
							kind: "Reported",
							time: "2026-01-15T09:00:00.000Z",
						},
						{
							kind: "InterventionAssigneeUpdate",
							time: "2026-01-15T09:05:00.000Z",
							userId: adminId,
							assigneeIds: [adminId],
							assigneeHeuristic: "COMPASS_PROJECT_OWNERS",
							isFirstAssign: true,
						},
						{
							kind: "InterventionEntryStatusUpdate",
							time: "2026-02-01T14:20:00.000Z",
							userId: adminId,
							status: "COMPLETE",
						},
					],
				},
			],
		},
		{
			rid: "ri.interventions.main.intervention.legacy-egress-tls",
			key: "network-egress:deprecate-tls-1-1",
			title: "Remediate Legacy TLS 1.1 Dataset Sync Policies",
			description:
				"Update dataset sync branches and external egress policies relying on TLS 1.1 endpoints to TLS 1.2+.",
			dueAt: "2025-12-01T00:00:00.000Z",
			publishedAt: "2025-09-01T09:00:00.000Z",
			finishedAt: null,
			entryType: "DATASET_AND_BRANCH",
			entrySource: "DETERMINED_BY_SCOPE",
			upgradeType: "SECURITY",
			status: "PUBLISHED",
			impactMarkdown:
				"External sync connections negotiating TLS 1.1 are rejected by strict egress gateways after {{DUE_DATE}}.",
			requiredActionsMarkdown:
				"Verify upstream endpoint TLS 1.2+ compatibility for each impacted dataset branch and mark complete.",
			impactedResourcesMarkdown:
				"Dataset branches with external sync schedules in **Demo Project**.",
			contextMarkdown:
				"TLS 1.1 is deprecated across all platform egress proxies to comply with modern cryptographic standards.",
			resources: [
				{
					id: "ri.foundry.main.dataset.flights:master",
					kind: "DATASET_BRANCH",
					compassRid: "ri.foundry.main.dataset.flights",
					branchName: "master",
					compassResourceType: "DATASET",
					projectRid: "ri.compass.main.folder.proj-demo",
					organizationRid: org.rid,
					status: "PENDING",
					ignored: null,
					assigneeIds: [adminId],
					assigneeHeuristic: "PROVIDED_BY_INTERVENTION_CREATOR",
					lastUpdatedAt: "2025-09-02T11:00:00.000Z",
					timeline: [
						{
							kind: "Reported",
							time: "2025-09-01T09:00:00.000Z",
						},
						{
							kind: "InterventionAssigneeUpdate",
							time: "2025-09-01T09:01:00.000Z",
							userId: adminId,
							assigneeIds: [adminId],
							assigneeHeuristic: "PROVIDED_BY_INTERVENTION_CREATOR",
							isFirstAssign: true,
						},
					],
				},
			],
		},
		{
			rid: "ri.interventions.main.intervention.osv2-migration",
			key: "phonograph:osv2-cutover-archive",
			title: "Ontology Storage V1 to V2 Cutover",
			description:
				"Completed migration of indexed dataset branches from Phonograph V1 to Object Storage V2.",
			dueAt: "2025-10-01T00:00:00.000Z",
			publishedAt: "2025-06-01T09:00:00.000Z",
			finishedAt: "2025-10-02T12:00:00.000Z",
			entryType: "DATASET_AND_BRANCH",
			entrySource: "SUPPLIED_BY_SERVICE",
			upgradeType: "BREAKING_CHANGE",
			status: "FINISHED",
			impactMarkdown:
				"All ontology-backed dataset branches now serve queries from Object Storage V2.",
			requiredActionsMarkdown: "No further action required.",
			impactedResourcesMarkdown:
				"Ontology-indexed dataset branches in **Demo Project**.",
			contextMarkdown:
				"Object Storage V2 cutover has been completed for all indexed object types.",
			resources: [
				{
					id: "ri.foundry.main.dataset.airports:master",
					kind: "DATASET_BRANCH",
					compassRid: "ri.foundry.main.dataset.airports",
					branchName: "master",
					compassResourceType: "DATASET",
					projectRid: "ri.compass.main.folder.proj-demo",
					organizationRid: org.rid,
					status: "COMPLETE",
					ignored: null,
					assigneeIds: [adminId],
					assigneeHeuristic: "PROVIDED_BY_INTERVENTION_CREATOR",
					lastUpdatedAt: "2025-09-28T16:00:00.000Z",
					timeline: [
						{
							kind: "Reported",
							time: "2025-06-01T09:00:00.000Z",
						},
						{
							kind: "InterventionEntryStatusUpdate",
							time: "2025-09-28T16:00:00.000Z",
							userId: adminId,
							status: "COMPLETE",
						},
					],
				},
			],
		},
	];
};

type InterventionState = {
	interventions: StoredIntervention[];
	lastVisitedAt: string | null;
};

const defaultState = (): InterventionState => ({
	interventions: demoData() ? initialInterventions() : [],
	lastVisitedAt: null,
});

const state: InterventionState = defaultState();

const replaceState = (next: InterventionState) => {
	state.interventions = next.interventions;
	state.lastVisitedAt = next.lastVisitedAt ?? null;
};

const isInterventionState = (value: unknown): value is InterventionState =>
	typeof value === "object" &&
	value !== null &&
	!Array.isArray(value) &&
	Array.isArray((value as { interventions?: unknown }).interventions);

export const saveInterventionState = kvWriter("interventions", "state", () =>
	state,
);

export const reloadInterventionState = async () => {
	const persisted = await kvGet<InterventionState>("interventions", "state");
	if (isInterventionState(persisted)) replaceState(persisted);
	return state;
};

const persistedState = await kvGet<InterventionState>("interventions", "state");
if (isInterventionState(persistedState)) replaceState(persistedState);
else await saveInterventionState();

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const findIntervention = (rid: string) =>
	state.interventions.find((item) => item.rid === rid);

const operatorInterventions = async () => {
	const all = (await kvGet<InterventionState>("interventions", "state"))?.interventions ?? state.interventions;
	if (currentUser().isAdmin) return all;
	const readable = await readabilityFor();
	return all.map((item) => ({ ...item, resources: item.resources.filter((entry) => readable(entry.compassRid)) }));
};

const principalNode = (id: string) => {
	const found = principals.find((item) => item.id === id);
	const realm = {
		__typename: "Realm",
		_id: "Realm:palantir-internal-realm",
		id: "palantir-internal-realm",
		name: "palantir-internal-realm",
	};
	if (found?.type === "group") {
		return {
			__typename: "Group",
			_id: `Group:${found.id}`,
			id: found.id,
			name: found.username,
			displayName: found.displayName,
			realm,
			organization: {
				__typename: "Organization",
				_id: `Organization:${org.rid}`,
				rid: org.rid,
				displayName: org.name,
			},
		};
	}
	const username = found?.username ?? (id === me.id ? me.username : "admin");
	const displayName =
		found?.displayName ?? (id === me.id ? me.displayName : "Admin");
	const email =
		found?.email ?? (id === me.id ? me.email : "admin@fossantir.local");
	const initials =
		displayName
			.split(/\s+/)
			.filter(Boolean)
			.map((part) => part[0]?.toUpperCase() ?? "")
			.join("")
			.slice(0, 2) || "A";
	return {
		__typename: "User",
		_id: `User:${id}`,
		id,
		username,
		fullName: displayName,
		displayName,
		initials,
		email,
		status: "ACTIVE",
		attributes: [
			{ key: "multipass:given-name", value: displayName },
			{ key: "multipass:email:primary", value: email },
			{ key: "multipass:organization", value: org.name },
		],
		permissions: {
			__typename: "UserPermissions",
			isCurrentUser: id === defaultAdminId(),
		},
		realm,
		organization: {
			__typename: "Organization",
			_id: `Organization:${org.rid}`,
			rid: org.rid,
			name: org.name,
			displayName: org.name,
		},
	};
};

const matchesScopeQuery = (
	resource: StoredInterventionResource,
	searchQuery: unknown,
): boolean => {
	if (!isRecord(searchQuery)) return true;

	const rawAssignees = Array.isArray(searchQuery.assignees)
		? searchQuery.assignees
		: Array.isArray(searchQuery.assigneePrincipalIds)
			? searchQuery.assigneePrincipalIds
			: [];
	const assignees = rawAssignees.map(String);
	if (
		assignees.length > 0 &&
		!assignees.some((id) => resource.assigneeIds.includes(id))
	)
		return false;

	const resourceType =
		typeof searchQuery.resourceType === "string"
			? searchQuery.resourceType
			: undefined;
	if (resourceType) {
		const matchesKind =
			(resourceType === "COMPASS" && resource.kind === "COMPASS") ||
			(resourceType === "DATASET_AND_BRANCH" &&
				resource.kind === "DATASET_BRANCH") ||
			resource.compassResourceType === resourceType;
		if (!matchesKind) return false;
	}

	const compassResourceTypes = Array.isArray(searchQuery.compassResourceTypes)
		? searchQuery.compassResourceTypes.map(String)
		: [];
	if (
		compassResourceTypes.length > 0 &&
		!compassResourceTypes.includes(resource.compassResourceType)
	)
		return false;

	const rawProjects = Array.isArray(searchQuery.projectRids)
		? searchQuery.projectRids
		: Array.isArray(searchQuery.projects)
			? searchQuery.projects
			: [];
	const projects = rawProjects.map(String);
	if (projects.length > 0 && !projects.includes(resource.projectRid))
		return false;

	const rawOrgs = Array.isArray(searchQuery.organizationRids)
		? searchQuery.organizationRids
		: Array.isArray(searchQuery.organizations)
			? searchQuery.organizations
			: [];
	const organizations = rawOrgs.map(String);
	if (
		organizations.length > 0 &&
		!organizations.includes(resource.organizationRid)
	)
		return false;

	const compassResource = byRid(resource.compassRid);
	const searchText =
		typeof searchQuery.searchText === "string"
			? searchQuery.searchText.trim().toLowerCase()
			: "";
	if (searchText) {
		const name = (compassResource?.name ?? resource.id).toLowerCase();
		const rid = resource.id.toLowerCase();
		if (!name.includes(searchText) && !rid.includes(searchText)) return false;
	}

	return true;
};

const matchesSearchQuery = (
	resource: StoredInterventionResource,
	searchQuery: unknown,
): boolean => {
	if (!matchesScopeQuery(resource, searchQuery)) return false;
	if (!isRecord(searchQuery)) return true;

	if (
		typeof searchQuery.status === "string" &&
		resource.status !== searchQuery.status
	)
		return false;

	const statuses = Array.isArray(searchQuery.statuses)
		? searchQuery.statuses.map(String)
		: [];
	if (statuses.length > 0 && !statuses.includes(resource.status)) return false;

	if (typeof searchQuery.ignored === "boolean") {
		const isIgnored = resource.ignored !== null;
		if (searchQuery.ignored !== isIgnored) return false;
	}

	if (searchQuery.includeIgnored === false && resource.ignored !== null)
		return false;

	return true;
};

const computeStats = (
	resources: StoredInterventionResource[],
): InterventionStats => {
	const stats: InterventionStats = {
		numPendingResources: { nonIgnored: 0, ignored: 0 },
		numCompleteResources: { nonIgnored: 0, ignored: 0 },
	};
	for (const resource of resources) {
		const bucket =
			resource.status === "COMPLETE"
				? stats.numCompleteResources
				: stats.numPendingResources;
		if (resource.ignored) {
			bucket.ignored += 1;
		} else {
			bucket.nonIgnored += 1;
		}
	}
	return stats;
};

const graphqlInterventionSummary = (intervention: StoredIntervention) => ({
	__typename: "Intervention",
	_id: `Intervention:${intervention.rid}`,
	rid: intervention.rid,
	key: intervention.key,
	title: intervention.title,
	description: intervention.description,
	dueAt: intervention.dueAt,
	published: {
		__typename: "InterventionTimestamp",
		time: intervention.publishedAt,
	},
	finished: intervention.finishedAt
		? {
				__typename: "InterventionTimestamp",
				time: intervention.finishedAt,
			}
		: null,
	entryType: intervention.entryType,
	entrySource: intervention.entrySource,
	upgradeType: intervention.upgradeType,
	status: intervention.status,
	impactMarkdown: intervention.impactMarkdown,
	requiredActionsMarkdown: intervention.requiredActionsMarkdown,
	impactedResourcesMarkdown: intervention.impactedResourcesMarkdown,
	contextMarkdown: intervention.contextMarkdown,
});

const graphqlIgnored = (ignored: IgnoredState) => {
	if (!ignored) return null;
	return {
		__typename: "InterventionIgnored",
		time: ignored.time,
		user: principalNode(ignored.userId),
	};
};

const graphqlTimeline = (resource: StoredInterventionResource) => {
	const assignees = resource.assigneeIds.map(principalNode);
	const events: Record<string, unknown>[] = [
		{
			__typename: "CurrentStatus",
			status: resource.status,
			ignored: graphqlIgnored(resource.ignored),
			assignees,
			assigneeHeuristic: resource.assigneeHeuristic,
		},
	];
	const entries: Record<string, unknown>[] = [];
	for (const [idx, item] of [...resource.timeline].reverse().entries()) {
		if (item.kind === "Reported") {
			events.push({
				__typename: "Reported",
				time: item.time,
				status: resource.status,
				ignored: null,
				assignees,
				assigneeHeuristic: resource.assigneeHeuristic,
			});
			continue;
		}
		if (item.kind === "InterventionAssigneeUpdate") {
			const event = {
				__typename: "InterventionAssigneeUpdate",
				time: item.time,
				user: principalNode(item.userId),
				assignees: item.assigneeIds.map(principalNode),
				assigneeHeuristic: item.assigneeHeuristic,
				isFirstAssign: item.isFirstAssign,
				status: resource.status,
				ignored: null,
			};
			events.push(event);
			entries.push({
				__typename: "InterventionResourceTimelineEntry",
				_id: `InterventionResourceTimelineEntry:${resource.id}:${idx}`,
				attribution: {
					__typename: "InterventionResourceTimelineAttribution",
					time: item.time,
					user: principalNode(item.userId),
				},
				timelineEvents: [
					{
						__typename: "InterventionAssigneeUpdate",
						assignees: item.assigneeIds.map(principalNode),
						assigneeHeuristic: item.assigneeHeuristic,
					},
				],
			});
			continue;
		}
		if (item.kind === "InterventionIgnoredUpdate") {
			const event = {
				__typename: "InterventionIgnoredUpdate",
				time: item.time,
				user: principalNode(item.userId),
				ignored: item.ignored,
				status: resource.status,
				assignees,
				assigneeHeuristic: resource.assigneeHeuristic,
			};
			events.push(event);
			entries.push({
				__typename: "InterventionResourceTimelineEntry",
				_id: `InterventionResourceTimelineEntry:${resource.id}:${idx}`,
				attribution: {
					__typename: "InterventionResourceTimelineAttribution",
					time: item.time,
					user: principalNode(item.userId),
				},
				timelineEvents: [
					{
						__typename: "InterventionIgnoredUpdate",
						ignored: item.ignored,
					},
				],
			});
			continue;
		}
		if (item.kind === "InterventionEntryStatusUpdate") {
			const event = {
				__typename: "InterventionEntryStatusUpdate",
				time: item.time,
				user: principalNode(item.userId),
				status: item.status,
				ignored: null,
				assignees,
				assigneeHeuristic: resource.assigneeHeuristic,
			};
			events.push(event);
			entries.push({
				__typename: "InterventionResourceTimelineEntry",
				_id: `InterventionResourceTimelineEntry:${resource.id}:${idx}`,
				attribution: {
					__typename: "InterventionResourceTimelineAttribution",
					time: item.time,
					user: principalNode(item.userId),
				},
				timelineEvents: [
					{
						__typename: "InterventionEntryStatusUpdate",
						status: item.status,
					},
				],
			});
		}
	}
	return {
		__typename: "InterventionTimeline",
		events,
		entries,
		nextPageToken: null,
	};
};

export type ResourceMetadataLookup = (
	resource: Resource,
) => Record<string, unknown>;

const graphqlInterventionResource = (
	intervention: StoredIntervention,
	resource: StoredInterventionResource,
	lookupResourceMetadata?: ResourceMetadataLookup,
) => {
	const compassResource =
		byRid(resource.compassRid) ?? byRid("ri.foundry.main.dataset.flights");
	const metadata =
		compassResource && lookupResourceMetadata
			? lookupResourceMetadata(compassResource)
			: {
					__typename: "ResourceMetadata",
					_id: `ResourceMetadata:${resource.compassRid}`,
					rid: resource.compassRid,
					name: compassResource?.name ?? resource.compassRid,
				};
	const reportedEvent = resource.timeline.find(
		(item) => item.kind === "Reported",
	);
	const base = {
		_id: `InterventionResource:${intervention.rid}:${resource.id}`,
		id: resource.id,
		registeredAt: reportedEvent?.time ?? intervention.publishedAt,
		lastUpdatedAt: resource.lastUpdatedAt,
		status: resource.status,
		assigneeHeuristic: resource.assigneeHeuristic,
		assignees: resource.assigneeIds.map(principalNode),
		ignored: graphqlIgnored(resource.ignored),
		permissions: {
			__typename: "InterventionResourcePermissions",
			canMarkAsComplete: true,
			canReassign: true,
		},
		intervention: {
			__typename: "Intervention",
			_id: `Intervention:${intervention.rid}`,
			rid: intervention.rid,
			key: intervention.key,
			title: intervention.title,
			dueAt: intervention.dueAt,
			status: intervention.status,
			upgradeType: intervention.upgradeType,
			entrySource: intervention.entrySource,
			entryType: intervention.entryType,
		},
		timeline: graphqlTimeline(resource),
	};

	if (resource.kind === "DATASET_BRANCH") {
		const branchName = resource.branchName ?? "master";
		const datasetShort =
			resource.compassRid.split(".").pop() ?? resource.compassRid;
		return {
			...base,
			__typename: "InterventionResource_CatalogDatasetBranch",
			datasetBranch: {
				__typename: "CatalogBranch",
				_id: `CatalogBranch:${resource.compassRid}:${branchName}`,
				rid: `ri.foundry.main.branch.${datasetShort}-${branchName}`,
				name: branchName,
				datasetRid: resource.compassRid,
				metadata: {
					__typename: "BranchMetadata",
					_id: `BranchMetadata:${resource.compassRid}:${branchName}`,
					rid: `ri.foundry.main.branch.${datasetShort}-${branchName}`,
					id: branchName,
					name: branchName,
					openUrl: `/workspace/data-integration/dataset/preview/${resource.compassRid}/${branchName}`,
					resourceType: {
						__typename: "ResourceTypeMetadata",
						iconName: "GIT_BRANCH",
					},
				},
				dataset: {
					__typename: "CatalogDataset",
					_id: `CatalogDataset:${resource.compassRid}`,
					rid: resource.compassRid,
					metadata,
				},
				resource: {
					__typename: "CatalogDataset",
					_id: `CatalogDataset:${resource.compassRid}`,
					rid: resource.compassRid,
					metadata,
				},
			},
		};
	}

	return {
		...base,
		__typename: "InterventionResource_CompassResource",
		resourceMetadata: metadata,
		resource: metadata,
	};
};

const applyIgnoreUpdates = async (
	intervention: StoredIntervention,
	idsToIgnore: string[],
	idsToUnignore: string[],
): Promise<StoredInterventionResource[]> => {
	const ignoreSet = new Set(idsToIgnore);
	const unignoreSet = new Set(idsToUnignore);
	const now = new Date().toISOString();
	const updated: StoredInterventionResource[] = [];

	for (const resource of intervention.resources) {
		if (ignoreSet.has(resource.id)) {
			resource.ignored = { time: now, userId: defaultAdminId() };
			resource.lastUpdatedAt = now;
			resource.timeline.push({
				kind: "InterventionIgnoredUpdate",
				time: now,
				userId: defaultAdminId(),
				ignored: true,
			});
			updated.push(resource);
		} else if (unignoreSet.has(resource.id)) {
			resource.ignored = null;
			resource.lastUpdatedAt = now;
			resource.timeline.push({
				kind: "InterventionIgnoredUpdate",
				time: now,
				userId: defaultAdminId(),
				ignored: false,
			});
			updated.push(resource);
		}
	}
	if (updated.length > 0) await saveInterventionState();
	return updated;
};

export const interventionResourcesForCompassRid = (
	compassRid: string,
	lookupResourceMetadata?: ResourceMetadataLookup,
) => {
	const results: Record<string, unknown>[] = [];
	for (const intervention of state.interventions) {
		for (const resource of intervention.resources) {
			if (resource.compassRid === compassRid) {
				results.push(
					graphqlInterventionResource(
						intervention,
						resource,
						lookupResourceMetadata,
					),
				);
			}
		}
	}
	return results;
};

export const resolveInterventionChild = (
	parent: Record<string, unknown>,
	fieldName: string,
	nestedArgs: Record<string, unknown>,
	lookupResourceMetadata?: ResourceMetadataLookup,
): unknown => {
	if (parent.__typename === "Intervention" && typeof parent.rid === "string") {
		const intervention = findIntervention(parent.rid);
		if (!intervention) return undefined;
		if (fieldName === "resourcesV2") {
			return {
				__typename: "InterventionResourceSearchResults",
				interventionRid: intervention.rid,
				searchQuery: nestedArgs.searchQuery ?? {},
			};
		}
		if (fieldName === "resource") {
			const resourceId = String(nestedArgs.resourceId ?? "");
			const found =
				intervention.resources.find((item) => item.id === resourceId) ??
				intervention.resources[0];
			if (!found) return null;
			return graphqlInterventionResource(
				intervention,
				found,
				lookupResourceMetadata,
			);
		}
	}

	if (
		parent.__typename === "InterventionResourceSearchResults" &&
		fieldName === "resourcesV2" &&
		typeof parent.interventionRid === "string"
	) {
		const intervention = findIntervention(parent.interventionRid);
		if (!intervention) {
			return {
				__typename: "InterventionResourcePage",
				values: [],
				nextPageToken: null,
			};
		}
		const filtered = intervention.resources.filter((item) =>
			matchesSearchQuery(item, parent.searchQuery),
		);
		const offset = Math.max(0, Number(nestedArgs.pageToken) || 0);
		const pageSize = Math.min(
			500,
			Math.max(1, Number(nestedArgs.pageSize) || 25),
		);
		const slice = filtered.slice(offset, offset + pageSize);
		return {
			__typename: "InterventionResourcePage",
			values: slice.map((item) =>
				graphqlInterventionResource(intervention, item, lookupResourceMetadata),
			),
			nextPageToken:
				offset + pageSize < filtered.length ? String(offset + pageSize) : null,
		};
	}

	return undefined;
};

const entriesMatching = (intervention: StoredIntervention, ids: string[]) =>
	intervention.resources.filter((item) => ids.includes(item.id) || ids.includes(item.compassRid));

const toStoredResource = (
	intervention: StoredIntervention,
	entry: unknown,
): StoredInterventionResource => {
	const raw = isRecord(entry) ? entry : { id: String(entry ?? "") };
	const id = String(raw.id ?? raw.resourceIdentifier ?? raw.resourceRid ?? raw.compassRid ?? "");
	const compassRid = String(raw.compassRid ?? id.split(":")[0] ?? id);
	const compass = byRid(compassRid);
	const nowIso = new Date().toISOString();
	return {
		id: id || compassRid,
		kind: raw.kind === "DATASET_BRANCH" || intervention.entryType === "DATASET_AND_BRANCH" ? "DATASET_BRANCH" : "COMPASS",
		compassRid,
		branchName: typeof raw.branchName === "string" ? raw.branchName : id.includes(":") ? id.split(":")[1] : undefined,
		compassResourceType: String(raw.compassResourceType ?? (compass?.type ?? "DATASET").toUpperCase()),
		projectRid: String(raw.projectRid ?? projectFor(compassRid)?.rid ?? compass?.parent ?? defaultProjectRid()),
		organizationRid: String(raw.organizationRid ?? org.rid),
		status: raw.status === "COMPLETE" ? "COMPLETE" : "PENDING",
		ignored: isRecord(raw.ignored) && typeof raw.ignored.time === "string" && typeof raw.ignored.userId === "string" ? { time: raw.ignored.time, userId: raw.ignored.userId } : raw.ignored === true ? { time: nowIso, userId: defaultAdminId() } : null,
		assigneeIds: Array.isArray(raw.assigneeIds) ? raw.assigneeIds.map(String) : Array.isArray(raw.assignees) ? raw.assignees.map(String) : [defaultAdminId()],
		assigneeHeuristic: String(raw.assigneeHeuristic ?? "PROVIDED_BY_INTERVENTION_CREATOR"),
		lastUpdatedAt: typeof raw.lastUpdatedAt === "string" ? raw.lastUpdatedAt : nowIso,
		timeline: Array.isArray(raw.timeline) ? (raw.timeline as TimelineRecord[]) : [{ kind: "Reported", time: nowIso }],
	};
};

const handleInterventionResources = async (
	rest: string,
	method: string,
	body: () => Promise<unknown>,
): Promise<Response | undefined> => {
	const match = rest.match(/^\/interventions\/([^/]+)\/(resourceIdentifiers|v2\/resources|resources(?:\/(batch|search|[^/]+))?)$/);
	if (!match) return undefined;
	const [, rawRid, route, sub] = match;
	if (sub && ["ignored", "status", "reassign", "bulkReassign"].includes(sub)) return undefined;
	const intervention = (await reloadInterventionState()).interventions.find((item) => item.rid === decodeSegment(rawRid));
	if (!intervention) return resourceNotFound("InterventionsService:InterventionNotFound", { intervention: rawRid });
	const raw = ["POST", "PUT"].includes(method) ? await body() : undefined;
	const payload = isRecord(raw) ? raw : {};
	const upsert = (entry: unknown) => {
		const identifier = toStoredResource(intervention, entry).id;
		const idx = intervention.resources.findIndex((item) => item.id === identifier || item.compassRid === identifier);
		const previous = intervention.resources[idx];
		const next = toStoredResource(intervention, isRecord(entry) && previous ? { ...previous, ...entry } : entry);
		if (idx >= 0) intervention.resources[idx] = next;
		else intervention.resources.push(next);
		return intervention.resources[idx >= 0 ? idx : intervention.resources.length - 1];
	};
	const affectedBy = (entry: unknown) => {
		const next = toStoredResource(intervention, entry);
		return [next, ...entriesMatching(intervention, [next.id])];
	};
	const visibleResources = await readableEntries(intervention.resources);
	if (method === "POST" && route === "resourceIdentifiers") {
		const filtered = visibleResources.filter((item) => matchesSearchQuery(item, payload.searchQuery ?? payload));
		const ids = filtered.map((item) => item.id);
		return json({ resourceIdentifiers: ids, values: ids });
	}
	if (method === "POST" && (route === "resources" || route === "v2/resources" || sub === "search")) {
		const filtered = visibleResources.filter((item) => matchesSearchQuery(item, payload.searchQuery ?? payload));
		const offset = Math.max(0, Number(payload.pageToken) || 0);
		const size = Math.min(500, Math.max(1, Number(payload.pageSize) || 50));
		const values = filtered.slice(offset, offset + size);
		return json({ resources: values, values, nextPageToken: offset + size < filtered.length ? String(offset + size) : null });
	}
	if (method === "GET" && sub && sub !== "batch" && sub !== "search") {
		const target = decodeSegment(sub);
		const found = visibleResources.find((item) => item.id === target || item.compassRid === target);
		if (!found) return resourceNotFound("InterventionsService:ResourceNotFound", { resource: target });
		return json(found);
	}
	if (method === "POST" && sub === "batch") {
		const requested = Array.isArray(raw) ? raw.map(String) : Array.isArray(payload.resourceIdentifiers ?? payload.resourceRids ?? payload.ids) ? ((payload.resourceIdentifiers ?? payload.resourceRids ?? payload.ids) as unknown[]).map(String) : [];
		const entries = Object.fromEntries(visibleResources.filter((item) => requested.includes(item.id) || requested.includes(item.compassRid)).map((item) => [item.id, item]));
		return json({ resources: entries, entries });
	}
	if (method === "PUT" && route === "resources") {
		const entry = payload.resource ?? payload.entry ?? raw;
		await requireEntryWrite(affectedBy(entry));
		const saved = upsert(entry);
		await saveInterventionState();
		return json(saved);
	}
	if (method === "PUT" && sub === "batch") {
		const items = Array.isArray(raw) ? raw : Array.isArray(payload.resources ?? payload.entries) ? (payload.resources ?? payload.entries) as unknown[] : Object.values(payload);
		for (const item of items)
			await requireEntryWrite(affectedBy(item));
		const saved = items.map(upsert);
		await saveInterventionState();
		return json({ resources: saved, values: saved });
	}
	if (method === "DELETE" && sub && sub !== "batch" && sub !== "search") {
		const target = decodeSegment(sub);
		await requireEntryWrite(entriesMatching(intervention, [target]));
		intervention.resources = intervention.resources.filter((item) => item.id !== target && item.compassRid !== target);
		await saveInterventionState();
		return new Response(null, { status: 204 });
	}
	return undefined;
};

export const interventionResolvers = (
	lookupResourceMetadata: ResourceMetadataLookup,
): Record<string, (args: Record<string, unknown>) => unknown> => ({
	interventions: () => state.interventions.map(graphqlInterventionSummary),
	intervention: (args) => {
		const rid = String(args.rid ?? "");
		const found = findIntervention(rid);
		return found ? graphqlInterventionSummary(found) : null;
	},
	interventionKeyUsers: () => ({
		__typename: "InterventionKeyUsers",
		administrators: [principalNode(defaultAdminId())],
		operators: [principalNode(defaultAdminId())],
	}),
	interventionResource: (args) => {
		const interventionRid = String(args.interventionRid ?? "");
		const resourceId = String(args.id ?? args.resourceId ?? "");
		const intervention =
			findIntervention(interventionRid) ?? state.interventions[0];
		if (!intervention) return null;
		const found =
			intervention.resources.find((item) => item.id === resourceId) ??
			intervention.resources[0];
		if (!found) return null;
		return graphqlInterventionResource(
			intervention,
			found,
			lookupResourceMetadata,
		);
	},
	ignoreOrUnignoreInterventionResources: async (args) => {
		const rid = String(args.interventionRid ?? args.rid ?? "");
		const intervention = findIntervention(rid);
		if (!intervention) return [];
		const idsToIgnore = Array.isArray(args.idsToIgnore)
			? args.idsToIgnore.map(String)
			: [];
		const idsToUnignore = Array.isArray(args.idsToUnignore)
			? args.idsToUnignore.map(String)
			: [];
		await requireEntryWrite(entriesMatching(intervention, [...idsToIgnore, ...idsToUnignore]));
		return (await applyIgnoreUpdates(intervention, idsToIgnore, idsToUnignore)).map(
			(item) =>
				graphqlInterventionResource(intervention, item, lookupResourceMetadata),
		);
	},
	setStatusForInterventionResources: async (args) => {
		const rid = String(args.interventionRid ?? args.rid ?? "");
		const intervention = findIntervention(rid);
		if (!intervention) return [];
		const completeSet = new Set(
			Array.isArray(args.idsToSetComplete)
				? args.idsToSetComplete.map(String)
				: Array.isArray(args.resourceIdsToSetComplete)
					? args.resourceIdsToSetComplete.map(String)
					: [],
		);
		const pendingSet = new Set(
			Array.isArray(args.idsToSetPending)
				? args.idsToSetPending.map(String)
				: Array.isArray(args.resourceIdsToSetPending)
					? args.resourceIdsToSetPending.map(String)
					: [],
		);
		await requireEntryWrite(entriesMatching(intervention, [...completeSet, ...pendingSet]));
		const now = new Date().toISOString();
		const updated: StoredInterventionResource[] = [];
		for (const resource of intervention.resources) {
			if (completeSet.has(resource.id)) {
				resource.status = "COMPLETE";
				resource.lastUpdatedAt = now;
				resource.timeline.push({
					kind: "InterventionEntryStatusUpdate",
					time: now,
					userId: defaultAdminId(),
					status: "COMPLETE",
				});
				updated.push(resource);
			} else if (pendingSet.has(resource.id)) {
				resource.status = "PENDING";
				resource.lastUpdatedAt = now;
				resource.timeline.push({
					kind: "InterventionEntryStatusUpdate",
					time: now,
					userId: defaultAdminId(),
					status: "PENDING",
				});
				updated.push(resource);
			}
		}
		if (updated.length > 0) await saveInterventionState();
		return updated.map((item) =>
			graphqlInterventionResource(intervention, item, lookupResourceMetadata),
		);
	},
	reassignInterventionResources: async (args) => {
		const rid = String(args.interventionRid ?? "");
		const intervention = findIntervention(rid);
		if (!intervention) return [];
		const targetIds = new Set(
			Array.isArray(args.idsToReassign) ? args.idsToReassign.map(String) : [],
		);
		const assigneeIds = Array.isArray(args.assigneePrincipalIds)
			? args.assigneePrincipalIds.map(String)
			: [defaultAdminId()];
		await requireEntryWrite(entriesMatching(intervention, [...targetIds]));
		const now = new Date().toISOString();
		const updated: StoredInterventionResource[] = [];
		for (const resource of intervention.resources) {
			if (!targetIds.has(resource.id)) continue;
			resource.assigneeIds =
				assigneeIds.length > 0 ? assigneeIds : [defaultAdminId()];
			resource.assigneeHeuristic = "MANUALLY_ASSIGNED";
			resource.lastUpdatedAt = now;
			resource.timeline.push({
				kind: "InterventionAssigneeUpdate",
				time: now,
				userId: defaultAdminId(),
				assigneeIds: resource.assigneeIds,
				assigneeHeuristic: "MANUALLY_ASSIGNED",
				isFirstAssign: false,
			});
			updated.push(resource);
		}
		if (updated.length > 0) await saveInterventionState();
		return updated.map((item) =>
			graphqlInterventionResource(intervention, item, lookupResourceMetadata),
		);
	},
});

const forbidden = () =>
	json(
		{
			errorCode: "PERMISSION_DENIED",
			errorName: "Default:PermissionDenied",
			errorInstanceId: crypto.randomUUID(),
			parameters: {},
		},
		{ status: 403 },
	);

const adminOnly = () => (currentUser().isAdmin ? undefined : forbidden());

const requireEntryWrite = async (entries: Iterable<{ compassRid: string }>) => {
	for (const rid of new Set([...entries].map((entry) => entry.compassRid)))
		await assertAccess(rid, WRITE);
};

const readableEntries = async <T extends { compassRid: string }>(entries: T[]) => {
	const readable = await readabilityFor();
	return entries.filter((entry) => readable(entry.compassRid));
};

const decodeSegment = (value: string) => {
	try {
		return decodeURIComponent(value);
	} catch {
		return value;
	}
};

const upgradeBranchName = (interventionKey: string) =>
	`upgrade-assistant/${interventionKey.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "")}`.slice(
		0,
		120,
	);

const pullRequestRecord = async (rid: string) =>
	(
		await pg`select * from stemma_pull_requests where rid = ${rid}`
	)[0] as Record<string, unknown> | undefined;

const openUpgradePullRequest = async (
	repositoryRid: string,
	intervention: StoredIntervention,
) => {
	const defaultBranch = defaultBranchOf(repositoryRid) || "master";
	const branchName = upgradeBranchName(intervention.key);
	let branchHead = headOf(repositoryRid, branchName);
	if (/^f{40}$/.test(branchHead)) {
		await createBranch(repositoryRid, branchName, headOf(repositoryRid, defaultBranch));
		const files = codeFilesAt(repositoryRid, branchName);
		files.set(
			"fossantir-upgrade-assistant.md",
			[
				`# ${intervention.title}`,
				"",
				`Intervention: ${intervention.rid}`,
				`Key: ${intervention.key}`,
				"",
				intervention.requiredActionsMarkdown,
				"",
			].join("\n"),
		);
		const commit = await commitToBranch(
			repositoryRid,
			branchName,
			`Apply ${intervention.title}`,
			files,
		);
		branchHead = commit.hash;
	}
	let rows = await pg`select * from stemma_pull_requests
		where base_repository_rid = ${repositoryRid}
			and base_branch_name = ${defaultBranch}
			and head_repository_rid = ${repositoryRid}
			and head_commitish = ${`refs/heads/${branchName}`}
			and status = 'OPEN'
		limit 1`;
	if (!rows.length) {
		const rid = `ri.stemma.main.pull-request.${crypto.randomUUID()}`;
		rows = await pg`insert into stemma_pull_requests (
			rid, base_repository_rid, base_branch_name, head_repository_rid, head_commitish, title, description, status, created_by
		) values (
			${rid}, ${repositoryRid}, ${defaultBranch}, ${repositoryRid}, ${`refs/heads/${branchName}`}, ${intervention.title}, ${intervention.description}, 'OPEN', ${defaultAdminId()}
		) returning *`;
	}
	return { row: rows[0], branchName, branchHead };
};

const pullRequestStatus = (row: Record<string, unknown> | undefined) => {
	if (!row) return { pullRequest: null };
	const status = String(row.status ?? "OPEN");
	return {
		pullRequest: {
			rid: row.rid,
			pullRequestStatus: status,
			mergeStatus: status === "MERGED" ? "MERGED" : "MERGEABLE",
			currentRecord: {
				status,
				headCommitHash: row.head_commitish,
				mergeStatus: status === "MERGED" ? "MERGED" : "MERGEABLE",
			},
		},
	};
};

const handleInterventionManagement = async (
	rest: string,
	method: string,
	body: () => Promise<unknown>,
	url: URL,
): Promise<Response | undefined> => {
	const supported = /^\/interventions(?:$|\/(?:v2(?:$|\/list$|\/by-key\/[^/]+$|\/[^/]+$)|by-rid\/[^/]+$|by-key\/[^/]+$|by-identifier$|by-resources(?:\/ids)?$|info$|keyUsers$|[^/]+(?:\/(?:viewers|reuse|setDueDate|setStatus|media))?$))$/;
	if (!supported.test(rest)) return undefined;
	const raw = method === "POST" ? await body() : undefined;
	const payload = isRecord(raw) ? raw : {};
	const strings = (value: unknown): string[] => Array.isArray(value) ? value.map(String) : [];
	const all = (await reloadInterventionState()).interventions;
	if (method === "GET" && rest === "/interventions") return json(all);
	if (method === "GET" && rest === "/interventions/keyUsers") {
		return json({ administrators: [defaultAdminId()], operators: [...new Set(all.flatMap((item) => item.resources.flatMap((resource) => resource.assigneeIds)))] });
	}
	if (method === "POST" && ["/interventions/v2", "/interventions/v2/list", "/interventions/info", "/interventions/by-identifier", "/interventions/by-resources", "/interventions/by-resources/ids"].includes(rest)) {
		const byResources = rest.startsWith("/interventions/by-resources");
		const requestedIds = payload.interventionRids ?? payload.rids ?? (!byResources && Array.isArray(raw) ? raw : undefined);
		const ids = strings(requestedIds);
		const requestedKeys = payload.keys ?? (rest === "/interventions/by-identifier" ? payload.identifiers : undefined);
		const keys = strings(requestedKeys);
		const requestedResources = payload.resourceRids ?? payload.resources ?? (byResources ? raw : undefined);
		const resources = strings(requestedResources);
		const selected = all.filter((item) =>
			(byResources || requestedIds === undefined || ids.includes(item.rid)) &&
			(requestedKeys === undefined || keys.includes(item.key)) &&
			(!payload.status || payload.status === item.status) &&
			(requestedResources === undefined || item.resources.some((resource) => resources.includes(resource.id) || resources.includes(resource.compassRid)))
		);
		if (rest.startsWith("/interventions/by-resources")) {
			return json(Object.fromEntries(resources.map((rid) => [rid, selected.filter((item) => item.resources.some((resource) => resource.id === rid || resource.compassRid === rid)).map((item) => rest.endsWith("/ids") ? item.rid : item)])));
		}
		if (rest === "/interventions/v2/list") {
			const offset = Math.max(0, Number(payload.pageToken) || 0);
			const size = Math.min(500, Math.max(1, Number(payload.pageSize) || 25));
			return json({ values: selected.slice(offset, offset + size), nextPageToken: offset + size < selected.length ? String(offset + size) : null });
		}
		return json(selected);
	}
	const byKey = rest.match(/^\/interventions\/(?:v2\/)?by-key\/([^/]+)$/);
	const byRid = rest.match(/^\/interventions\/(?:by-rid\/|v2\/)?([^/]+)(?:\/(viewers|reuse|setDueDate|setStatus|media))?$/);
	const item = byKey ? all.find((entry) => entry.key === decodeSegment(byKey[1])) : byRid ? all.find((entry) => entry.rid === decodeSegment(byRid[1])) : undefined;
	if (!item) return resourceNotFound("Default:NotFound", { intervention: byKey?.[1] ?? byRid?.[1] });
	const action = byRid?.[2];
	if (method === "GET" && action === "media") {
		const media = item.media?.[url.searchParams.get("path") ?? ""];
		if (!media) return resourceNotFound("Default:NotFound", { path: url.searchParams.get("path") });
		return new Response(Buffer.from(media.base64, "base64"), { headers: { "content-type": media.contentType } });
	}
	if (method === "GET" && action === "viewers") return json(item.viewers ?? []);
	if (method === "GET" && !action && (byKey || /^\/interventions\/(?:by-rid|v2)\//.test(rest))) return json(item);
	if (method === "DELETE" && /^\/interventions\/[^/]+$/.test(rest)) {
		const denied = adminOnly();
		if (denied) return denied;
		state.interventions = all.filter((entry) => entry.rid !== item.rid);
		await saveInterventionState();
		return new Response(null, { status: 204 });
	}
	if (method !== "POST") return undefined;
	const denied = adminOnly();
	if (denied) return denied;
	if (action === "viewers") item.viewers = strings(payload.viewers ?? payload.principalIds ?? raw);
	else if (action === "setDueDate") {
		const date = payload.dueAt ?? payload.dueDate ?? raw;
		if (typeof date !== "string" || !Number.isFinite(Date.parse(date))) return invalidArgument("Default:InvalidArgument", { dueDate: date });
		item.dueAt = new Date(date).toISOString();
	} else if (action === "setStatus") {
		const status = payload.status ?? raw;
		if (status !== "PUBLISHED" && status !== "FINISHED") return invalidArgument("Default:InvalidArgument", { status });
		item.status = status;
		item.finishedAt = status === "FINISHED" ? new Date().toISOString() : null;
	} else if (action === "reuse") {
		const date = payload.dueAt ?? payload.dueDate;
		if (date !== undefined && (typeof date !== "string" || !Number.isFinite(Date.parse(date)))) {
			return invalidArgument("Default:InvalidArgument", { dueDate: date });
		}
		if (typeof date === "string") item.dueAt = new Date(date).toISOString();
		item.status = "PUBLISHED";
		item.finishedAt = null;
		item.publishedAt = new Date().toISOString();
		for (const resource of item.resources) {
			resource.status = "PENDING";
			resource.ignored = null;
			resource.lastUpdatedAt = item.publishedAt;
		}
	} else return undefined;
	await saveInterventionState();
	return new Response(null, { status: 204 });
};

const strings = (value: unknown) => Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];
const page = <T>(values: T[], input: Record<string, unknown>) => {
	const offset = Math.max(0, Math.trunc(Number(input.pageToken)) || 0);
	const size = Math.min(500, Math.max(1, Math.trunc(Number(input.pageSize)) || 50));
	return { values: values.slice(offset, offset + size), nextPageToken: offset + size < values.length ? String(offset + size) : null };
};
const projectFor = (rid: string) => {
	const seen = new Set<string>();
	for (let item = byRid(rid); item && !seen.has(item.rid); item = item.parent ? byRid(item.parent) : undefined) {
		if (item.type === "compass-project") return item;
		seen.add(item.rid);
	}
};

const updateCompassEntries = async (intervention: StoredIntervention, entries: unknown[]) => {
	if (!entries.length || entries.length > 500) return invalidArgument();
	const updated = new Map<string, StoredInterventionResource>();
	const time = new Date().toISOString();
	for (const raw of entries) {
		if (!isRecord(raw) || typeof raw.compassRid !== "string") return invalidArgument();
		const rid = raw.compassRid;
		const resource = byRid(rid);
		const project = projectFor(rid);
		if (!resource || !project) return resourceNotFound("Interventions:CompassResourceNotFound", { compassRid: rid });
		await assertAccess(rid, WRITE);
		const old = updated.get(rid) ?? intervention.resources.find((entry) => entry.kind === "COMPASS" && entry.compassRid === rid);
		const status = raw.status ?? old?.status ?? "PENDING";
		if (status !== "PENDING" && status !== "COMPLETE") return invalidArgument();
		const assigneeIds = raw.assigneeIds ?? raw.assignees;
		if (assigneeIds != null && (!Array.isArray(assigneeIds) || strings(assigneeIds).length !== assigneeIds.length)) return invalidArgument();
		const timeline: TimelineRecord[] = old ? [...old.timeline] : [{ kind: "Reported", time }];
		if (status !== (old?.status ?? "PENDING")) timeline.push({ kind: "InterventionEntryStatusUpdate", time, userId: currentUser().id, status });
		updated.set(rid, {
			id: rid, kind: "COMPASS", compassRid: rid,
			compassResourceType: typeof raw.compassResourceType === "string" ? raw.compassResourceType : old?.compassResourceType ?? resource.type.toUpperCase().replaceAll("-", "_"),
			projectRid: project.rid, organizationRid: project.organization ?? org.rid,
			status, ignored: old?.ignored ?? null, lastUpdatedAt: time, timeline,
			assigneeIds: assigneeIds == null ? old?.assigneeIds ?? [defaultAdminId()] : strings(assigneeIds),
			assigneeHeuristic: assigneeIds == null ? old?.assigneeHeuristic ?? "FALLBACK" : "MANUALLY_ASSIGNED",
		});
	}
	intervention.resources = intervention.resources.filter((entry) => entry.kind !== "COMPASS" || !updated.has(entry.compassRid));
	intervention.resources.push(...updated.values());
	await saveInterventionState();
	return new Response(null, { status: 204 });
};

const typedRoutes = new Map([
	["namespaces", "POST"], ["paged/resourceIdentifiers", "POST"], ["paged/resources", "POST"],
	["paged/v2/resources", "POST"], ["paged/v3/resources", "POST"], ["resources/batch", "PUT"],
	["stats-v2/calculate", "POST"], ["stats/search", "POST"], ["stats/v2/calculate", "POST"],
]);

const mountTypedCompass = (typedPrefix: string): Service => ({
	name: "typed-compass-resources", prefix: typedPrefix,
	handle: async ({ path, method, body }) => {
		const match = /^\/([^/]+)\/compass\/(.+)$/.exec(path.slice(typedPrefix.length));
		if (!match) return undefined;
		const [, encodedRid, action] = match;
		const projects = /^namespaces\/([^/]+)\/projects$/.exec(action);
		const files = /^projects\/([^/]+)\/files$/.exec(action);
		const single = /^resources\/([^/]+)$/.exec(action);
		const reassign = /^resources\/reassign\/([^/]+)$/.exec(action);
		const assign = method === "PUT" && (reassign || action === "resources/bulkReassign");
		if (typedRoutes.get(action) !== method &&
			!(method === "POST" && (projects || files || action === "resources")) &&
			!(method === "PUT" && action === "resources") &&
			!((method === "GET" || method === "DELETE") && single && !typedRoutes.has(action) && action !== "resources/bulkReassign") && !assign) return undefined;
		const raw: unknown = method === "GET" || method === "DELETE" ? undefined : await body();
		const input = isRecord(raw) ? raw : {};
		await reloadInterventionState();
		const intervention = findIntervention(decodeSegment(encodedRid));
		if (!intervention) return resourceNotFound("Interventions:InterventionNotFound", { interventionRid: decodeSegment(encodedRid) });
		if (method === "PUT" && (action === "resources" || action === "resources/batch")) {
			const entries = input.entries ?? input.resourceEntries ?? raw;
			return updateCompassEntries(intervention, action === "resources" ? [input.entry ?? input.resourceEntry ?? raw] : Array.isArray(entries) ? entries : []);
		}
		const all = intervention.resources.filter((entry) => entry.kind === "COMPASS");
		if (single && (method === "GET" || method === "DELETE")) {
			const compassRid = decodeSegment(single[1]);
			const entry = all.find((item) => item.compassRid === compassRid);
			if (!entry) return resourceNotFound("Interventions:CompassResourceNotFound", { compassRid });
			await assertAccess(compassRid, method === "GET" ? READ : WRITE);
			if (method === "GET") return json(entry);
			intervention.resources = intervention.resources.filter((item) => item !== entry);
			await saveInterventionState();
			return new Response(null, { status: 204 });
		}
		const visible = await visibilityFor();
		const query = input.searchQuery ?? input;
		const filtered = all.filter((entry) => visible(entry.compassRid) && matchesSearchQuery(entry, query));
		if (assign) {
			const ids = new Set(reassign ? [decodeSegment(reassign[1])] : strings(input.compassRids ?? input.resourceIds));
			const idsToAssign = input.assignees ?? input.assigneeIds ?? raw;
			if (!ids.size || !Array.isArray(idsToAssign) || strings(idsToAssign).length !== idsToAssign.length) return invalidArgument();
			const targets = all.filter((entry) => ids.has(entry.compassRid));
			if (targets.length !== ids.size) return resourceNotFound("Interventions:CompassResourceNotFound", { compassRids: [...ids] });
			for (const target of targets) await assertAccess(target.compassRid, WRITE);
			const time = new Date().toISOString();
			for (const target of targets) {
				target.assigneeIds = strings(idsToAssign);
				target.assigneeHeuristic = "MANUALLY_ASSIGNED";
				target.lastUpdatedAt = time;
				target.timeline.push({ kind: "InterventionAssigneeUpdate", time, userId: currentUser().id, assigneeIds: target.assigneeIds, assigneeHeuristic: target.assigneeHeuristic, isFirstAssign: false });
			}
			await saveInterventionState();
			return json({});
		}
		if (action.startsWith("stats")) return json({ stats: computeStats(filtered) });
		if (action === "resources") {
			const ids = new Set(strings(input.compassRids ?? input.resourceRids ?? raw));
			return json(Object.fromEntries(filtered.filter((entry) => ids.has(entry.compassRid)).map((entry) => [entry.compassRid, entry])));
		}
		if (files) return json(page(filtered.filter((entry) => entry.projectRid === decodeSegment(files[1])), input));
		if (action === "namespaces" || projects) {
			const folders = new Map<string, { rid: string; name: string }>();
			for (const entry of filtered) {
				const project = byRid(entry.projectRid);
				if (!project?.parent) continue;
				const item = projects ? (project.parent === decodeSegment(projects[1]) ? project : undefined) : byRid(project.parent);
				if (item && visible(item.rid)) folders.set(item.rid, { rid: item.rid, name: item.name });
			}
			return json(page([...folders.values()], input));
		}
		return json(action === "paged/resourceIdentifiers" ? page(filtered.map((entry) => entry.compassRid), input) : page(filtered, input));
	},
});

export const typedCompassResources = mountTypedCompass("/ai-fde/api/interventions");
const legacyTypedCompass = mountTypedCompass(`${prefix}/interventions`);

const svc: Service = {
	name: "interventions",
	prefix,
	handle: async (ctx) => {
		const { path, method, body, url } = ctx;
		const rest = path.slice(prefix.length).replace(/\/+$/, "");

		if (/^\/interventions\/[^/]+\/compass\//.test(rest) && !/\/compass\/(?:stats(?:\/|$)|resources\/(?:ignored|bulkReassign|reassign))/.test(rest)) {
			const response = await legacyTypedCompass.handle(ctx);
			if (response) return response;
		}

		if (rest === "/interventions" || rest.startsWith("/interventions/")) {
			const resourceResponse = await handleInterventionResources(rest, method, body);
			if (resourceResponse) return resourceResponse;
			const response = await handleInterventionManagement(rest, method, body, url);
			if (response) return response;
		}

		if (method === "GET" && rest === "") {
			return json({
				status: "ok",
				interventions: state.interventions.map((item) => ({
					rid: item.rid,
					key: item.key,
					title: item.title,
					status: item.status,
					dueAt: item.dueAt,
				})),
			});
		}

		if (method === "GET" && rest === "/record/visit") {
			const refused = refuseCrossSite(ctx.req);
			if (refused) return refused;
			state.lastVisitedAt = new Date().toISOString();
			await saveInterventionState();
			return json({ recorded: true, visitedAt: state.lastVisitedAt });
		}

		if (method === "GET" && rest === "/operators/organizations") {
			const organizations = new Set((await operatorInterventions()).flatMap((intervention) => intervention.resources.map((resource) => resource.organizationRid)));
			return json([...organizations].map((rid) => ({ rid, displayName: rid === org.rid ? org.name : rid })));
		}

		const latestUpgradePrMatch = rest.match(
			/^\/upgrade\/repos\/([^/]+)\/latest-upgrade-pr\/(.+)$/,
		);
		if (method === "GET" && latestUpgradePrMatch) {
			const repositoryRid = decodeSegment(latestUpgradePrMatch[1]);
			const interventionKey = decodeSegment(latestUpgradePrMatch[2]);
			const branchName = upgradeBranchName(interventionKey);
			const rows = await pg`select * from stemma_pull_requests
				where base_repository_rid = ${repositoryRid}
					and head_repository_rid = ${repositoryRid}
					and head_commitish = ${`refs/heads/${branchName}`}
				order by updated_at desc
				limit 1`;
			return json(pullRequestStatus(rows[0]));
		}

		const needUpgradeMatch = rest.match(
			/^\/upgrade\/repos\/([^/]+)\/need-upgrade\/([^/]+)$/,
		);
		if (method === "GET" && needUpgradeMatch) {
			const repositoryRid = decodeSegment(needUpgradeMatch[1]);
			const branch = decodeSegment(needUpgradeMatch[2]);
			return json({
				needsUpgrade: true,
				repositoryRid,
				branch,
			});
		}

		const autoUpgradeMatch = rest.match(
			/^\/upgrade\/repos\/([^/]+)\/auto-upgrade-status$/,
		);
		if (method === "GET" && autoUpgradeMatch) {
			return json({ enabled: false });
		}

		const openUpgradePrsMatch = rest.match(
			/^\/upgrade\/repos\/([^/]+)\/open-upgrade-prs\/([^/]+)$/,
		);
		if (method === "GET" && openUpgradePrsMatch) {
			const repositoryRid = decodeSegment(openUpgradePrsMatch[1]);
			const branchName = decodeSegment(openUpgradePrsMatch[2]);
			const rows = await pg`select * from stemma_pull_requests
				where base_repository_rid = ${repositoryRid}
					and base_branch_name = ${branchName}
					and status = 'OPEN'
				order by updated_at desc`;
			return json(rows.map((row) => pullRequestStatus(row).pullRequest));
		}

		const upgradeRepoMatch = rest.match(/^\/upgrade\/repos\/([^/]+)$/);
		if (method === "POST" && upgradeRepoMatch) {
			const repositoryRid = decodeSegment(upgradeRepoMatch[1]);
			await assertAccess(repositoryRid, WRITE);
			const payload = (await body()) as Record<string, unknown> | undefined;
			const templateTokens = isRecord(payload)
				? payload.templateTokens
				: undefined;
			const interventionKey = isRecord(templateTokens)
				? String(
						templateTokens.interventionKey ??
							templateTokens.intervention_key ??
							"",
					)
				: "";
			const intervention =
				state.interventions.find((item) => item.key === interventionKey) ??
				state.interventions.find((item) => item.key.includes("python-39")) ??
				state.interventions[0];
			if (!intervention) {
				return json({
					status: "INELIGIBLE",
					message: "No upgrade intervention is available.",
				});
			}
			const { row } = await openUpgradePullRequest(repositoryRid, intervention);
			return json({
				status: "PULL_REQUEST_SUBMITTED",
				pullRequest: row.rid,
			});
		}

		const upgradePullRequestMatch = rest.match(
			/^\/upgrade\/pull-requests\/([^/]+)$/,
		);
		if (method === "POST" && upgradePullRequestMatch) {
			const rid = decodeSegment(upgradePullRequestMatch[1]);
			return json(pullRequestStatus(await pullRequestRecord(rid)));
		}

		const legacyInterventionUpgradeMatch = rest.match(
			/^\/upgrade\/([^/]+)\/upgrade$/,
		);
		if (method === "POST" && legacyInterventionUpgradeMatch) {
			const interventionRid = decodeSegment(legacyInterventionUpgradeMatch[1]);
			const intervention = findIntervention(interventionRid);
			if (!intervention) return json({ status: "INELIGIBLE" }, { status: 404 });
			await assertAccess(seedRid, WRITE);
			const { row, branchName, branchHead } = await openUpgradePullRequest(
				seedRid,
				intervention,
			);
			return json({
				status: "PULL_REQUEST_SUBMITTED",
				pullRequest: row.rid,
				repositoryRid: seedRid,
				branchName,
				branchHead,
			});
		}

		const statsMatch = rest.match(
			/^\/interventions\/([^/]+)\/(?:compass\/)?stats(?:-v2\/calculate|\/v2\/calculate|\/calculate|\/search)?$/,
		);
		if (method === "POST" && statsMatch) {
			await reloadInterventionState();
			const interventionRid = decodeSegment(statsMatch[1]);
			const intervention = (await reloadInterventionState()).interventions.find((item) => item.rid === interventionRid);
			const payload = (await body()) as Record<string, unknown> | undefined;
			const searchQuery = isRecord(payload) ? payload.searchQuery ?? payload : undefined;
			const hasOrgOrProjectFilter =
				isRecord(searchQuery) &&
				((Array.isArray(searchQuery.projectRids) &&
					searchQuery.projectRids.length > 0) ||
					(Array.isArray(searchQuery.organizationRids) &&
						searchQuery.organizationRids.length > 0));
			const filtered = intervention
				? (await readableEntries(intervention.resources)).filter((item) =>
						hasOrgOrProjectFilter || rest.endsWith("/search")
							? matchesSearchQuery(item, searchQuery)
							: matchesScopeQuery(item, searchQuery),
					)
				: [];
			return json({
				stats: computeStats(filtered),
			});
		}

		const ignoredMatch = rest.match(
			/^\/interventions\/([^/]+)\/(?:compass\/)?resources\/ignored$/,
		);
		if ((method === "POST" || method === "PUT") && ignoredMatch) {
			const interventionRid = decodeSegment(ignoredMatch[1]);
			const intervention = (await reloadInterventionState()).interventions.find((item) => item.rid === interventionRid);
			const payload = (await body()) as Record<string, unknown> | undefined;
			if (!intervention || !isRecord(payload)) return json({ updated: [] });
			const idsToIgnore = Array.isArray(payload.resourceIdsToIgnore)
				? payload.resourceIdsToIgnore.map(String)
				: Array.isArray(payload.idsToIgnore)
					? payload.idsToIgnore.map(String)
					: [];
			const idsToUnignore = Array.isArray(payload.resourceIdsToUnignore)
				? payload.resourceIdsToUnignore.map(String)
				: Array.isArray(payload.idsToUnignore)
					? payload.idsToUnignore.map(String)
					: [];
			await requireEntryWrite(entriesMatching(intervention, [...idsToIgnore, ...idsToUnignore]));
			const updated = await applyIgnoreUpdates(intervention, idsToIgnore, idsToUnignore);
			return json({ updated: updated.map((item) => item.id), stats: computeStats(await readableEntries(intervention.resources)) });
		}

		const statusMatch = rest.match(
			/^\/interventions\/([^/]+)\/resources\/status$/,
		);
		if ((method === "POST" || method === "PUT") && statusMatch) {
			const interventionRid = decodeSegment(statusMatch[1]);
			const intervention = findIntervention(interventionRid);
			const payload = (await body()) as Record<string, unknown> | undefined;
			if (!intervention || !isRecord(payload)) return json({});
			const completeSet = new Set(
				Array.isArray(payload.resourceIdsToSetComplete)
					? payload.resourceIdsToSetComplete.map(String)
					: Array.isArray(payload.idsToSetComplete)
						? payload.idsToSetComplete.map(String)
						: [],
			);
			const pendingSet = new Set(
				Array.isArray(payload.resourceIdsToSetPending)
					? payload.resourceIdsToSetPending.map(String)
					: Array.isArray(payload.idsToSetPending)
						? payload.idsToSetPending.map(String)
						: [],
			);
			await requireEntryWrite(entriesMatching(intervention, [...completeSet, ...pendingSet]));
			const now = new Date().toISOString();
			let updated = false;
			for (const resource of intervention.resources) {
				if (completeSet.has(resource.id)) {
					resource.status = "COMPLETE";
					resource.lastUpdatedAt = now;
					resource.timeline.push({
						kind: "InterventionEntryStatusUpdate",
						time: now,
						userId: defaultAdminId(),
						status: "COMPLETE",
					});
					updated = true;
				} else if (pendingSet.has(resource.id)) {
					resource.status = "PENDING";
					resource.lastUpdatedAt = now;
					resource.timeline.push({
						kind: "InterventionEntryStatusUpdate",
						time: now,
						userId: defaultAdminId(),
						status: "PENDING",
					});
					updated = true;
				}
			}
			if (updated) await saveInterventionState();
			return json({});
		}

		const reassignMatch = rest.match(
			/^\/interventions\/([^/]+)\/(?:compass\/)?resources\/(?:bulkReassign|reassign(?:\/([^/]+))?)$/,
		);
		if ((method === "POST" || method === "PUT") && reassignMatch) {
			await reloadInterventionState();
			const interventionRid = decodeSegment(reassignMatch[1]);
			const singleResourceId = reassignMatch[2]
				? decodeSegment(reassignMatch[2])
				: undefined;
			const intervention = (await reloadInterventionState()).interventions.find((item) => item.rid === interventionRid);
			const payload = (await body()) as Record<string, unknown> | undefined;
			if (!intervention) return json({ updated: [] });
			const named = isRecord(payload) ? payload.resourceIds ?? payload.compassRids : undefined;
			const targetIds = new Set<string>(
				singleResourceId
					? [singleResourceId]
					: Array.isArray(named)
						? named.map(String)
						: intervention.resources.map((resource) => resource.id),
			);
			const assigneeIds =
				isRecord(payload) && Array.isArray(payload.assignees ?? payload.assigneeIds)
					? ((payload.assignees ?? payload.assigneeIds) as unknown[]).map(String)
					: Array.isArray(payload)
						? payload.map(String)
						: [defaultAdminId()];
			await requireEntryWrite(entriesMatching(intervention, [...targetIds]));
			const now = new Date().toISOString();
			const updated: string[] = [];
			for (const resource of intervention.resources) {
				if (!targetIds.has(resource.id) && !targetIds.has(resource.compassRid)) continue;
				resource.assigneeIds =
					assigneeIds.length > 0 ? assigneeIds : [defaultAdminId()];
				resource.assigneeHeuristic = "MANUALLY_ASSIGNED";
				resource.lastUpdatedAt = now;
				resource.timeline.push({
					kind: "InterventionAssigneeUpdate",
					time: now,
					userId: defaultAdminId(),
					assigneeIds: resource.assigneeIds,
					assigneeHeuristic: "MANUALLY_ASSIGNED",
					isFirstAssign: false,
				});
				updated.push(resource.id);
			}
			if (updated.length > 0) await saveInterventionState();
			return json({ updated, assignees: assigneeIds });
		}

		const orgSummaryMatch = rest.match(
			/^\/operators\/interventions\/([^/]+)\/organizations-summary(?:\/(v2|v3))?$/,
		);
		if (method === "POST" && orgSummaryMatch) {
			const interventionRid = decodeSegment(orgSummaryMatch[1]);
			const intervention = (await operatorInterventions()).find((item) => item.rid === interventionRid);
			if (!intervention) return resourceNotFound("Default:NotFound", { interventionRid });
			const payload = (await body()) as Record<string, unknown> | undefined;
			const requestedOrgs =
				isRecord(payload) && Array.isArray(payload.organizations)
					? payload.organizations.map(String)
					: [org.rid];
			const orgIds = requestedOrgs.length > 0 ? requestedOrgs : [org.rid];
			const organizations: Record<string, unknown> = {};
			for (const orgId of orgIds) {
				const orgResources = intervention
					? intervention.resources.filter(
							(item) => item.organizationRid === orgId,
						)
					: [];
				const orgStats = computeStats(orgResources);
				const byType: Record<string, InterventionStats> = {};
				for (const item of orgResources) {
					byType[item.compassResourceType] = computeStats(
						orgResources.filter(
							(r) => r.compassResourceType === item.compassResourceType,
						),
					);
				}
				organizations[orgId] = {
					...orgStats,
					resourceTypeStats:
						intervention?.entryType === "COMPASS"
							? {
									type: "multipleResourceTypes",
									multipleResourceTypes: byType,
								}
							: {
									type: "singleResourceType",
									singleResourceType:
										intervention?.entryType ?? "DATASET_AND_BRANCH",
								},
				};
			}
			return json({
				organizations,
				aggregateStats: computeStats(intervention?.resources ?? []),
			});
		}

		const orgProjectSummaryMatch = rest.match(
			/^\/operators\/interventions\/([^/]+)\/organizations-summary\/v3\/([^/]+)(?:\/([^/]+))?$/,
		);
		if (method === "POST" && orgProjectSummaryMatch) {
			const interventionRid = decodeSegment(orgProjectSummaryMatch[1]);
			const organizationRid = decodeSegment(orgProjectSummaryMatch[2]);
			const resourceType = orgProjectSummaryMatch[3]
				? decodeSegment(orgProjectSummaryMatch[3])
				: undefined;
			const intervention = (await operatorInterventions()).find((item) => item.rid === interventionRid);
			if (!intervention) return resourceNotFound("Default:NotFound", { interventionRid });
			const orgResources = intervention.resources.filter(
				(item) => item.organizationRid === organizationRid,
			);
			if (!resourceType) {
				const entryType = intervention?.entryType ?? "COMPASS";
				return json({
					[entryType]: computeStats(orgResources),
				});
			}
			const matching = orgResources.filter(
				(item) =>
					item.compassResourceType === resourceType ||
					intervention?.entryType === resourceType ||
					resourceType === "COMPASS",
			);
			const projectStats: Record<string, InterventionStats> = {};
			for (const item of matching) {
				projectStats[item.projectRid] = computeStats(
					matching.filter((r) => r.projectRid === item.projectRid),
				);
			}
			return json(projectStats);
		}

		const exportMatch = rest.match(
			/^\/operators\/interventions\/([^/]+)\/organizations-summary\/export$/,
		);
		if (method === "POST" && exportMatch) {
			const interventionRid = decodeSegment(exportMatch[1]);
			const intervention = (await operatorInterventions()).find((item) => item.rid === interventionRid);
			if (!intervention) return resourceNotFound("Default:NotFound", { interventionRid });
			const payload = (await body()) as Record<string, unknown> | undefined;
			const requested = isRecord(payload) && Array.isArray(payload.organizations) ? payload.organizations.map(String) : null;
			const rows = [
				"intervention_rid,resource_id,resource_type,project_rid,organization_rid,status,ignored",
				...(intervention?.resources ?? []).filter((resource) => !requested || requested.includes(resource.organizationRid)).map(
					(r) =>
						`${intervention?.rid},${r.id},${r.compassResourceType},${r.projectRid},${r.organizationRid},${r.status},${Boolean(r.ignored)}`,
				),
			].join("\n");
			return new Response(rows, {
				status: 200,
				headers: {
					"content-type": "application/octet-stream",
					"content-disposition": `attachment; filename="${intervention?.key ?? "intervention"}-summary.zip"`,
				},
			});
		}

		return undefined;
	},
};

export default svc;

onDemoPurge(() => {
	const seeded = new Set(["ri.interventions.main.intervention.python-39-upgrade", "ri.interventions.main.intervention.legacy-egress-tls", "ri.interventions.main.intervention.osv2-migration"]);
	const kept = state.interventions.filter((item) => !seeded.has(item.rid));
	if (kept.length === state.interventions.length) return;
	state.interventions = kept;
	return saveInterventionState();
});
