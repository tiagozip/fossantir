import {
	AccountError,
	changeMembers,
	createGroup,
	createOidcProvider,
	createUser,
	deleteGroup,
	deletePasskey,
	deleteProvider,
	deleteToken,
	deleteUser,
	deleteUserSessions,
	getUser,
	listGroups,
	listOrganizationRoleGrants,
	listProviders,
	listSessions,
	listTokens,
	listUsers,
	ORGANIZATION_ROLES,
	passkeysFor,
	type Provider,
	publicProviderConfig,
	setGroupOrganizationRoles,
	setGroupOrgAdmin,
	setPassword,
	setUserGroups,
	updateGroup,
	updateProvider,
	updateUser,
} from "../lib/accounts";
import { avatarUrl } from "../lib/avatars";
import { currentUser } from "../lib/current-user";
import { kvGet, kvSet } from "../db";
import { resetTwoFactor, twoFactorStatus } from "./twofamanager";
import { isProduct, productView, setProduct } from "../lib/product-flavor";
import { publicLinkSettings, setPublicLinksEnabled } from "../lib/public-link-settings";
import { checkRateLimit } from "../lib/rate-limit";
import { SOURCE_CREATORS, type SourceCreators, setSourceCreationSettings, sourceCreationSettings } from "../lib/source-creation-settings";
import {
	connectionPathLimits,
	loginFooter,
	setLoginFooter,
	setUserConnectionPathPrefixes,
} from "../lib/workspace-settings-store";
import { json, type Service } from "../router";

const providerView = async (provider: Provider) => ({
	...provider,
	config: publicProviderConfig(provider.config),
	requireTwoFactor:
		(await kvGet<{ method: string }>("mfa-methods", provider.id))?.method ===
		"TWO_FA",
});

const prefix = "/fossantir/api/admin";

const fail = (e: unknown) => {
	if (e instanceof AccountError)
		return json({ error: e.message }, { status: e.status });
	console.error("[admin]", e);
	return json({ error: "something went wrong" }, { status: 500 });
};

const api: Service = {
	name: "fossantir-admin",
	prefix,
	handle: async ({ req, path, method, body }) => {
		if (!currentUser().isAdmin)
			return json({ error: "only admins can call this api" }, { status: 403 });
		if (method !== "GET") {
			const limited = checkRateLimit("pgWrite", req);
			if (limited) return limited;
		}
		const seg = path.slice(prefix.length).split("/").filter(Boolean);
		try {
			if (seg[0] === "product" && seg.length === 1) {
				if (method === "GET") return json(productView());
				if (method === "PUT") {
					const next = (await body())?.product;
					if (!isProduct(next))
						return json(
							{ error: "product must be foundry, aip, gotham or maven" },
							{ status: 400 },
						);
					return json(await setProduct(next));
				}
			}
			if (seg[0] === "public-links" && seg.length === 1) {
				if (method === "GET") return json(await publicLinkSettings());
				if (method === "PUT") {
					const enabled = (await body())?.enabled;
					if (typeof enabled !== "boolean") return json({ error: "enabled must be a boolean" }, { status: 400 });
					return json(await setPublicLinksEnabled(enabled));
				}
			}
			if (seg[0] === "source-creation" && seg.length === 1) {
				if (method === "GET") return json(await sourceCreationSettings());
				if (method === "PUT") {
					const req = await body();
					if (!SOURCE_CREATORS.includes(req?.creators))
						return json({ error: "creators must be everyone, admins or groups" }, { status: 400 });
					const groupIds = req.groupIds ?? [];
					if (!Array.isArray(groupIds) || groupIds.some((id: unknown) => typeof id !== "string"))
						return json({ error: "groupIds must be an array of group ids" }, { status: 400 });
					return json(await setSourceCreationSettings(req.creators as SourceCreators, groupIds));
				}
			}
			if (seg[0] === "login-page" && seg.length === 1) {
				if (method === "GET") return json(loginFooter());
				if (method === "PUT") {
					const req = await body();
					const text = typeof req?.text === "string" ? req.text.trim() : "";
					if (typeof req?.show !== "boolean")
						return json({ error: "show must be a boolean" }, { status: 400 });
					if (text.length > 300)
						return json(
							{ error: "keep the footer under 300 characters" },
							{ status: 400 },
						);
					await setLoginFooter(req.show, text);
					return json(loginFooter());
				}
			}
			if (seg[0] === "providers") {
				if (seg.length === 1 && method === "GET")
					return json(
						await Promise.all((await listProviders()).map(providerView)),
					);
				if (seg.length === 1 && method === "POST") {
					const req = await body();
					return json(
						await providerView(
							await createOidcProvider(
								String(req.displayName ?? ""),
								req.config ?? {},
								req.enabled !== false,
								typeof req.id === "string" ? req.id : undefined,
							),
						),
					);
				}
				if (seg.length === 2 && method === "PUT") {
					const req = await body();
					if (typeof req.requireTwoFactor === "boolean")
						await kvSet("mfa-methods", seg[1], {
							method: req.requireTwoFactor ? "TWO_FA" : "EXTERNAL",
						});
					return json(await providerView(await updateProvider(seg[1], req)));
				}
				if (seg.length === 2 && method === "DELETE") {
					await deleteProvider(seg[1]);
					return json({ ok: true });
				}
			}
			if (seg[0] === "roles" && seg.length === 1 && method === "GET") {
				return json({
					roles: ORGANIZATION_ROLES,
					grants: await listOrganizationRoleGrants(),
				});
			}
			if (seg[0] === "users") {
				if (seg.length === 1 && method === "GET")
					return json(
						await Promise.all(
							(await listUsers()).map(async (user) => ({
								...user,
								twoFactor: (await twoFactorStatus(user.id)).enrolled,
								avatar: avatarUrl(user.id),
							})),
						),
					);
				if (seg.length === 1 && method === "POST") {
					const req = await body();
					return json(
						await createUser({
							username: String(req.username ?? ""),
							displayName: req.displayName,
							email: req.email,
							isAdmin: Boolean(req.isAdmin),
							roles: Array.isArray(req.roles) ? req.roles : undefined,
							password: req.password ? String(req.password) : undefined,
							groups: Array.isArray(req.groups) ? req.groups : [],
						}),
					);
				}
				const id = seg[1];
				if (seg.length === 2 && method === "PUT") {
					const req = await body();
					const losesDirectAdmin =
						req.isAdmin === false ||
						(Array.isArray(req.roles) &&
							!req.roles.includes("organization-administrator"));
					if (
						id === currentUser().id &&
						(req.status === "disabled" ||
							(losesDirectAdmin && !(await getUser(id))?.adminViaGroup))
					)
						throw new AccountError(
							"you can't remove your own admin access or disable yourself",
							409,
						);
					if (Array.isArray(req.groups)) await setUserGroups(id, req.groups);
					return json(await updateUser(id, req));
				}
				if (seg.length === 2 && method === "DELETE") {
					if (id === currentUser().id)
						throw new AccountError("you can't delete your own account", 409);
					await deleteUser(id);
					return json({ ok: true });
				}
				if (seg[2] === "password" && method === "POST") {
					await setPassword(id, String((await body()).password ?? ""));
					await deleteUserSessions(id);
					return json({ ok: true });
				}
				if (seg[2] === "2fa" && method === "DELETE") {
					await resetTwoFactor(id);
					await deleteUserSessions(id);
					return json({ ok: true });
				}
				if (seg[2] === "sessions" && method === "DELETE") {
					await deleteUserSessions(id);
					return json({ ok: true });
				}
				if (seg[2] === "passkeys" && method === "GET")
					return json(await passkeysFor(id));
				if (seg[2] === "passkeys" && seg[3] && method === "DELETE") {
					await deletePasskey(id, decodeURIComponent(seg[3]));
					return json({ ok: true });
				}
				if (seg[2] === "connection-paths" && seg.length === 3) {
					if (method === "GET")
						return json({
							userId: id,
							allowedPrefixes: connectionPathLimits()[id] ?? null,
						});
					if (method === "PUT") {
						const req = await body();
						if (req?.allowedPrefixes === null) {
							await setUserConnectionPathPrefixes(id, null);
							return json({ userId: id, allowedPrefixes: null });
						}
						if (!Array.isArray(req?.allowedPrefixes))
							return json(
								{
									error:
										"allowedPrefixes must be an array of absolute paths or null",
								},
								{ status: 400 },
							);
						const prefixes: string[] = [];
						for (const item of req.allowedPrefixes) {
							const prefix = typeof item === "string" ? item.trim() : "";
							if (!prefix.startsWith("/"))
								return json(
									{ error: "every allowed path prefix must start with /" },
									{ status: 400 },
								);
							prefixes.push(prefix);
						}
						await setUserConnectionPathPrefixes(id, prefixes);
						return json({ userId: id, allowedPrefixes: prefixes });
					}
					if (method === "DELETE") {
						await setUserConnectionPathPrefixes(id, null);
						return json({ userId: id, allowedPrefixes: null });
					}
				}
			}
			if (seg[0] === "connection-paths" && seg.length === 1) {
				if (method === "GET") return json({ limits: connectionPathLimits() });
				if (method === "PUT") {
					const req = await body();
					const userId =
						typeof req?.userId === "string" ? req.userId.trim() : "*";
					if (req?.allowedPrefixes === null) {
						await setUserConnectionPathPrefixes(userId, null);
						return json({ limits: connectionPathLimits() });
					}
					if (!Array.isArray(req?.allowedPrefixes))
						return json(
							{
								error:
									"allowedPrefixes must be an array of absolute paths or null",
							},
							{ status: 400 },
						);
					const prefixes: string[] = [];
					for (const item of req.allowedPrefixes) {
						const prefix = typeof item === "string" ? item.trim() : "";
						if (!prefix.startsWith("/"))
							return json(
								{ error: "every allowed path prefix must start with /" },
								{ status: 400 },
							);
						prefixes.push(prefix);
					}
					await setUserConnectionPathPrefixes(userId, prefixes);
					return json({ limits: connectionPathLimits() });
				}
			}
			if (seg[0] === "groups") {
				if (seg.length === 1 && method === "GET")
					return json(await listGroups());
				if (seg.length === 1 && method === "POST") {
					const req = await body();
					const roles = Array.isArray(req?.roles)
						? req.roles
						: req?.orgAdmin
							? ["organization-administrator"]
							: [];
					return json(
						await createGroup(
							String(req.name ?? ""),
							String(req.description ?? ""),
							roles,
						),
					);
				}
				if (seg.length === 2 && method === "PUT") {
					const req = await body();
					if (
						typeof req?.name === "string" ||
						typeof req?.description === "string"
					) {
						await updateGroup(seg[1], {
							name: req.name,
							description: req.description,
						});
					}
					if (Array.isArray(req?.roles)) {
						await setGroupOrganizationRoles(
							seg[1],
							req.roles,
							currentUser().id,
						);
					} else if (typeof req?.orgAdmin === "boolean") {
						await setGroupOrgAdmin(seg[1], req.orgAdmin, currentUser().id);
					}
					if (Array.isArray(req?.members)) {
						const existing = (await listGroups()).find((g) => g.id === seg[1]);
						if (existing) {
							const wanted = new Set(req.members.map(String));
							const toAdd = [...wanted].filter(
								(m) => !existing.members.includes(m),
							);
							const toRemove = existing.members.filter((m) => !wanted.has(m));
							await changeMembers(seg[1], toAdd, toRemove);
						}
					}
					return json(
						(await listGroups()).find((g) => g.id === seg[1]) ?? {
							error: "not found",
						},
					);
				}
				if (seg.length === 2 && method === "DELETE") {
					await deleteGroup(seg[1]);
					return json({ ok: true });
				}
			}
			if (seg[0] === "tokens") {
				if (seg.length === 1 && method === "GET")
					return json((await listTokens()).map(({ hash, ...token }) => token));
				if (seg.length === 2 && method === "DELETE") {
					await deleteToken(seg[1]);
					return json({ ok: true });
				}
			}
			if (seg[0] === "sessions" && method === "GET")
				return json(await listSessions());
		} catch (e) {
			return fail(e);
		}
		return json({ error: "not found" }, { status: 404 });
	},
};

export const adminPage: Service = {
	name: "fossantir-admin-page",
	prefix: "/fossantir/admin/auth",
	handle: () => Response.redirect("/workspace/fossantir-access", 302),
};

export default api;
