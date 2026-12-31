import { kvSet, migrate, pg } from "../db";
import { authorize, WRITE } from "../lib/access";
import { saveState, state } from "../lib/compass-state";
import { byRid } from "../lib/store";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { invalidArgument, resourceNotFound, endpointNotFound } from "../lib/conjure";
import { type Ctx, json, type Service } from "../router";

const PREFIX = "/spark-configuration-service/api";
const PROFILES = "spark-configuration-service:profiles";
const CONTAINERS = "spark-configuration-service:containers";

type Profile = Record<string, unknown> & { name: string; rid: string; family: string; internal?: boolean; repositoryRids?: string[]; projectRids?: string[]; enrollmentRids?: string[]; resources?: { cpu?: number; memoryMb?: number } };

const defaults: Array<{ profile: Profile; container?: boolean }> = [
	{ profile: { name: "EXECUTOR_CORES_1", rid: "ri.spark-configuration-service.main.profile.executor-cores-1", family: "Eddie Spark Profiles", internal: true, repositoryRids: ["ri.stemma.main.repository.repo-airline"], overrides: [{ key: "spark.executor.cores", value: "1" }] } },
	{ profile: { name: "EXECUTOR_CORES_4", rid: "ri.spark-configuration-service.main.profile.executor-cores-4", family: "Eddie Spark Profiles", overrides: [{ key: "spark.executor.cores", value: "4" }] } },
	{ profile: { name: "CONTAINER_SMALL", rid: "ri.spark-configuration-service.main.container-profile.small", family: "Eddie Container Profiles", repositoryRids: ["ri.stemma.main.repository.repo-airline"], resources: { cpu: 2, memoryMb: 4096 } }, container: true },
	{ profile: { name: "CONTAINER_LARGE", rid: "ri.spark-configuration-service.main.container-profile.large", family: "Eddie Container Profiles", resources: { cpu: 8, memoryMb: 16384 } }, container: true },
];

const object = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const names = (value: unknown): string[] => Array.isArray(value) ? value.filter((name): name is string => typeof name === "string") : [];
const list = async (namespace: string): Promise<Profile[]> => {
	await migrate();
	let rows = await pg`select value from kv where namespace = ${namespace} order by key`;
	if (!rows.length) {
		for (const item of defaults.filter((entry) => Boolean(entry.container) === (namespace === CONTAINERS))) await pg`insert into kv (namespace, key, value) values (${namespace}, ${item.profile.name}, ${item.profile}) on conflict (namespace, key) do nothing`;
		rows = await pg`select value from kv where namespace = ${namespace} order by key`;
	}
	return rows.map((row) => row.value as Profile);
};
export const listSparkProfiles = () => list(PROFILES);
const get = async (namespace: string, name: string) => (await list(namespace)).find((profile) => profile.name === name);
const missing = () => resourceNotFound("SparkConfigurationService:ProfileNotFound");
const resourceLimit = (profile: Profile) => object(profile.resources ?? profile.containerResources ?? profile.configuration);
const fits = (profile: Profile, request: Record<string, unknown>) => {
	const wanted = object(request.resources ?? request.containerResources ?? request);
	const available = resourceLimit(profile);
	return ["cpu", "memoryMb"].every((key) => typeof wanted[key] !== "number" || (typeof available[key] === "number" && (available[key] as number) >= (wanted[key] as number)));
};
const project = (value: Record<string, unknown>) => {
	const resolution = object(value.enrollmentResolutionRequest);
	const raw = String(value.projectRid ?? resolution.projectRid ?? value.resourceRid ?? resolution.resourceRid ?? "");
	return raw ? (projectOf(raw) ?? raw) : "";
};
const enrollment = (value: Record<string, unknown>) => {
	const resolution = object(value.enrollmentResolutionRequest);
	const explicit = String(value.enrollmentRid ?? resolution.enrollmentRid ?? resolution.controlPanelEnrollmentRid ?? "");
	if (explicit) return explicit;
	return project(value) ? enrollmentRid : "";
};
const imported = (profile: Profile, projectRid: string) =>
	Boolean(projectRid && state.imports[projectRid]?.includes(profile.rid));
const projectOf = (rid: string): string | undefined => {
	const resource = byRid(rid);
	if (!resource) return undefined;
	if (resource.type === "compass-project") return rid;
	return resource.parent ? projectOf(resource.parent) : undefined;
};
const withImport = (profile: Profile, projectRid: string) => ({ ...profile, isImported: imported(profile, projectRid) });
const eligible = (profile: Profile, projectRid: string, targetEnrollment: string) =>
	(!profile.projectRids || !projectRid || profile.projectRids.includes(projectRid)) &&
	(!profile.enrollmentRids || !targetEnrollment || profile.enrollmentRids.includes(targetEnrollment));
const repoProfiles = async (kind: string, repo: string) => {
	const projectRid = projectOf(repo);
	return (await list(kind)).filter((profile) => {
		const repos = names(profile.repositoryRids ?? profile.repoRids ?? profile.backingRepositoryRids);
		return repos.includes(repo) || Boolean(projectRid && state.imports[projectRid]?.includes(profile.rid));
	});
};
const operations = async (body: Record<string, unknown>, kind: string) => {
	const wanted = names(body.profileNames ?? body.containerProfileNames ?? body.names ?? body.profiles);
	const available = new Map((await list(kind)).map((profile) => [profile.name, profile]));
	const projectRid = project(body);
	const targetEnrollment = enrollment(body);
	const canWriteProject = !projectRid || (byRid(projectRid)?.type === "compass-project" && (await authorize(projectRid, WRITE)).allowed);
	const profileOperations = Object.fromEntries(wanted.map((name) => {
		const found = available.get(name);
		if (!found || !eligible(found, projectRid, targetEnrollment)) return [name, []];
		const isImported = imported(found, projectRid);
		return [name, ["VIEW", ...(!projectRid || isImported ? ["USE"] : []), ...(canWriteProject && !isImported ? ["IMPORT"] : [])]];
	}));
	return { profileOperations };
};
const bodyOf = async (ctx: Ctx) => object(await ctx.body());

export default {
	name: "spark-configuration-service",
	prefix: PREFIX,
	async handle(ctx: Ctx) {
		const path = ctx.path.slice(PREFIX.length);
		const method = ctx.method;
		if (path === "/profiles" && method === "GET") return json(await list(PROFILES));
		if (path === "/profiles/internal" && method === "GET") return json((await list(PROFILES)).filter((profile) => profile.internal));
		if (path === "/profiles/families" && method === "GET") {
			const attributionRid = new URL(ctx.req.url).searchParams.get("maybeUsageAttributionRid") ?? "";
			const projectRid = projectOf(attributionRid) ?? attributionRid;
			const families = new Map<string, Profile[]>();
			for (const profile of await list(PROFILES)) {
				const group = families.get(profile.family) ?? [];
				group.push(withImport(profile, projectRid));
				families.set(profile.family, group);
			}
			return json([...families].map(([name, profiles]) => ({ name, profiles })));
		}
		const repoMatch = /^\/profiles\/repo\/([^/]+)(\/containers)?$/.exec(path);
		if (repoMatch && method === "GET") return json(await repoProfiles(repoMatch[2] ? CONTAINERS : PROFILES, decodeURIComponent(repoMatch[1])));
		if (path === "/profiles/import" || path === "/profiles/importContainer") {
			if (method !== "POST") return endpointNotFound("SparkConfigurationService", method, ctx.path);
			const input = await bodyOf(ctx);
			const kind = path.endsWith("importContainer") ? CONTAINERS : PROFILES;
			const name = String(input.profileName ?? input.containerProfileName ?? "");
			const projectRid = project(input);
			if (!name || !projectRid) return invalidArgument("SparkConfigurationService:InvalidArguments");
			const profile = await get(kind, name);
			if (!profile) return missing();
			if (byRid(projectRid)?.type !== "compass-project") return resourceNotFound("Default:NotFound", { projectRid });
			if (!(await authorize(projectRid, WRITE)).allowed || !eligible(profile, projectRid, enrollment(input))) return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, 403);
			state.imports[projectRid] = [...new Set([...(state.imports[projectRid] ?? []), profile.rid])];
			await saveState();
			return json({});
		}
		if (path === "/profiles/operations" || path === "/profiles/operationsEnrollmentScoped" || path === "/profiles/v2/operationsEnrollmentScoped" || path === "/profiles/v2/containerOperationsEnrollmentScoped") {
			if (method === "POST") return json(await operations(await bodyOf(ctx), path.includes("containerOperations") ? CONTAINERS : PROFILES));
		}
		if (path === "/profiles/containers" && method === "POST") {
			const input = await bodyOf(ctx);
			const projectRid = project(input);
			return json((await list(CONTAINERS)).filter((profile) => eligible(profile, projectRid, enrollment(input))).map((profile) => withImport(profile, projectRid)));
		}
		if (path === "/profiles/containerProfiles" && method === "POST") {
			const input = await bodyOf(ctx);
			const requested = names(input.profileNames ?? input.containerProfileNames ?? input.names ?? input.profiles);
			return json((await list(CONTAINERS)).filter((profile) => requested.includes(profile.name)));
		}
		if (path === "/profiles/containers/valid-for-resources" && method === "POST") {
			const input = await bodyOf(ctx);
			return json((await list(CONTAINERS)).filter((profile) => eligible(profile, project(input), enrollment(input)) && fits(profile, input)));
		}
		if (path === "/profiles/containerResourceThresholds" && method === "POST") {
			const input = await bodyOf(ctx);
			const candidates = (await list(CONTAINERS)).filter((profile) => eligible(profile, project(input), enrollment(input)));
			return json({ cpu: Math.max(0, ...candidates.map((p) => Number(resourceLimit(p).cpu) || 0)), memoryMb: Math.max(0, ...candidates.map((p) => Number(resourceLimit(p).memoryMb) || 0)) });
		}
		if (/^\/profiles\/[^/]+$/.test(path) && method === "GET") {
			const profile = await get(PROFILES, decodeURIComponent(path.slice("/profiles/".length)));
			return profile ? json(profile) : missing();
		}
		return endpointNotFound("SparkConfigurationService", method, ctx.path);
	},
} satisfies Service;

export const saveSparkProfile = async (profile: Profile, container = false) => {
	if (!profile.name) throw new Error("profile name required");
	await migrate();
	await kvSet(container ? CONTAINERS : PROFILES, profile.name, profile);
};
