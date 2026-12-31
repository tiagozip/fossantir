import { kvGet, kvSet } from "../db";
import {
	AccountError,
	createOidcProvider,
	createUser,
	deleteProvider,
	deleteUser,
	getProvider,
	getUser,
	listGroups,
	listProviders,
	listUsers,
	type Provider,
	SECRET_REF,
	setPassword,
	setUserGroups,
	type User,
	updateProvider,
	updateUser,
} from "../lib/accounts";
import { currentUser } from "../lib/current-user";
import { org } from "../lib/store";
import { type Ctx, json, type Service } from "../router";

export const directoryRid = "ri.stargate..user-directory.fossantir";
const userRidPrefix = "ri.stargate..user.";
const providerRidPrefix = "ri.stargate..identity-provider.";
const prefix = "/stargate/api";
const startedAt = new Date().toISOString();

const fail = (
	status: number,
	errorCode: string,
	errorName: string,
	message?: string,
) =>
	json(
		{
			errorCode,
			errorName,
			errorInstanceId: crypto.randomUUID(),
			parameters: message ? { message } : {},
		},
		{ status },
	);

const invalid = (message: string) =>
	fail(400, "INVALID_ARGUMENT", "StargateService:InvalidArgument", message);

const denied = () =>
	fail(403, "PERMISSION_DENIED", "Default:PermissionDenied");

const notFound = (what: string) =>
	fail(404, "NOT_FOUND", `StargateService:${what}NotFound`);

const isObject = (value: unknown): value is Record<string, unknown> =>
	Boolean(value) && typeof value === "object" && !Array.isArray(value);

const str = (value: unknown) => (typeof value === "string" ? value.trim() : "");

const settings = async () =>
	(await kvGet<{ name?: string; updatedAt?: string }>(
		"stargate",
		"directory",
	)) ?? {};

const directoryRecord = async () => {
	const stored = await settings();
	const users = await listUsers();
	return {
		rid: directoryRid,
		name: stored.name ?? org.name,
		organizationRid: org.rid,
		userCount: users.length,
		activeUserCount: users.filter((u) => u.status === "active").length,
		createdAt: startedAt,
		updatedAt: stored.updatedAt ?? startedAt,
	};
};

const splitName = (user: User) => {
	const [givenName, ...rest] = (user.displayName || user.username).split(" ");
	return { givenName, familyName: rest.join(" ") };
};

const userRecord = (user: User) => ({
	rid: `${userRidPrefix}${user.id}`,
	id: user.id,
	userDirectoryRid: directoryRid,
	username: user.username,
	email: user.email,
	displayName: user.displayName,
	...splitName(user),
	state: user.status === "active" ? "USER_SIGNUP_COMPLETED" : "USER_DISABLED",
	enabled: user.status === "active",
	isAdmin: user.isAdmin,
	groups: user.groups,
	hasPassword: user.hasPassword,
	passkeys: user.passkeys,
	createdAt: user.createdAt,
	lastLoggedInAt: user.lastSeenAt,
});

const providerRecord = (provider: Provider) => ({
	rid: `${providerRidPrefix}${provider.id}`,
	id: provider.id,
	userDirectoryRid: directoryRid,
	type: provider.type,
	displayName: provider.displayName,
	enabled: provider.enabled,
	config: provider.config,
	createdAt: provider.createdAt,
});

const failure = (e: unknown) => {
	if (!(e instanceof AccountError)) throw e;
	if (e.status === 404) return fail(404, "NOT_FOUND", "StargateService:NotFound", e.message);
	if (e.status === 409) return fail(409, "CONFLICT", "StargateService:Conflict", e.message);
	return invalid(e.message);
};

const displayNameOf = (body: Record<string, unknown>) => {
	const joined = [str(body.givenName), str(body.familyName)]
		.filter(Boolean)
		.join(" ");
	return str(body.displayName) || joined || undefined;
};

const groupIds = async (value: unknown) => {
	if (value === undefined) return undefined;
	if (!Array.isArray(value) || value.some((v) => typeof v !== "string"))
		throw new AccountError("groups has to be a list of group ids");
	const known = new Set((await listGroups()).map((g) => g.id));
	const unknown = (value as string[]).find((g) => !known.has(g));
	if (unknown) throw new AccountError(`unknown group ${unknown}`, 404);
	return value as string[];
};

const findUser = async (key: string) => {
	const id = decodeURIComponent(key).replace(userRidPrefix, "");
	return getUser(id);
};

const pageOf = <T>(items: T[], url: URL) => {
	const size = Math.min(
		Math.max(Number(url.searchParams.get("pageSize")) || 100, 1),
		1000,
	);
	const start = Math.max(Number(url.searchParams.get("pageToken")) || 0, 0);
	const values = items.slice(start, start + size);
	const next = start + size;
	return { values, nextPageToken: next < items.length ? String(next) : null };
};

const createUserRoute = async (ctx: Ctx) => {
	const body = await ctx.body();
	if (!isObject(body)) return invalid("expected an object");
	const email = str(body.email);
	const username = str(body.username) || email.split("@")[0];
	if (!username) return invalid("username or email is required");
	const password = typeof body.password === "string" ? body.password : undefined;
	try {
		const groups = await groupIds(body.groups);
		const user = await createUser({
			username,
			email,
			displayName: displayNameOf(body),
			isAdmin: body.isAdmin === true,
			password,
			groups,
		});
		return json(userRecord((await getUser(user.id)) as User));
	} catch (e) {
		return failure(e);
	}
};

const updateUserRoute = async (ctx: Ctx, user: User) => {
	const body = await ctx.body();
	if (!isObject(body)) return invalid("expected an object");
	const enabled = body.enabled;
	if (enabled !== undefined && typeof enabled !== "boolean")
		return invalid("enabled has to be a boolean");
	if (body.isAdmin !== undefined && typeof body.isAdmin !== "boolean")
		return invalid("isAdmin has to be a boolean");
	if (user.id === currentUser().id && (enabled === false || body.isAdmin === false))
		return fail(409, "CONFLICT", "StargateService:Conflict", "you cannot disable or demote yourself");
	try {
		const groups = await groupIds(body.groups);
		if (typeof body.password === "string") await setPassword(user.id, body.password);
		await updateUser(user.id, {
			displayName: displayNameOf(body),
			email: typeof body.email === "string" ? body.email : undefined,
			isAdmin: body.isAdmin as boolean | undefined,
			status: enabled === undefined ? undefined : enabled ? "active" : "disabled",
		});
		if (groups) await setUserGroups(user.id, groups);
		return json(userRecord((await getUser(user.id)) as User));
	} catch (e) {
		return failure(e);
	}
};

const providerBody = (body: Record<string, unknown>) => {
	const config = isObject(body.config) ? body.config : body;
	const ref = config.clientSecretRef;
	if (ref !== undefined && ref !== "" && !SECRET_REF.test(String(ref).trim()))
		throw new AccountError("clientSecretRef has to be a secret reference like env:NAME or file:NAME");
	return { displayName: str(body.displayName), config };
};

export default {
	name: "stargateApi",
	prefix,
	async handle(ctx: Ctx) {
		const path = ctx.path.slice(prefix.length).replace(/\/$/, "");
		const parts = path.split("/").filter(Boolean);
		if (parts[0] !== "user-directories") return undefined;
		const method = ctx.method;
		if (parts.length === 1) {
			if (method === "GET") {
				if (!currentUser().isAdmin) return denied();
				return json({ values: [await directoryRecord()], nextPageToken: null });
			}
			if (method === "POST") {
				if (!currentUser().isAdmin) return denied();
				return fail(
					409,
					"CONFLICT",
					"StargateService:UserDirectoryExists",
					"this instance has a single user directory",
				);
			}
			return undefined;
		}
		const rid = decodeURIComponent(parts[1]);
		if (!["GET", "PUT", "DELETE", "POST"].includes(method)) return undefined;
		if (!currentUser().isAdmin) return denied();
		if (rid !== directoryRid) return notFound("UserDirectory");
		if (parts.length === 2) {
			if (method === "GET") return json(await directoryRecord());
			if (method === "DELETE")
				return fail(
					409,
					"CONFLICT",
					"StargateService:UserDirectoryInUse",
					"the user directory backs sign-in and cannot be removed",
				);
			if (method !== "PUT") return undefined;
			const body = await ctx.body();
			if (!isObject(body) || !str(body.name))
				return invalid("a nonempty name is required");
			await kvSet("stargate", "directory", {
				name: str(body.name),
				updatedAt: new Date().toISOString(),
			});
			return json(await directoryRecord());
		}
		if (parts[2] === "users") {
			if (parts.length === 3) {
				if (method === "GET")
					return json(
						pageOf((await listUsers()).map(userRecord), ctx.url),
					);
				if (method === "POST") return createUserRoute(ctx);
				return undefined;
			}
			if (parts.length > 4) return undefined;
			const user = await findUser(parts[3]);
			if (!user) return notFound("User");
			if (method === "GET") return json(userRecord(user));
			if (method === "PUT") return updateUserRoute(ctx, user);
			if (method !== "DELETE") return undefined;
			if (user.id === currentUser().id)
				return fail(409, "CONFLICT", "StargateService:Conflict", "you cannot delete yourself");
			try {
				await deleteUser(user.id);
			} catch (e) {
				return failure(e);
			}
			return new Response(null, { status: 204 });
		}
		if (parts[2] === "identity-providers") {
			if (parts.length === 3) {
				if (method === "GET")
					return json({
						values: (await listProviders()).map(providerRecord),
						nextPageToken: null,
					});
				if (method !== "POST") return undefined;
				const body = await ctx.body();
				if (!isObject(body)) return invalid("expected an object");
				try {
					const { displayName, config } = providerBody(body);
					return json(
						providerRecord(
							await createOidcProvider(
								displayName,
								config,
								body.enabled !== false,
							),
						),
					);
				} catch (e) {
					return failure(e);
				}
			}
			if (parts.length > 4) return undefined;
			const id = decodeURIComponent(parts[3]).replace(providerRidPrefix, "");
			const provider = await getProvider(id);
			if (!provider) return notFound("IdentityProvider");
			if (method === "GET") return json(providerRecord(provider));
			try {
				if (method === "PUT") {
					const body = await ctx.body();
					if (!isObject(body)) return invalid("expected an object");
					const { displayName, config } = providerBody(body);
					const hasConfig = isObject(body.config);
					return json(
						providerRecord(
							await updateProvider(id, {
								displayName: displayName || undefined,
								enabled:
									typeof body.enabled === "boolean" ? body.enabled : undefined,
								config: hasConfig ? config : undefined,
							}),
						),
					);
				}
				if (method !== "DELETE") return undefined;
				await deleteProvider(id);
				return new Response(null, { status: 204 });
			} catch (e) {
				return failure(e);
			}
		}
		return undefined;
	},
} satisfies Service;
