import { pg, transaction } from "../db";
import { buildRuns } from "../lib/build-runs";
import { assertAccess, READ, readabilityFor, requireWrite, WRITE } from "../lib/access";
import { conflict, endpointNotFound } from "../lib/conjure";
import { persistentMap } from "../lib/persistent-state";
import {
	branches,
	byRid,
	childrenOf,
	schemas,
	me,
	now,
	scheduleFlush,
	type Resource,
	resources,
} from "../lib/store";
import { type Ctx, json, type Service } from "../router";
import { startRun } from "./build2";
import { lintableSchedules } from "./scheduler";

const prefix = "/foundry-templates/api";

type Artifact = {
	rid: string;
	displayName: string;
	displayVersion: string | null;
	path: string;
	relativePath: string;
	isIgnored: boolean;
};
type Manifest = {
	rid: string;
	templateRid: string;
	rootRid: string;
	version: string;
	name: string;
	artifacts: Artifact[];
	defaultDeployTargetName: string | null;
	blacklisted: boolean;
	createdBy: string;
	createdAt: string;
	changelog: string;
	changelogBy: string | null;
	changelogAt: string | null;
};
type Config = {
	automatedUpgradesEnabled: boolean;
	allowMajorVersionChanges: boolean;
	allowDowngrades: boolean;
	ignoreDeployedResourcesModifications: boolean;
	ignoreResourcesInMutableState: boolean;
};
type Instance = {
	instanceRid: string;
	templateRid: string;
	templateManifestRid: string;
	templateManfiestRid: string;
	rootRid: string;
	templateVersion: string;
	name: string;
	artifactMappings: Record<string, string>;
	excludedInputs: string[];
	excludedArtifacts: string[];
	mappedInputs: Record<string, string>;
	deployState: string;
	lockState: string;
	resourceMutability: Record<string, string>;
	inputSourceFolders: string[];
	inputPlaceholdersFolder: string | null;
	createdByUserId: string;
	createdTimestamp: string;
	updatedTimestamp: string;
};

type Activity = {
	activityLogEntryRid: string;
	templateInstanceRid: string;
	activity: string;
	userId: string;
	timestamp: string;
	previousVersion: string | null;
	resultingVersion: string;
	comment: string | null;
};
type ArtifactOverride = { overriddenRid: string | null; ignoreExistingResource: boolean };

const { map: activities, save: saveActivities } = await persistentMap<string, Activity[]>(
	"foundry-templates",
	"instance-activity",
);
const { map: postDeployActions, save: savePostDeployActions } = await persistentMap<string, unknown[]>(
	"foundry-templates",
	"instance-post-deploy-actions",
);

const manifests = new Map<string, Manifest>();
const configs = new Map<string, Config>();
const instances = new Map<string, Instance>();

const defaultConfig = (): Config => ({
	automatedUpgradesEnabled: false,
	allowMajorVersionChanges: false,
	allowDowngrades: false,
	ignoreDeployedResourcesModifications: false,
	ignoreResourcesInMutableState: false,
});

const toIso = (value: unknown) =>
	value instanceof Date ? value.toISOString() : String(value);

const readJson = (value: unknown) =>
	typeof value === "string" ? JSON.parse(value) : value;

const load = async () => {
	for (const row of await pg`select * from templates_manifests order by created_at`)
		manifests.set(row.manifest_rid, {
			rid: row.manifest_rid,
			templateRid: row.template_rid,
			rootRid: row.root_rid,
			version: row.version,
			name: row.name,
			artifacts: readJson(row.artifacts),
			defaultDeployTargetName: row.default_deploy_target_name,
			blacklisted: row.blacklisted,
			createdBy: row.created_by,
			createdAt: toIso(row.created_at),
			changelog: row.changelog,
			changelogBy: row.changelog_by,
			changelogAt: row.changelog_at ? toIso(row.changelog_at) : null,
		});
	for (const row of await pg`select template_rid, config from templates_configs`)
		configs.set(row.template_rid, { ...defaultConfig(), ...readJson(row.config) });
	for (const row of await pg`select * from templates_instances order by created_at`)
		instances.set(row.instance_rid, {
			instanceRid: row.instance_rid,
			templateRid: row.template_rid,
			templateManifestRid: row.template_manifest_rid,
			templateManfiestRid: row.template_manifest_rid,
			rootRid: row.root_rid,
			templateVersion: row.template_version,
			name: row.name,
			artifactMappings: readJson(row.artifact_mappings),
			excludedInputs: readJson(row.excluded_inputs),
			excludedArtifacts: readJson(row.excluded_artifacts),
			mappedInputs: readJson(row.mapped_inputs),
			deployState: row.deploy_state,
			lockState: row.lock_state,
			resourceMutability: readJson(row.resource_mutability),
			inputSourceFolders: readJson(row.input_source_folders),
			inputPlaceholdersFolder: row.input_placeholders_folder,
			createdByUserId: row.created_by,
			createdTimestamp: toIso(row.created_at),
			updatedTimestamp: toIso(row.updated_at),
		});
};

await load();

const errorResponse = (status: number, errorName: string, message: string) =>
	json(
		{
			errorCode:
				status === 404
					? "NOT_FOUND"
					: status === 409
						? "CONFLICT"
						: status === 501
							? "INTERNAL"
							: "INVALID_ARGUMENT",
			errorName,
			errorInstanceId: crypto.randomUUID(),
			parameters: { message },
		},
		{ status },
	);

const folderLike = (resource: Resource | undefined) =>
	resource?.type === "compass-folder" || resource?.type === "compass-project";

const pathOf = (resource: Resource) => {
	const names: string[] = [];
	let cur: Resource | undefined = resource;
	while (cur?.parent) {
		names.unshift(cur.name);
		cur = byRid(cur.parent);
	}
	return `/${names.join("/")}`;
};

const descendants = (rootRid: string) => {
	const found: { resource: Resource; relativePath: string }[] = [];
	const walk = (rid: string, trail: string[]) => {
		for (const child of childrenOf(rid)) {
			const next = [...trail, child.name];
			if (folderLike(child)) walk(child.rid, next);
			else found.push({ resource: child, relativePath: next.join("/") });
		}
	};
	walk(rootRid, []);
	return found;
};

const previewOf = (artifact: Artifact, status: string) => ({
	groupRid: artifact.rid,
	rid: artifact.rid,
	displayName: artifact.displayName,
	displayVersion: artifact.displayVersion,
	path: artifact.path,
	status,
	artifactIssues: [],
	userMessage: null,
	dependencies: [],
	isIgnored: artifact.isIgnored,
	deployable: true,
});

const deployPreviewOf = (artifact: Artifact, status = "NEW") => ({
	artifactManifest: {
		artifactRid: artifact.rid,
		displayName: artifact.displayName,
		groupRid: artifact.rid,
		relativePath: artifact.relativePath,
		dependencies: [],
	},
	deployParameters: null,
	status,
});

const artifactOf = (
	resource: Resource,
	relativePath: string,
	isIgnored = false,
): Artifact => ({
	rid: resource.rid,
	displayName: resource.name,
	displayVersion: null,
	path: pathOf(resource),
	relativePath,
	isIgnored,
});

const manifestsOf = (templateRid: string) =>
	[...manifests.values()]
		.filter((manifest) => manifest.templateRid === templateRid)
		.sort((a, b) => a.createdAt.localeCompare(b.createdAt));

const included = (manifest: Manifest) =>
	manifest.artifacts.filter((artifact) => !artifact.isIgnored);

const metadata = (manifest: Manifest) => ({
	templateManifestRid: manifest.rid,
	templateRid: manifest.templateRid,
	templateVersion: manifest.version,
	rootRid: manifest.rootRid,
	name: manifest.name,
	importType: null,
	importedByUserId: null,
	importedAtTimestamp: null,
	createdByUserId: manifest.createdBy,
	createdTimestamp: manifest.createdAt,
	isBlacklisted: manifest.blacklisted,
	defaultDeployTargetName: manifest.defaultDeployTargetName ?? manifest.name,
	artifactManifestRids: included(manifest).map((artifact) => artifact.rid),
	requiredInputArtifactRids: [] as string[],
});

const templatePreview = (manifest: Manifest) => ({
	templateManifestRid: manifest.rid,
	resourcePreviews: included(manifest).map((artifact) => deployPreviewOf(artifact)),
	requiredInputs: [] as unknown[],
	excludedInputs: [] as string[],
	excludedArtifacts: [] as string[],
});

const instancePreview = (manifest: Manifest, instance: Instance) => ({
	...templatePreview(manifest),
	deployedTemplateInstanceRid: instance.instanceRid,
	excludedInputs: instance.excludedInputs,
	excludedArtifacts: instance.excludedArtifacts,
});

const changelogOf = (manifest: Manifest) => ({
	templateManifestRid: manifest.rid,
	markdownContent: manifest.changelog,
	userId: manifest.changelogBy ?? manifest.createdBy,
	timestamp: manifest.createdAt,
	updatedByUserId: manifest.changelogBy,
	updatedAt: manifest.changelogAt,
});

const persist = async (manifest: Manifest) => {
	await pg`insert into templates_manifests
		(manifest_rid, template_rid, root_rid, version, name, artifacts, default_deploy_target_name, blacklisted, created_by, created_at, changelog, changelog_by, changelog_at)
		values (${manifest.rid}, ${manifest.templateRid}, ${manifest.rootRid}, ${manifest.version}, ${manifest.name},
			${JSON.stringify(manifest.artifacts)}::text::jsonb, ${manifest.defaultDeployTargetName}, ${manifest.blacklisted},
			${manifest.createdBy}, ${manifest.createdAt}, ${manifest.changelog}, ${manifest.changelogBy}, ${manifest.changelogAt})
		on conflict (manifest_rid) do update set
			blacklisted = excluded.blacklisted,
			changelog = excluded.changelog,
			changelog_by = excluded.changelog_by,
			changelog_at = excluded.changelog_at`;
};

const persistInstance = async (instance: Instance) => {
	await pg`insert into templates_instances
		(instance_rid, template_rid, template_manifest_rid, root_rid, template_version, name, artifact_mappings, excluded_inputs, excluded_artifacts, mapped_inputs, deploy_state, lock_state, resource_mutability, input_source_folders, input_placeholders_folder, created_by, created_at, updated_at)
		values (${instance.instanceRid}, ${instance.templateRid}, ${instance.templateManifestRid}, ${instance.rootRid}, ${instance.templateVersion}, ${instance.name},
			${JSON.stringify(instance.artifactMappings)}::text::jsonb, ${JSON.stringify(instance.excludedInputs)}::text::jsonb, ${JSON.stringify(instance.excludedArtifacts)}::text::jsonb,
			${JSON.stringify(instance.mappedInputs)}::text::jsonb, ${instance.deployState}, ${instance.lockState}, ${JSON.stringify(instance.resourceMutability)}::text::jsonb,
			${JSON.stringify(instance.inputSourceFolders)}::text::jsonb, ${instance.inputPlaceholdersFolder}, ${instance.createdByUserId}, ${instance.createdTimestamp}, ${instance.updatedTimestamp})
		on conflict (instance_rid) do update set
			template_manifest_rid = excluded.template_manifest_rid,
			root_rid = excluded.root_rid,
			template_version = excluded.template_version,
			name = excluded.name,
			artifact_mappings = excluded.artifact_mappings,
			excluded_inputs = excluded.excluded_inputs,
			excluded_artifacts = excluded.excluded_artifacts,
			mapped_inputs = excluded.mapped_inputs,
			deploy_state = excluded.deploy_state,
			lock_state = excluded.lock_state,
			resource_mutability = excluded.resource_mutability,
			input_source_folders = excluded.input_source_folders,
			input_placeholders_folder = excluded.input_placeholders_folder,
			updated_at = excluded.updated_at`;
};

const str = (value: unknown) =>
	typeof value === "string" ? value.trim() : "";

const stringArray = (value: unknown) =>
	Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];

const stringMap = (value: unknown): Record<string, string> => {
	if (!value || typeof value !== "object" || Array.isArray(value)) return {};
	return Object.fromEntries(
		Object.entries(value).filter(
			(entry): entry is [string, string] => typeof entry[1] === "string",
		),
	);
};

const artifactOverrides = (value: unknown): Record<string, ArtifactOverride> => {
	if (!value || typeof value !== "object" || Array.isArray(value)) return {};
	return Object.fromEntries(
		Object.entries(value).flatMap(([rid, entry]): [string, ArtifactOverride][] => {
			if (typeof entry === "string") return [[rid, { overriddenRid: entry, ignoreExistingResource: false }]];
			if (!entry || typeof entry !== "object") return [];
			return [[rid, { overriddenRid: str(entry.overriddenRid) || null, ignoreExistingResource: entry.ignoreExistingResource === true }]];
		}),
	);
};

const folderName = (body: Record<string, unknown>, fallback: string) =>
	str(body.rootResourceName) || str(body.name) || fallback;

const deployArtifactIds = (body: Record<string, unknown>, manifest: Manifest) => {
	const excluded = new Set(stringArray(body.excludedArtifacts));
	return included(manifest)
		.map((artifact) => artifact.rid)
		.filter((rid) => !excluded.has(rid));
};

const selectedArtifacts = (
	rootRid: string,
	previews: unknown,
): Artifact[] | string => {
	const available = new Map(
		descendants(rootRid).map((item) => [item.resource.rid, item]),
	);
	const list = Array.isArray(previews) ? previews : [];
	const artifacts: Artifact[] = [];
	for (const preview of list) {
		const rid = str(preview?.rid);
		const item = available.get(rid);
		if (!item) return `artifact ${rid} is not under the template root`;
		artifacts.push(
			artifactOf(item.resource, item.relativePath, preview.isIgnored === true),
		);
	}
	return artifacts;
};

const createTemplate = async (body: Record<string, unknown>) => {
	const name = str(body.templateName);
	const root = byRid(str(body.rootRid));
	const parent = byRid(str(body.parentRid));
	if (!name || name.length > 255)
		return errorResponse(400, "FoundryTemplates:InvalidName", "invalid name");
	if (!folderLike(root))
		return errorResponse(
			404,
			"FoundryTemplates:RootNotFound",
			"template root must be a folder or project",
		);
	if (!folderLike(parent))
		return errorResponse(
			404,
			"Compass:NotFound",
			"parent folder not found",
		);
	if (
		childrenOf(parent?.rid ?? "").some(
			(child) => child.name.toLowerCase() === name.toLowerCase(),
		)
	)
		return errorResponse(409, "Compass:DuplicateName", "name already in use");
	const artifacts = selectedArtifacts(root?.rid ?? "", body.artifactPreviews);
	if (typeof artifacts === "string")
		return errorResponse(400, "FoundryTemplates:InvalidArtifact", artifacts);
	const stamp = now();
	const templateRid = `ri.foundry-templates.main.template.${crypto.randomUUID()}`;
	const manifest: Manifest = {
		rid: `ri.foundry-templates.main.template-manifest.${crypto.randomUUID()}`,
		templateRid,
		rootRid: root?.rid ?? "",
		version: "1.0",
		name,
		artifacts,
		defaultDeployTargetName: str(body.defaultDeployTargetName) || name,
		blacklisted: false,
		createdBy: me.id,
		createdAt: stamp,
		changelog: "",
		changelogBy: null,
		changelogAt: null,
	};
	await persist(manifest);
	manifests.set(manifest.rid, manifest);
	resources.push({
		rid: templateRid,
		name,
		type: "template",
		parent: parent?.rid ?? null,
		createdBy: me.id,
		createdAt: stamp,
		updatedAt: stamp,
		description: str(body.templateDescription),
	});
	return json(metadata(manifest));
};

const updateTemplate = async (body: Record<string, unknown>) => {
	const base = manifests.get(str(body.templateManifestRid));
	if (!base)
		return errorResponse(
			404,
			"FoundryTemplates:ManifestNotFound",
			"template manifest not found",
		);
	const version = str(body.templateVersion);
	if (!version)
		return errorResponse(
			400,
			"FoundryTemplates:InvalidVersion",
			"template version is required",
		);
	if (manifestsOf(base.templateRid).some((item) => item.version === version))
		return errorResponse(
			409,
			"FoundryTemplates:VersionExists",
			`version ${version} already exists`,
		);
	const artifacts = selectedArtifacts(base.rootRid, body.artifactPreviews);
	if (typeof artifacts === "string")
		return errorResponse(400, "FoundryTemplates:InvalidArtifact", artifacts);
	const stamp = now();
	const changelog = str(body.changelogEntryString);
	const manifest: Manifest = {
		...base,
		rid: `ri.foundry-templates.main.template-manifest.${crypto.randomUUID()}`,
		version,
		artifacts,
		defaultDeployTargetName:
			str(body.defaultDeployTargetName) || base.defaultDeployTargetName || base.name,
		blacklisted: false,
		createdBy: me.id,
		createdAt: stamp,
		changelog,
		changelogBy: changelog ? me.id : null,
		changelogAt: changelog ? stamp : null,
	};
	await persist(manifest);
	manifests.set(manifest.rid, manifest);
	return json(metadata(manifest));
};

const previewCreate = (rootRid: string) => {
	if (!folderLike(byRid(rootRid)))
		return errorResponse(
			404,
			"FoundryTemplates:RootNotFound",
			"template root must be a folder or project",
		);
	return json({
		artifactPreviews: descendants(rootRid).map((item) =>
			previewOf(artifactOf(item.resource, item.relativePath), "NEW"),
		),
	});
};

const previewUpdate = (manifestRid: string) => {
	const manifest = manifests.get(manifestRid);
	if (!manifest)
		return errorResponse(
			404,
			"FoundryTemplates:ManifestNotFound",
			"template manifest not found",
		);
	const stored = new Map(manifest.artifacts.map((item) => [item.rid, item]));
	const current = descendants(manifest.rootRid);
	const live = new Set(current.map((item) => item.resource.rid));
	const previews = current.map((item) => {
		const artifact = artifactOf(
			item.resource,
			item.relativePath,
			stored.get(item.resource.rid)?.isIgnored ?? false,
		);
		const before = stored.get(item.resource.rid);
		const status = !before
			? "NEW"
			: before.path !== artifact.path || before.displayName !== artifact.displayName
				? "MODIFIED"
				: "UNCHANGED";
		return previewOf(artifact, status);
	});
	for (const artifact of manifest.artifacts)
		if (!live.has(artifact.rid))
			previews.push(previewOf({ ...artifact, isIgnored: true }, "REMOVED"));
	return json(previews);
};

const notFoundManifest = () =>
	errorResponse(
		404,
		"FoundryTemplates:ManifestNotFound",
		"template manifest not found",
	);

const deleteManifest = async (manifestRid: string) => {
	const manifest = manifests.get(manifestRid);
	if (!manifest) return notFoundManifest();
	const lastManifest =
		manifestsOf(manifest.templateRid).filter(
			(item) => item.rid !== manifestRid,
		).length === 0;
	await transaction(async () => {
		await pg`delete from templates_manifests where manifest_rid = ${manifestRid}`;
		if (lastManifest)
			await pg`delete from templates_configs where template_rid = ${manifest.templateRid}`;
	});
	manifests.delete(manifestRid);
	if (manifestsOf(manifest.templateRid).length === 0) {
		const index = resources.findIndex(
			(resource) => resource.rid === manifest.templateRid,
		);
		if (index >= 0) resources.splice(index, 1);
		configs.delete(manifest.templateRid);
	}
	return json({});
};

const instanceMetadata = (instance: Instance) => ({
	instanceRid: instance.instanceRid,
	templateRid: instance.templateRid,
	templateManifestRid: instance.templateManifestRid,
	templateManfiestRid: instance.templateManifestRid,
	rootRid: instance.rootRid,
	templateVersion: instance.templateVersion,
	name: instance.name,
	deployState: instance.deployState,
	lockState: instance.lockState,
	createdByUserId: instance.createdByUserId,
	createdTimestamp: instance.createdTimestamp,
	updatedTimestamp: instance.updatedTimestamp,
	lastUpdatedTimestamp: instance.updatedTimestamp,
	artifactMappings: instance.artifactMappings,
	excludedInputs: instance.excludedInputs,
	excludedArtifacts: instance.excludedArtifacts,
	mappedInputs: instance.mappedInputs,
	inputSourceFolders: instance.inputSourceFolders,
	inputPlaceholdersFolder: instance.inputPlaceholdersFolder,
});

const instanceView = (instance: Instance) => ({
	...instance,
	lastUpdatedTimestamp: instance.updatedTimestamp,
	resourcesMutabilityStates: instance.resourceMutability,
	inputs: Object.values(instance.mappedInputs),
	postDeployActions: postDeployActions.get(instance.instanceRid) ?? [],
});

const instanceStatus = (instance: Instance) => ({
	templateInstanceRid: instance.instanceRid,
	instanceRid: instance.instanceRid,
	deployState: instance.deployState,
	lockState: instance.lockState,
	deployResponses: [
		...Object.entries(instance.artifactMappings)
			.filter(([artifactRid]) => !instance.excludedArtifacts.includes(artifactRid))
			.map(([artifactRid, resourceRid]) => ({ artifactRid, resourceRid, status: "SUCCESS" })),
		...instance.excludedArtifacts.map((artifactRid) => ({ artifactRid, resourceRid: null, status: "EXCLUDED" })),
	].map((response) => ({ ...response, timestamp: instance.updatedTimestamp, message: null })),
});

const recordActivity = async (
	instance: Instance,
	activity: string,
	previousVersion: string | null = null,
	comment: string | null = null,
) => {
	activities.set(instance.instanceRid, [
		{
			activityLogEntryRid: `ri.foundry-templates.main.activity.${crypto.randomUUID()}`,
			templateInstanceRid: instance.instanceRid,
			activity,
			userId: me.id,
			timestamp: now(),
			previousVersion,
			resultingVersion: instance.templateVersion,
			comment,
		},
		...(activities.get(instance.instanceRid) ?? []),
	]);
	await saveActivities();
};

const activityOf = (instance: Instance): Activity[] =>
	activities.get(instance.instanceRid) ?? [
		{
			activityLogEntryRid: `ri.foundry-templates.main.activity.${instance.instanceRid}`,
			templateInstanceRid: instance.instanceRid,
			activity: "DEPLOY",
			userId: instance.createdByUserId,
			timestamp: instance.createdTimestamp,
			previousVersion: null,
			resultingVersion: instance.templateVersion,
			comment: null,
		},
	];

const templateWrite = /^\/templates\/(?:update-created-v2|update-changelog-entry|delete|restore|[^/]+\/blacklist\/[^/]+)$/;
const instanceWrite = /^\/templates\/(?:(?:update|sync)-deployed(?:-async)?|set-.+|update-template-instance-configuration-for-template-instance|delete-instances|upgrade-template-instances-to-target|migrate-entities\/(?:migrate|change-ontology-input))$/;
const rootReads = new Set(["/templates/update-created-v2", "/templates/preview-update-created"]);

const assertReferencesAccessible = async (path: string, references: unknown[]) => {
	const visit = async (value: unknown): Promise<void> => {
		if (typeof value === "string") {
			const manifest = manifests.get(value);
			if (manifest) await assertAccess(manifest.templateRid, templateWrite.test(path) ? WRITE : READ);
			if (manifest && rootReads.has(path)) await assertAccess(manifest.rootRid);
			const instance = instances.get(value);
			if (instance) await assertAccess(instance.rootRid, instanceWrite.test(path) ? WRITE : READ);
			return;
		}
		if (!value || typeof value !== "object") return;
		for (const item of Object.values(value)) await visit(item);
	};
	await visit(references);
};

const visibleInstances = async (matches: (instance: Instance) => boolean) => {
	const readable = await readabilityFor();
	return [...instances.values()].filter((instance) => matches(instance) && readable(instance.rootRid));
};

const copyArtifacts = (
	manifest: Manifest,
	body: Record<string, unknown>,
	rootRid: string,
) => {
	const overrides = artifactOverrides(body.artifactMappingOverrides);
	const artifactMappings: Record<string, string> = {};
	const excluded = new Set(stringArray(body.excludedArtifacts));
	for (const artifact of included(manifest)) {
		if (excluded.has(artifact.rid)) continue;
		const override = overrides[artifact.rid];
		const previous = override?.ignoreExistingResource ? undefined : stringMap(body.existingArtifactMappings)[artifact.rid];
		const existing = override?.overriddenRid ?? previous;
		if (existing) {
			artifactMappings[artifact.rid] = existing;
			continue;
		}
		const stamp = now();
		const rid = `${artifact.rid}.deployed.${crypto.randomUUID()}`;
		artifactMappings[artifact.rid] = rid;
		resources.push({
			rid,
			name: artifact.displayName,
			type: byRid(artifact.rid)?.type ?? "web-link",
			parent: rootRid,
			createdBy: me.id,
			createdAt: stamp,
			updatedAt: stamp,
			description: `Deployed from template ${manifest.name}`,
		});
	}
	return artifactMappings;
};

const installationPrefix = "ri.compass.main.folder.template-installation.";

const deployTemplate = async (body: Record<string, unknown>, activity = "DEPLOY") => {
	const manifest = manifests.get(str(body.templateManifestRid));
	if (!manifest) return notFoundManifest();
	const parent = byRid(str(body.parentRid));
	if (!folderLike(parent))
		return errorResponse(
			404,
			"Compass:NotFound",
			"parent folder not found",
		);
	const stamp = now();
	const inExistingFolder = body.type === "EXISTING";
	const rootRid = inExistingFolder && parent ? parent.rid : `${installationPrefix}${crypto.randomUUID()}`;
	const name = inExistingFolder && parent ? parent.name : folderName(body, manifest.defaultDeployTargetName ?? manifest.name);
	if (!inExistingFolder) resources.push({
		rid: rootRid,
		name,
		type: body.type === "PROJECT" ? "compass-project" : "compass-folder",
		parent: parent?.rid ?? null,
		createdBy: me.id,
		createdAt: stamp,
		updatedAt: stamp,
		description: `Template installation for ${manifest.name}`,
	});
	const instance: Instance = {
		instanceRid: `ri.foundry-templates.main.template-instance.${crypto.randomUUID()}`,
		templateRid: manifest.templateRid,
		templateManifestRid: manifest.rid,
		templateManfiestRid: manifest.rid,
		rootRid,
		templateVersion: manifest.version,
		name,
		artifactMappings: copyArtifacts(manifest, body, rootRid),
		excludedInputs: stringArray(body.excludedInputs),
		excludedArtifacts: stringArray(body.excludedArtifacts),
		mappedInputs: stringMap(body.mappedInputs),
		deployState: "SUCCESS",
		lockState: "UNLOCKED",
		resourceMutability: {},
		inputSourceFolders: [],
		inputPlaceholdersFolder: null,
		createdByUserId: me.id,
		createdTimestamp: stamp,
		updatedTimestamp: stamp,
	};
	instances.set(instance.instanceRid, instance);
	await persistInstance(instance);
	await recordActivity(instance, activity);
	if (body.postDeployActions) await runPostDeploy(instance, body.postDeployActions);
	scheduleFlush();
	return json(instanceView(instance));
};

const compareVersions = (left: string, right: string) =>
	left.localeCompare(right, "en", { numeric: true });

const majorOf = (version: string) => version.replace(/^v/i, "").split(".")[0];

const updateInstance = async (input: Record<string, unknown>, activity: string, isAsync: boolean) => {
	const body = (input.updateDeployedTemplateRequest ?? input) as Record<string, unknown>;
	const instance = instances.get(str(body.deployedTemplateInstanceRid));
	if (!instance)
		return errorResponse(
			404,
			"FoundryTemplates:InstanceNotFound",
			"template instance not found",
		);
	if (instance.lockState === "LOCKED")
		return conflict("FoundryTemplates:TemplateInstanceLocked", { templateInstanceRid: instance.instanceRid });
	const previousVersion = instance.templateVersion;
	const manifest = manifests.get(
		str(body.newTemplateManifestRid) || str(body.templateManifestRid) || instance.templateManifestRid,
	);
	if (!manifest) return notFoundManifest();
	instance.artifactMappings = { ...instance.artifactMappings, ...copyArtifacts(manifest, { ...body, existingArtifactMappings: instance.artifactMappings }, instance.rootRid) };
	instance.templateManifestRid = manifest.rid;
	instance.templateManfiestRid = manifest.rid;
	instance.templateVersion = manifest.version;
	instance.excludedInputs = stringArray(body.excludedInputs);
	instance.excludedArtifacts = stringArray(body.excludedArtifacts);
	instance.mappedInputs = stringMap(body.mappedInputs);
	instance.updatedTimestamp = now();
	instance.deployState = "SUCCESS";
	await persistInstance(instance);
	await recordActivity(instance, activity, previousVersion);
	if (body.postDeployActions) await runPostDeploy(instance, body.postDeployActions);
	scheduleFlush();
	return json({ ...instanceView(instance), deployState: isAsync ? "IN_PROGRESS" : instance.deployState });
};

const postDeployResults = async (rid: string) => {
	const rows = await pg`select results from templates_post_deploy_results where instance_rid = ${rid}`;
	return rows[0]?.results ?? { results: [] };
};

const runPostDeploy = async (instance: Instance, actions: unknown) => {
	const results: unknown[] = [];
	const requested = Array.isArray(actions) ? actions : [];
	postDeployActions.set(instance.instanceRid, requested);
	await savePostDeployActions();
	for (const action of requested) {
		const selected = action?.buildDatasetsAction?.datasetRids;
		const datasetRids = Array.isArray(selected)
			? stringArray(selected)
			: Object.entries(selected ?? {}).flatMap(([rid, enabled]) => enabled ? [instance.artifactMappings[rid] ?? rid] : []);
		for (const datasetRid of datasetRids) {
			if (byRid(datasetRid)?.type !== "dataset") continue;
			const run = await startRun(datasetRid, "master");
			results.push({ type: "ridPostDeployActionResult", ridPostDeployActionResult: { rid: run.buildRid } });
		}
	}
	await pg`insert into templates_post_deploy_results (instance_rid, results) values (${instance.instanceRid}, ${JSON.stringify({ results })}::text::jsonb) on conflict (instance_rid) do update set results = excluded.results`;
	return results;
};

const deployPlan = (body: Record<string, unknown>) => {
	const manifest = manifests.get(str(body.templateManifestRid));
	if (!manifest) return notFoundManifest();
	const excluded = new Set(stringArray(body.excludedArtifacts));
	const instance = instances.get(str(body.deployedTemplateInstanceRid));
	const overrides = artifactOverrides(body.artifactMappingOverrides);
	const resourceDeployPlans = Object.fromEntries(
		included(manifest).map((artifact) => {
			const previous = instance?.artifactMappings[artifact.rid] ?? null;
			const override = overrides[artifact.rid];
			const kept = previous && !override?.ignoreExistingResource ? "UPDATE_EXISTING" : "DEPLOY_NEW";
			const deployAction = excluded.has(artifact.rid) ? "EXCLUDED" : override?.overriddenRid ? "UPDATE_OVERRIDDEN" : kept;
			return [
				artifact.rid,
				{
					artifactRid: artifact.rid,
					deployAction,
					previouslyDeployedResource: previous,
					resourcesToBeTrashed: [],
					reasons: [],
				},
			];
		}),
	);
	return json({
		deployPlan: { resourceDeployPlans },
		artifactMappingOverrides: body.artifactMappingOverrides ?? {},
		suggestedOverridableArtifacts: deployArtifactIds(body, manifest),
	});
};

const handle = async (ctx: Ctx) => {
	const { method, url } = ctx;
	const path = ctx.path.slice(prefix.length);
	const parts = path.split("/").filter(Boolean).map(decodeURIComponent);
	if (parts[0] !== "templates") return undefined;
	const [, a, b, c, d] = parts;
	const count = parts.length;
	await assertReferencesAccessible(path, [parts, method === "GET" || path === "/templates/import" ? null : await ctx.body()]);

	if (method === "POST" && path === "/templates/generate-template-bundle") {
		const body = await ctx.body();
		const manifest = manifests.get(str(body?.templateManifestRid));
		if (!manifest || manifest.templateRid !== body?.templateRid) return notFoundManifest();
		const artifacts = included(manifest);
		const bundle = new Bun.Archive({
			"manifest.json": JSON.stringify({ ...metadata(manifest), changelog: manifest.changelog, artifacts }),
		}, { compress: "gzip" });
		return new Response(await bundle.blob(), { headers: { "content-type": "application/octet-stream" } });
	}

	if (
		method === "POST" &&
		["/templates/deploy", "/templates/deploy-async", "/templates/deploy-async-v2"].includes(path)
	)
		return deployTemplate(await ctx.body());
	if (
		method === "POST" &&
		[
			"/templates/update-deployed",
			"/templates/update-deployed-async",
			"/templates/sync-deployed",
			"/templates/sync-deployed-async",
		].includes(path)
	)
		return updateInstance(await ctx.body(), path.startsWith("/templates/sync") ? "SYNC_DEPLOYED" : "UPDATE_DEPLOYED", path.endsWith("-async"));
	if (method === "POST" && path === "/templates/get-deploy-plan")
		return deployPlan(await ctx.body());
	if (method === "POST" && ["/templates/get-deployable-artifacts-given-exluded-artifacts", "/templates/get-deployable-artifacts-given-exluded-artifacts-v2"].includes(path)) {
		const body = await ctx.body();
		const manifest = manifests.get(str(body?.templateManifestRid));
		if (!manifest) return notFoundManifest();
		const excluded = new Set(stringArray(body?.excludedArtifacts));
		return json({ excludedArtifacts: included(manifest).filter((artifact) => excluded.has(artifact.rid)).map((artifact) => artifact.rid), deployableArtifacts: deployArtifactIds(body, manifest) });
	}
	if (method === "POST" && path === "/templates/create-deployed-instance-from-existing-resources")
		return deployTemplate(await ctx.body(), "CREATE_INSTANCE_FROM_EXISTING_RESOURCES");
	if (method === "POST" && path === "/templates/create-unmapped-input-datasets") {
		const body = await ctx.body();
		const rootRid = str(body?.rootFolderRid);
		if (!folderLike(byRid(rootRid))) return errorResponse(404, "FoundryTemplates:RootNotFound", "folder not found");
		const createdDatasets: Record<string, string> = {};
		for (const [inputRid, input] of Object.entries(body?.unmappedInputs ?? {})) {
			const spec = input as { datasetName?: string; schema?: { fields?: { name: string; type: string; nullable?: boolean }[] } };
			const rid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
			const stamp = now();
			resources.push({ rid, name: spec.datasetName || byRid(inputRid)?.name || inputRid, type: "dataset", parent: rootRid, createdBy: me.id, createdAt: stamp, updatedAt: stamp });
			branches.push({ id: "master", rid: `ri.foundry-catalog.main.branch.${crypto.randomUUID()}`, datasetRid: rid, parentBranchId: null, createdAt: stamp });
			if (Array.isArray(spec.schema?.fields)) schemas.push({ datasetRid: rid, branchId: "master", fields: spec.schema.fields.map((field) => ({ name: field.name, type: field.type, nullable: field.nullable ?? true })) });
			createdDatasets[inputRid] = rid;
		}
		scheduleFlush();
		return json({ createdDatasets });
	}
	if (method === "POST" && path === "/templates/upgrade-template-instances-to-target") {
		const body = await ctx.body();
		const manifest = manifests.get(str(body?.targetTemplateManifestRid));
		if (!manifest || manifest.templateRid !== str(body?.templateRid)) return notFoundManifest();
		const eligible = stringArray(body?.templateInstanceRidsToUpgrade).flatMap((rid) => {
			const instance = instances.get(rid);
			if (!instance || instance.templateRid !== manifest.templateRid || instance.lockState === "LOCKED") return [];
			if (instance.deployState !== "SUCCESS" && !body?.upgradeFailedInstances) return [];
			if (majorOf(instance.templateVersion) !== majorOf(manifest.version) && !body?.allowMajorVersionsChange) return [];
			const order = compareVersions(manifest.version, instance.templateVersion);
			return order === 0 || (order < 0 && !body?.allowDowngrades) ? [] : [instance];
		});
		for (const instance of eligible) await requireWrite(instance.rootRid);
		for (const instance of eligible) {
			const previousVersion = instance.templateVersion;
			instance.artifactMappings = { ...instance.artifactMappings, ...copyArtifacts(manifest, { excludedArtifacts: instance.excludedArtifacts, existingArtifactMappings: instance.artifactMappings }, instance.rootRid) };
			instance.templateManifestRid = manifest.rid;
			instance.templateManfiestRid = manifest.rid;
			instance.templateVersion = manifest.version;
			instance.deployState = "SUCCESS";
			instance.updatedTimestamp = now();
			await persistInstance(instance);
			await recordActivity(instance, "UPDATE_DEPLOYED", previousVersion);
		}
		scheduleFlush();
		return json({ deployedTemplateInstancesToUpgrade: eligible.map(instanceView) });
	}
	if (method === "POST" && ["/templates/preview-multi-deploy", "/templates/multi-deploy", "/templates/multi-deploy-v2"].includes(path)) {
		const body = await ctx.body();
		const requests = Array.isArray(body) ? body : body?.deployRequests ?? body?.deployTemplateRequests ?? [];
		if (!Array.isArray(requests) || !requests.length) return errorResponse(400, "FoundryTemplates:InvalidArtifact", "deploy requests required");
		const results = [];
		for (const request of requests) {
			const manifest = manifests.get(str(request?.templateManifestRid));
			if (!manifest) return notFoundManifest();
			if (path === "/templates/preview-multi-deploy") { results.push(templatePreview(manifest)); continue; }
			const response = await deployTemplate(request);
			if (response.status !== 200) return response;
			results.push(await response.json());
		}
		return json(path === "/templates/preview-multi-deploy" ? { previews: results } : { instances: results });
	}
	if (method === "GET" && count === 3 && b === "export") {
		const manifest = manifests.get(a ?? "");
		if (!manifest) return notFoundManifest();
		const archive = new Bun.Archive({ "manifest.json": JSON.stringify(manifest) }, { compress: "gzip" });
		return new Response(await archive.bytes(), { headers: { "content-type": "application/octet-stream" } });
	}
	if (method === "POST" && path === "/templates/import") {
		const parent = byRid(url.searchParams.get("parent") ?? "");
		if (!folderLike(parent)) return errorResponse(404, "Compass:NotFound", "parent folder not found");
		try {
			const archive = new Bun.Archive(await ctx.req.arrayBuffer());
			const entries = await archive.files();
			const entry = entries.get("manifest.json");
			if (!entry) return errorResponse(400, "FoundryTemplates:InvalidArtifact", "manifest.json missing");
			const source = JSON.parse(await entry.text());
			if (!Array.isArray(source.artifacts) || !str(source.name) || !str(source.version)) return errorResponse(400, "FoundryTemplates:InvalidArtifact", "invalid manifest");
			const manifest: Manifest = { ...source, rid: `ri.foundry-templates.main.template-manifest.${crypto.randomUUID()}`, templateRid: `ri.foundry-templates.main.template.${crypto.randomUUID()}`, createdAt: now(), createdBy: me.id, blacklisted: false };
			await persist(manifest);
			manifests.set(manifest.rid, manifest);
			resources.push({ rid: manifest.templateRid, name: manifest.name, type: "template", parent: parent?.rid ?? null, createdBy: me.id, createdAt: manifest.createdAt, updatedAt: manifest.createdAt });
			scheduleFlush();
			return json(metadata(manifest));
		} catch {
			return errorResponse(400, "FoundryTemplates:InvalidArtifact", "invalid template archive");
		}
	}
	if (method === "POST" && path === "/templates/restore") {
		const body = await ctx.body();
		const manifest = manifests.get(str(body?.templateManifestRid));
		if (!manifest) return notFoundManifest();
		manifest.blacklisted = false;
		await persist(manifest);
		return json(metadata(manifest));
	}

	if (method === "POST" && path === "/templates/create-v2")
		return createTemplate(await ctx.body());
	if (method === "POST" && path === "/templates/update-created-v2")
		return updateTemplate(await ctx.body());
	if (method === "POST" && path === "/templates/preview-update-created")
		return previewUpdate(str((await ctx.body())?.templateManifestRid));
	if (method === "GET" && count === 3 && b === "preview-create-v2")
		return previewCreate(a ?? "");

	if (method === "GET" && count === 3 && a === "manifests") {
		const manifest = manifests.get(b ?? "");
		if (!manifest) return notFoundManifest();
		return json({ ...metadata(manifest), ...templatePreview(manifest) });
	}
	if (method === "GET" && count === 3 && b === "preview-deploy") {
		const manifest = manifests.get(a ?? "");
		return manifest ? json(templatePreview(manifest)) : notFoundManifest();
	}
	if (method === "GET" && count === 5 && b === "template-instance" && d === "preview-update-deployed") {
		const manifest = manifests.get(a ?? "");
		const instance = instances.get(c ?? "");
		if (!manifest) return notFoundManifest();
		if (!instance)
			return errorResponse(404, "FoundryTemplates:InstanceNotFound", "template instance not found");
		return json(instancePreview(manifest, instance));
	}
	if (method === "GET" && count === 3 && b === "preview-sync-deployed") {
		const instance = instances.get(a ?? "");
		if (!instance)
			return errorResponse(404, "FoundryTemplates:InstanceNotFound", "template instance not found");
		const manifest = manifests.get(instance.templateManifestRid);
		return manifest ? json(instancePreview(manifest, instance)) : notFoundManifest();
	}
	if (method === "POST" && path === "/templates/preview-deploy-v2") {
		const manifest = manifests.get(str((await ctx.body())?.templateManifestRid));
		return manifest ? json(templatePreview(manifest)) : notFoundManifest();
	}
	if (method === "POST" && ["/templates/preview-update-deployed-v2", "/templates/preview-sync-deployed-v2"].includes(path)) {
		const body = await ctx.body();
		const instance = instances.get(str(body?.deployedTemplateInstanceRid));
		if (!instance) return errorResponse(404, "FoundryTemplates:InstanceNotFound", "template instance not found");
		const manifest = manifests.get(str(body?.newTemplateManifestRid) || str(body?.templateManifestRid) || instance.templateManifestRid);
		return manifest ? json(instancePreview(manifest, instance)) : notFoundManifest();
	}
	if (method === "GET" && count === 3 && b === "changelogs") {
		const manifest = manifests.get(a ?? "");
		return manifest ? json([changelogOf(manifest)]) : notFoundManifest();
	}
	if (method === "POST" && path === "/templates/update-changelog-entry") {
		const body = await ctx.body();
		const manifest = manifests.get(str(body?.templateManifestRid));
		if (!manifest) return notFoundManifest();
		manifest.changelog = typeof body.markdownContent === "string" ? body.markdownContent : "";
		manifest.changelogBy = me.id;
		manifest.changelogAt = now();
		await persist(manifest);
		return json(changelogOf(manifest));
	}
	if (method === "DELETE" && path === "/templates/delete")
		return deleteManifest(str((await ctx.body())?.templateManifestRid));
	if (method === "POST" && count === 4 && b === "blacklist") {
		const manifest = manifests.get(a ?? "");
		if (!manifest) return notFoundManifest();
		manifest.blacklisted = c === "true";
		await persist(manifest);
		return json({});
	}

	if (method === "GET" && count === 3 && b === "manifestsMetadata") {
		const items = manifestsOf(a ?? "");
		return items.length
			? json(items.map(metadata))
			: errorResponse(404, "FoundryTemplates:TemplateNotFound", "template not found");
	}
	if (method === "GET" && count === 3 && b === "manifestsWithBlacklist") {
		const items = manifestsOf(a ?? "");
		return items.length
			? json(items.map(metadata))
			: errorResponse(404, "FoundryTemplates:TemplateNotFound", "template not found");
	}
	if (method === "GET" && count === 3 && b === "manifestsAnyStatus") {
		const items = manifestsOf(a ?? "");
		return items.length
			? json(items.map(metadata))
			: errorResponse(404, "FoundryTemplates:TemplateNotFound", "template not found");
	}
	if (method === "GET" && count === 3 && b === "manifests")
		return json(
			manifestsOf(a ?? "")
				.filter((manifest) => !manifest.blacklisted)
				.map(metadata),
		);
	if (method === "GET" && count === 3 && b === "latestManifestMetadata") {
		const latest = manifestsOf(a ?? "")
			.filter((manifest) => !manifest.blacklisted)
			.at(-1);
		return latest
			? json(metadata(latest))
			: errorResponse(404, "FoundryTemplates:ManifestNotFound", "no manifest");
	}
	if (method === "GET" && count === 3 && b === "manifestMetadata") {
		const version = url.searchParams.get("templateVersion");
		const found = manifestsOf(a ?? "").find(
			(manifest) => manifest.version === version,
		);
		return found ? json(metadata(found)) : notFoundManifest();
	}

	if (method === "GET" && a === "get-template-configuration-for-template" && b)
		return json({
			templateRid: b,
			deploymentConfiguration: configs.get(b) ?? defaultConfig(),
		});
	if (method === "POST" && path === "/templates/update-template-configuration-for-template") {
		const body = await ctx.body();
		const templateRid = str(body?.templateConfiguration?.templateRid);
		if (!templateRid || manifestsOf(templateRid).length === 0)
			return errorResponse(404, "FoundryTemplates:TemplateNotFound", templateRid);
		const next = {
			...defaultConfig(),
			...configs.get(templateRid),
			...(body.templateConfiguration.deploymentConfiguration ?? {}),
		};
		await pg`insert into templates_configs (template_rid, config) values (${templateRid}, ${JSON.stringify(next)}::text::jsonb)
			on conflict (template_rid) do update set config = excluded.config`;
		configs.set(templateRid, next);
		return json({});
	}

	if (method === "POST" && ["/templates/set-template-instance-input-source-folders", "/templates/set-template-instance-input-placeholders-folder"].includes(path)) {
		const body = await ctx.body();
		const instance = instances.get(str(body?.templateInstanceRid));
		if (!instance) return errorResponse(404, "FoundryTemplates:InstanceNotFound", "template instance not found");
		const folders = path.endsWith("source-folders") ? stringArray(body?.inputSourceFolders) : body?.inputPlaceholdersFolder == null ? [] : [str(body.inputPlaceholdersFolder)];
		if (folders.some((rid) => !folderLike(byRid(rid)))) return errorResponse(404, "FoundryTemplates:RootNotFound", "folder not found");
		if (path.endsWith("source-folders")) instance.inputSourceFolders = folders;
		else instance.inputPlaceholdersFolder = folders[0] ?? null;
		instance.updatedTimestamp = now();
		await persistInstance(instance);
		await recordActivity(instance, path.endsWith("source-folders") ? "MODIFY_INPUT_SOURCE_FOLDERS" : "MODIFY_INPUT_PLACEHOLDERS_FOLDER");
		return json({});
	}
	if (method === "POST" && path === "/templates/set-template-instance-lock-state") {
		const body = await ctx.body();
		const instance = instances.get(str(body?.templateInstanceRid) || str(body?.deployedTemplateInstanceRid));
		if (!instance)
			return errorResponse(404, "FoundryTemplates:InstanceNotFound", "template instance not found");
		instance.lockState = str(body?.lockState) || (instance.lockState === "LOCKED" ? "UNLOCKED" : "LOCKED");
		instance.updatedTimestamp = now();
		await persistInstance(instance);
		await recordActivity(instance, instance.lockState === "LOCKED" ? "LOCK" : "UNLOCK", null, str(body?.lockStateChangeComment) || null);
		return json(instanceView(instance));
	}
	if (method === "POST" && path === "/templates/set-deployed-resources-mutability-state") {
		const body = await ctx.body();
		const instance = instances.get(str(body?.templateInstanceRid) || str(body?.deployedTemplateInstanceRid));
		if (!instance)
			return errorResponse(404, "FoundryTemplates:InstanceNotFound", "template instance not found");
		instance.resourceMutability = { ...instance.resourceMutability, ...stringMap(body?.resourcesMutabilityStates ?? body?.resourceMutability ?? body?.resourceMutabilities) };
		instance.updatedTimestamp = now();
		await persistInstance(instance);
		await recordActivity(instance, "MODIFY_RESOURCES_MUTABILITY");
		return json({ resourcesMutabilityStates: instance.resourceMutability });
	}
	if (method === "POST" && path === "/templates/get-deployed-resources-modifications") {
		const body = await ctx.body();
		const instance = instances.get(str(body?.templateInstanceRid));
		if (!instance) return errorResponse(404, "FoundryTemplates:InstanceNotFound", "template instance not found");
		const manifest = manifests.get(instance.templateManifestRid);
		if (!manifest) return notFoundManifest();
		const resourcesModifications = Object.fromEntries(manifest.artifacts.flatMap((artifact) => {
			const rid = instance.artifactMappings[artifact.rid];
			if (!rid) return [];
			const resource = byRid(rid);
			const changed = !resource ? "Resource deleted" : resource.name !== artifact.displayName ? "Resource renamed" : null;
			return changed ? [[rid, { rid, modifications: [{ description: changed }] }]] : [];
		}));
		return json({ resourcesModifications });
	}
	if (method === "POST" && path === "/templates/validate-input-mapping") {
		const body = await ctx.body();
		const manifest = manifests.get(str(body?.templateManifestRid));
		if (!manifest) return notFoundManifest();
		const input = byRid(str(body?.inputArtifactRid));
		const mapped = byRid(str(body?.mappedRid));
		return json({ mappingIsValid: Boolean(input && mapped && input.type === mapped.type), valid: Boolean(input && mapped && input.type === mapped.type), issues: [] });
	}
	if (method === "POST" && path === "/templates/detect-existing-resources") {
		const body = await ctx.body();
		const manifest = manifests.get(str(body?.templateManifestRid));
		if (!manifest) return notFoundManifest();
		const candidates = descendants(str(body?.installationRootRid));
		const selected = new Set(stringArray(body?.artifactRidsToDetect));
		const artifactMappingOverrides = Object.fromEntries(included(manifest).flatMap((artifact) => {
			if (selected.size && !selected.has(artifact.rid)) return [];
			const match = candidates.find((candidate) => candidate.relativePath === artifact.relativePath && candidate.resource.type === byRid(artifact.rid)?.type);
			return match ? [[artifact.rid, match.resource.rid]] : [];
		}));
		return json({ detectedOverrides: artifactMappingOverrides, artifactsForWhichNoResourceWasDetected: included(manifest).map((artifact) => artifact.rid).filter((rid) => !artifactMappingOverrides[rid]), artifactsRequiringManualOverride: [] });
	}
	if (method === "POST" && a === "external-resources" && b) {
		const body = await ctx.body();
		const internal = new Set([b, ...descendants(b).map((item) => item.resource.rid)]);
		return json(stringArray(body).filter((rid) => byRid(rid) && !internal.has(rid)));
	}
	if (method === "DELETE" && path === "/templates/delete-instances") {
		const body = await ctx.body();
		const results = [];
		for (const rid of stringArray(body?.templateInstanceRids)) {
			const instance = instances.get(rid);
			if (!instance) { results.push({ templateInstanceRid: rid, result: "FAILURE" }); continue; }
			await pg`delete from templates_instances where instance_rid = ${rid}`;
			if (body?.deleteResourceAction === "DELETE") {
				const deployed = new Set(Object.values(instance.artifactMappings).filter((resourceRid) => resourceRid.includes(".deployed.") && byRid(resourceRid)?.parent === instance.rootRid));
				const remove = instance.rootRid.startsWith(installationPrefix)
					? new Set([instance.rootRid, ...descendants(instance.rootRid).map((item) => item.resource.rid)])
					: deployed;
				for (let index = resources.length - 1; index >= 0; index--) if (remove.has(resources[index].rid)) resources.splice(index, 1);
				scheduleFlush();
			}
			instances.delete(rid);
			activities.delete(rid);
			postDeployActions.delete(rid);
			results.push({ templateInstanceRid: rid, result: "SUCCESS" });
		}
		await Promise.all([saveActivities(), savePostDeployActions()]);
		return json({ results });
	}
	if (method === "GET" && a === "get-template-instance-configuration-for-template-instance" && b) {
		if (!instances.has(b)) return errorResponse(404, "FoundryTemplates:InstanceNotFound", "template instance not found");
		const rows = await pg`select config from templates_instance_configs where instance_rid = ${b}`;
		return json(rows[0]?.config ?? { templateInstanceRid: b, templateDeploymentConfiguration: defaultConfig() });
	}
	if (method === "POST" && path === "/templates/update-template-instance-configuration-for-template-instance") {
		const config = (await ctx.body())?.templateInstanceConfiguration;
		const rid = str(config?.templateInstanceRid);
		if (!instances.has(rid)) return errorResponse(404, "FoundryTemplates:InstanceNotFound", "template instance not found");
		await pg`insert into templates_instance_configs (instance_rid, config) values (${rid}, ${JSON.stringify(config)}::text::jsonb) on conflict (instance_rid) do update set config = excluded.config`;
		return json({});
	}
	if (method === "POST" && path.startsWith("/templates/migrate-entities/")) {
		const body = await ctx.body();
		const action = path.slice("/templates/migrate-entities/".length);
		const key = action === "preview" ? "individualPreviewEntityMigrationRequests" : action === "migrate" ? "individualEntityMigrationRequests" : "individualChangeOntologyInputRequests";
		if (!["preview", "migrate", "change-ontology-input"].includes(action)) return undefined;
		const requests = body?.[key];
		if (!Array.isArray(requests)) return errorResponse(400, "Default:InvalidArgument", "migration requests must be an array");
		const responses = [];
		const migrations = [];
		for (const entry of requests) {
			const request = entry?.previewOntologyMigrationRequest ?? entry?.migrateOntologyRequest ?? entry?.changeOntologyInputRequest ?? entry;
			const instance = instances.get(str(request?.templateInstanceRid));
			if (!instance) return errorResponse(404, "FoundryTemplates:InstanceNotFound", "template instance not found");
			const source = str(request?.sourceOntologyRid);
			const target = str(request?.targetOntologyRid);
			if (!source || !target) return errorResponse(400, "Default:InvalidArgument", "source and target ontology are required");
			const manifest = manifests.get(instance.templateManifestRid);
			if (!manifest) return notFoundManifest();
			await assertAccess(instance.rootRid, action === "preview" ? READ : WRITE);
			migrations.push({ instance, source, target, manifest });
		}
		for (const { instance, source, target, manifest } of migrations) {
			const generated = included(manifest).filter((artifact) => instance.artifactMappings[artifact.rid]).map((artifact) => ({
				rid: instance.artifactMappings[artifact.rid],
				displayName: byRid(instance.artifactMappings[artifact.rid])?.name ?? artifact.displayName,
				sourceRid: artifact.rid,
			}));
			if (action === "preview") responses.push({ type: "previewOntologyMigrationResponse", previewOntologyMigrationResponse: { templatesGeneratedOntologyResources: generated, userCreatedOntologyResources: [], sourceOntologyRid: source, targetOntologyRid: target } });
			else if (action === "migrate") {
				instance.mappedInputs = { ...instance.mappedInputs, [source]: target };
				instance.updatedTimestamp = now();
				await persistInstance(instance);
				responses.push({ type: "migrateOntologyResponse", migrateOntologyResponse: { templateInstanceRid: instance.instanceRid, sourceOntologyRid: source, targetOntologyRid: target, migratedResourceRids: generated.map((resource) => resource.rid) } });
			} else {
				instance.mappedInputs = { ...instance.mappedInputs, [source]: target };
				instance.updatedTimestamp = now();
				await persistInstance(instance);
				responses.push({ type: "changeOntologyInputResponse", changeOntologyInputResponse: { templateInstanceRid: instance.instanceRid, sourceOntologyRid: source, targetOntologyRid: target, requiredInputs: generated.map((resource) => resource.sourceRid), resourcePreviews: generated } });
			}
		}
		if (action === "preview") return json({ individualPreviewEntityMigrationResponses: responses });
		if (action === "migrate") return json({ individualEntityMigrationResponses: responses });
		return json({ individualChangeOntologyInputResponses: responses });
	}
	if (method === "GET" && a === "template" && c === "deployed")
		return json((await visibleInstances((instance) => instance.templateRid === b)).map(instanceView));
	if (method === "GET" && a === "template" && c === "instances" && d === "metadata")
		return json((await visibleInstances((instance) => instance.templateRid === b)).map(instanceMetadata));
	if (method === "GET" && a === "manifest" && c === "deployed")
		return json((await visibleInstances((instance) => instance.templateManifestRid === b)).map(instanceView));
	if (method === "GET" && a === "deployed" && b === "status") {
		const requested = url.searchParams.getAll("templateInstanceRids");
		return json((await visibleInstances((instance) => !requested.length || requested.includes(instance.instanceRid))).map(instanceStatus));
	}
	if (method === "POST" && path === "/templates/post-deploy-action-results-for-template-instances") {
		const body = await ctx.body();
		const rids = stringArray(body?.templateInstanceRids).filter((rid) => instances.has(rid));
		return json({ results: Object.fromEntries(await Promise.all(rids.map(async (rid) => [rid, await postDeployResults(rid)]))) });
	}
	if (method === "GET" && count === 3 && b === "buildSchedulesForDeployedTemplateInstance") {
		const instance = instances.get(a ?? "");
		if (!instance) return errorResponse(404, "FoundryTemplates:InstanceNotFound", "template instance not found");
		const mapped = new Set(Object.values(instance.artifactMappings));
		return json({ schedules: lintableSchedules().filter((schedule) => mapped.has(schedule.rid)) });
	}
	if (method === "GET" && count === 3 && b === "post-deploy-action-results") {
		if (!instances.has(a ?? "")) return errorResponse(404, "FoundryTemplates:InstanceNotFound", "template instance not found");
		return json(await postDeployResults(a ?? ""));
	}
	if (method === "GET" && count === 3 && b === "get-template-instance-operation-progress") {
		const instance = instances.get(a ?? "");
		return json(instance ? { overallProgress: { processedTaskCount: Object.keys(instance.artifactMappings).length, totalTaskCount: Object.keys(instance.artifactMappings).length }, deployState: instance.deployState } : null);
	}
	if (method === "GET" && count === 3 && b === "get-task-progress") {
		const run = buildRuns.find((item) => item.buildRid === a || item.jobRid === a);
		if (!run) return json(null);
		await assertAccess(run.datasetRid);
		return json({ overallProgress: { processedTaskCount: run.status === "RUNNING" || run.status === "WAITING" ? 0 : 1, totalTaskCount: 1 }, status: run.status, taskRid: a });
	}
	if (method === "GET" && a === "deployed" && count === 3) {
		const instance = instances.get(b ?? "");
		return instance
			? json(instanceView(instance))
			: errorResponse(
					404,
					"FoundryTemplates:InstanceNotFound",
					"template instance not found",
				);
	}
	if (method === "GET" && count === 3 && b === "activitylogs") {
		const instance = instances.get(a ?? "");
		return json(instance ? activityOf(instance) : []);
	}

	return undefined;
};

export default {
	name: "foundryTemplatesApi",
	prefix,
	async handle(ctx: Ctx) {
		const response = await handle(ctx);
		if (response) return response;
		return endpointNotFound("FoundryTemplatesService", ctx.method, ctx.path);
	},
} satisfies Service;
