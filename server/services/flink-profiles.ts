import { kvSet, migrate, pg, transaction } from "../db";
import { assertAccess, WRITE } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { byRid, me, now } from "../lib/store";
import { type Ctx, json, type Service } from "../router";

const prefix = "/flink-cluster-manager/api";
const profileNamespace = "flink-cluster-manager:profiles";
const defaultNamespace = "flink-cluster-manager:default-profile";

type Profile = Record<string, unknown> & {
	rid: string;
	createdBy: string;
	createdAt: string;
	updatedAt: string;
	projectRid?: string;
	enrollmentRid?: string;
	config?: Record<string, unknown>;
	permissions?: unknown;
};

type Version = {
	profileRid: string;
	version: number;
	createdBy: string;
	createdAt: string;
	profile: Profile;
};

let ready: Promise<void> | undefined;

const ensureDb = () => {
	ready ??= migrate();
	return ready;
};

const invalid = () =>
	json(
		{
			errorCode: "INVALID_ARGUMENT",
			errorName: "FlinkProfiles:InvalidProfile",
		},
		{ status: 400 },
	);

const missingProfile = () =>
	json(
		{ errorCode: "NOT_FOUND", errorName: "FlinkProfiles:ProfileNotFound" },
		{ status: 404 },
	);

const projectMissing = () =>
	json(
		{ errorCode: "NOT_FOUND", errorName: "FlinkProfiles:ProjectNotFound" },
		{ status: 404 },
	);

const denied = () =>
	json(
		{ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" },
		{ status: 403 },
	);

const mayChange = (profile: Profile) => {
	const user = currentUser();
	return user.isAdmin || profile.createdBy === user.id;
};

const page = (values: unknown[]) => json({ values, nextPageToken: null });

const objectBody = async (ctx: Ctx) => {
	const request = await ctx.body();
	if (!request || typeof request !== "object" || Array.isArray(request)) {
		return undefined;
	}
	return request as Record<string, unknown>;
};

const validateProject = (request: Record<string, unknown>) => {
	if (typeof request.projectRid !== "string" || !request.projectRid)
		return true;
	return byRid(request.projectRid)?.type === "compass-project";
};

const listProfiles = async () => {
	await ensureDb();
	return (await pg`
		select value from kv
		where namespace = ${profileNamespace}
		order by value->>'createdAt', key
	`) as { value: Profile }[];
};

const getProfile = async (rid: string) => {
	await ensureDb();
	const [row] = (await pg`
		select value from kv
		where namespace = ${profileNamespace} and key = ${rid}
	`) as { value: Profile }[];
	return row?.value;
};

const saveProfile = async (profile: Profile) => {
	await ensureDb();
	await kvSet(profileNamespace, profile.rid, profile);
	const version: Version = {
		profileRid: profile.rid,
		version: Date.parse(profile.updatedAt),
		createdBy: me.id,
		createdAt: profile.updatedAt,
		profile,
	};
	await kvSet(
		"flink-cluster-manager:profile-versions",
		`${profile.rid}:${version.version}`,
		version,
	);
};

const deleteProfile = async (rid: string) => {
	await ensureDb();
	await transaction(async () => {
		await pg`delete from kv where namespace = ${profileNamespace} and key = ${rid}`;
		await pg`delete from kv where namespace = ${defaultNamespace} and value->>'rid' = ${rid}`;
	});
};

const profileVersions = async (rid: string) => {
	await ensureDb();
	return (await pg`
		select value from kv
		where namespace = 'flink-cluster-manager:profile-versions' and key like ${`${rid}:%`}
		order by (value->>'version')::bigint desc
	`) as { value: Version }[];
};

const profileFromRequest = (
	request: Record<string, unknown>,
	extra: Record<string, unknown> = {},
): Profile => {
	const timestamp = now();
	return {
		...request,
		...extra,
		rid: `ri.flink-cluster-manager.main.profile.${crypto.randomUUID()}`,
		createdBy: me.id,
		createdAt: timestamp,
		updatedAt: timestamp,
	};
};

const decode = (value: string) => decodeURIComponent(value);

export default {
	name: "flink-profiles",
	prefix,
	async handle(ctx: Ctx) {
		const path = ctx.path.slice(prefix.length);
		if (path === "/profiles/all" && ctx.method === "GET") {
			return json({ available: (await listProfiles()).map((row) => row.value) });
		}
		if (path === "/profiles/import" && ctx.method === "PUT") {
			const request = await objectBody(ctx);
			if (!request || typeof request.projectRid !== "string" || typeof request.profileName !== "string") return invalid();
			if (!validateProject(request)) return projectMissing();
			const profile = (await listProfiles()).map((row) => row.value).find((value) => value.name === request.profileName);
			if (!profile) return missingProfile();
			await assertAccess(request.projectRid, WRITE);
			const importedProjectRids = [...new Set([...(Array.isArray(profile.importedProjectRids) ? profile.importedProjectRids : []), request.projectRid])];
			const updated = { ...profile, importedProjectRids, updatedAt: now() };
			await saveProfile(updated);
			return json(updated);
		}
		if (path === "/profiles" && ctx.method === "GET") {
			return page((await listProfiles()).map((row) => row.value));
		}
		if (path === "/profiles" && ctx.method === "POST") {
			const request = await objectBody(ctx);
			if (!request) return invalid();
			if (!validateProject(request)) return projectMissing();
			if (typeof request.projectRid === "string" && request.projectRid)
				await assertAccess(request.projectRid, WRITE);
			const profile = profileFromRequest(request);
			await saveProfile(profile);
			return json(profile);
		}
		const projectMatch = /^\/profiles-for-project\/([^/]+)$/.exec(path);
		if (projectMatch && ctx.method === "GET") {
			const projectRid = decode(projectMatch[1]);
			if (byRid(projectRid)?.type !== "compass-project")
				return projectMissing();
			return page(
				(await listProfiles())
					.map((row) => row.value)
					.filter((profile) => profile.projectRid === projectRid ||
						(Array.isArray(profile.importedProjectRids) && profile.importedProjectRids.includes(projectRid))),
			);
		}
		const enrollmentMatch = /^\/enrollment-profiles\/([^/]+)(?:\/(.*))?$/.exec(
			path,
		);
		if (enrollmentMatch) {
			const enrollmentRid = decode(enrollmentMatch[1]);
			const suffix = enrollmentMatch[2] ?? "";
			if (!suffix && ctx.method === "GET") {
				return page(
					(await listProfiles())
						.map((row) => row.value)
						.filter((profile) => profile.enrollmentRid === enrollmentRid),
				);
			}
			if (!suffix && ctx.method === "POST") {
				const request = await objectBody(ctx);
				if (!request) return invalid();
				if (!validateProject(request)) return projectMissing();
				const profile = profileFromRequest(request, { enrollmentRid });
				await saveProfile(profile);
				return json(profile);
			}
			if (suffix === "default-new-profile" && ctx.method === "PUT") {
				if (!currentUser().isAdmin) return denied();
				const request = await objectBody(ctx);
				if (!request || typeof request.rid !== "string") return invalid();
				const profile = await getProfile(request.rid);
				if (!profile) return missingProfile();
				await kvSet(defaultNamespace, enrollmentRid, { rid: profile.rid });
				return json(profile);
			}
			if (suffix === "default-new-profile" && ctx.method === "GET") {
				await ensureDb();
				const [row] = (await pg`
					select value from kv
					where namespace = ${defaultNamespace} and key = ${enrollmentRid}
				`) as { value: { rid?: string } }[];
				const rid = row?.value.rid;
				const profile =
					typeof rid === "string" ? await getProfile(rid) : undefined;
				return profile ? json(profile) : new Response(null, { status: 204 });
			}
		}
		if (path === "/required-backing-repos" && ctx.method === "GET") {
			return page([]);
		}
		if (path === "/artifacts-backed-profiles-enabled" && ctx.method === "GET") {
			return json(false);
		}
		const accessMatch = /^\/access\/([^/]+)\/enrollment-profile-manager$/.exec(
			path,
		);
		if (accessMatch && ctx.method === "GET") return json(true);
		const versionMatch = /^\/profile\/([^/]+)\/versions$/.exec(path);
		if (versionMatch && ctx.method === "POST") {
			const rid = decode(versionMatch[1]);
			if (!(await getProfile(rid))) return missingProfile();
			return page((await profileVersions(rid)).map((row) => row.value));
		}
		const match = /^\/profiles\/([^/]+)(?:\/(.*))?$/.exec(path);
		if (!match) return undefined;
		const rid = decode(match[1]);
		const suffix = match[2] ?? "";
		const profile = await getProfile(rid);
		if (!profile) return missingProfile();
		if (!suffix && ctx.method === "GET") return json(profile);
		const mutating =
			(!suffix && (ctx.method === "DELETE" || ctx.method === "PUT")) ||
			((suffix === "config" || suffix === "permissions") && ctx.method === "POST");
		if (mutating && !mayChange(profile)) return denied();
		if (!suffix && ctx.method === "DELETE") {
			await deleteProfile(rid);
			return new Response(null, { status: 204 });
		}
		if (!suffix && ctx.method === "PUT") {
			const request = await objectBody(ctx);
			if (!request) return invalid();
			if (!validateProject(request)) return projectMissing();
			const updated = {
				...profile,
				...request,
				rid,
				createdBy: profile.createdBy,
				createdAt: profile.createdAt,
				updatedAt: now(),
			};
			await saveProfile(updated);
			return json(updated);
		}
		if (suffix === "config" && ctx.method === "POST") {
			const request = await objectBody(ctx);
			if (!request) return invalid();
			const updated = {
				...profile,
				config: { ...(profile.config ?? {}), ...request },
				updatedAt: now(),
			};
			await saveProfile(updated);
			return json(updated);
		}
		if (suffix === "permissions" && ctx.method === "POST") {
			const request = await objectBody(ctx);
			if (!request) return invalid();
			const updated = { ...profile, permissions: request, updatedAt: now() };
			await saveProfile(updated);
			return json(updated);
		}
		if (suffix === "importToProjects" && ctx.method === "POST") {
			const request = await objectBody(ctx);
			if (!request) return invalid();
			const projectRids = Array.isArray(request.projectRids)
				? request.projectRids
				: Array.isArray(request.projects)
					? request.projects
					: [];
			const missing = projectRids.find(
				(projectRid) =>
					typeof projectRid !== "string" ||
					byRid(projectRid)?.type !== "compass-project",
			);
			if (missing) return projectMissing();
			return page(
				projectRids.map((projectRid) => ({ projectRid, profileRid: rid })),
			);
		}
		if (
			suffix === "projects-without-import-permissions" &&
			ctx.method === "GET"
		) {
			return page([]);
		}
		return undefined;
	},
} satisfies Service;
