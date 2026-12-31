import { assertAccess, organizationsOf, WRITE } from "../lib/access";
import { conflict, invalidArgument, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { persistentMap } from "../lib/persistent-state";
import { byRid, flush, me, now, resources } from "../lib/store";
import { type Ctx, json, type Service } from "../router";

const { map: configs, save: saveConfigs } = await persistentMap<
	string,
	{ v2SetupStatus: string }
>("jigsaw", "configs");
const { map: repositories, save: saveRepositories } = await persistentMap<
	string,
	{ repositoryId: string }
>("jigsaw", "repositories");

const payloadOf = async (ctx: Ctx) =>
	(typeof ctx.body === "function" ? await ctx.body() : ctx.body) as
		| Record<string, unknown>
		| undefined;

const administers = (orgRid: string) => {
	const { id, isAdmin } = currentUser();
	const memberships = organizationsOf(id);
	return isAdmin && (!memberships.length || memberships.includes(orgRid));
};

const forbidden = () =>
	json(
		{ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" },
		{ status: 403 },
	);

export default {
	name: "jigsaw",
	prefix: "/jigsaw/api",
	async handle(ctx: Ctx) {
		const path = ctx.path.slice("/jigsaw/api".length);

		if (path === "" || path === "/") {
			if (ctx.method !== "GET") return undefined;
			return json({ values: [], nextPageToken: null });
		}

		if (path.startsWith("/org-config/organizations/v2/")) {
			const parts = path.split("/");
			const orgRid = decodeURIComponent(parts[4]);
			const isRepo = parts[5] === "repository";

			if (isRepo) {
				if (ctx.method === "GET") {
					const repo = repositories.get(orgRid);
					return json(repo ? { repositoryId: repo.repositoryId } : {});
				}
				if (ctx.method === "POST") {
					if (!administers(orgRid)) return forbidden();
					const body = await payloadOf(ctx);
					const parent = body?.repositoryLocation;
					if (typeof parent !== "string") return invalidArgument();
					if (!byRid(parent)?.type.startsWith("compass-"))
						return resourceNotFound("Compass:NotFound", { rid: parent });
					await assertAccess(parent, WRITE);
					const requested = body?.repositoryName;
					const name =
						typeof requested === "string" && requested.trim()
							? requested.trim()
							: `Jigsaw - ${orgRid}`;
					if (resources.some((resource) => resource.parent === parent && resource.name === name))
						return conflict("Compass:DuplicateName", { name });
					const rid = `ri.stemma.main.repository.${crypto.randomUUID()}`;
					const stamp = now();
					resources.push({
						rid,
						name,
						type: "code-repository",
						parent,
						createdBy: me.id,
						createdAt: stamp,
						updatedAt: stamp,
					});
					await flush();
					repositories.set(orgRid, { repositoryId: rid });
					await saveRepositories();
					return json({});
				}
			} else {
				if (ctx.method === "GET") {
					return json({
						v2SetupStatus: configs.get(orgRid)?.v2SetupStatus || "NOT_ENABLED",
					});
				}
				if (ctx.method === "PUT") {
					if (!administers(orgRid)) return forbidden();
					const body = await payloadOf(ctx);
					configs.set(orgRid, {
						v2SetupStatus: body?.v2SetupEnabled
							? "ENABLED_THROUGH_CONTROL_PANEL"
							: "DISABLED",
					});
					await saveConfigs();
					return json({});
				}
			}
		}

		if (path.startsWith("/org-config/organizations/") && ctx.method === "PUT") {
			const orgRid = decodeURIComponent(path.split("/")[3]);
			if (!administers(orgRid)) return forbidden();
			const body = await payloadOf(ctx);
			const rawId =
				typeof body === "string"
					? body
					: (body?.repositoryId ??
						body?.repositoryRid ??
						body?.repositoryLocation);
			if (typeof rawId !== "string" || !rawId.trim())
				return json(
					{ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" },
					{ status: 400 },
				);
			const repositoryId = rawId;
			repositories.set(orgRid, { repositoryId });
			await saveRepositories();
			return json({ repositoryId });
		}

		if (
			path.split("/").some((part) => decodeURIComponent(part).startsWith("ri."))
		) {
			if (ctx.method === "GET") {
				return json(
					{
						errorCode: "NOT_FOUND",
						errorName: "JigsawService:ResourceNotFound",
					},
					{ status: 404 },
				);
			}
		}

		return undefined;
	},
} satisfies Service;
