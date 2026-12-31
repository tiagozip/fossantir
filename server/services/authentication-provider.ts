import { createHash, randomBytes } from "node:crypto";
import { pg, transaction } from "../db";
import { AccountError, createAdministrativeProvider, createGroup, createOidcProvider, deleteGroup, deleteProvider, getProvider, listProviders, type Provider, updateGroup, updateProvider } from "../lib/accounts";
import { administration, byRealm, fromNativeOidc, myProviderSettings, nativeView, object, providerId, providerView, saveAdministration, strings, text } from "../lib/authentication-providers";
import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { readEnrollments } from "../lib/enrollment-store";
import { discoverOidc, fetchJwkSet, samlKeyPair, samlMetadata, validateKeyStore } from "../lib/identity-provider-metadata";
import { org } from "../lib/store";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { type Ctx, json, type Service } from "../router";
import { forgetGroup, setCustomAttributes, setGroupOrganizations } from "./_multipass-group-settings";

const missing = () => resourceNotFound("Default:NotFound");
const noContent = () => new Response(null, { status: 204 });
const invalid = (message: string) => invalidArgument("Default:InvalidArgument", { message });
const validEnrollment = async (rid: string) => Object.hasOwn((await readEnrollments()).enrollments, rid);
const normalize = (input: unknown) => {
	const request = object(input);
	const type = text(request.type) || "oidc";
	return { type, config: object(request[type] ?? request) };
};
const create = async (input: unknown, enrollment: string, forcedType?: "userDirectoryV2" | "managedByPalantir") => {
	const parsed = normalize(input);
	const type = forcedType ?? parsed.type;
	const config = forcedType ? object(input) : parsed.config;
	const name = text(config.displayName ?? config.name) || text(object(input).displayName);
	if (!name) throw new AccountError("displayName is required");
	const realm = text(config.realm) || `${type}-${crypto.randomUUID()}`;
	if (await byRealm(realm)) throw new AccountError("realm already exists", 409);
	const provider = type === "oidc" ? await createOidcProvider(name, fromNativeOidc(config), config.enabled === true) :
		type === "saml" || type === "userDirectoryV2" || type === "managedByPalantir" ? await createAdministrativeProvider(type, name) : undefined;
	if (!provider) throw new AccountError("unsupported provider type");
	const data = await administration(provider);
	data.realm = realm;
	data.enrollment_rid = enrollment;
	data.settings = { ...config };
	delete data.settings.clientSecret;
	delete data.settings.privateKey;
	await saveAdministration(provider.id, data);
	return provider;
};
const modify = async (provider: Provider, input: unknown) => {
	const request = normalize(input);
	if (object(input).type && request.type !== provider.type) throw new AccountError("provider type cannot be changed");
	const config = request.config;
	const data = await administration(provider);
	const realm = text(config.realm) || data.realm;
	const collision = await byRealm(realm);
	if (collision && collision.id !== provider.id) throw new AccountError("realm already exists", 409);
	const updated = await updateProvider(provider.id, {
		displayName: text(config.displayName) || undefined,
		enabled: typeof config.enabled === "boolean" ? config.enabled : undefined,
		config: provider.type === "oidc" ? fromNativeOidc(config) : undefined,
	});
	data.realm = realm;
	const { clientSecret: _clientSecret, privateKey: _privateKey, keyStore: _keyStore, ...settings } = config;
	data.settings = { ...data.settings, ...settings };
	await saveAdministration(provider.id, data);
	return updated;
};
const errorResponse = (error: unknown) => error instanceof AccountError ? json({ errorCode: error.status === 404 ? "NOT_FOUND" : error.status === 409 ? "CONFLICT" : "INVALID_ARGUMENT", errorName: error.status === 404 ? "Default:NotFound" : error.status === 409 ? "Default:Conflict" : "Default:InvalidArgument", parameters: { message: error.message } }, error.status) : invalid(error instanceof Error ? error.message : "invalid request");

const refreshJwks = async (provider: Provider) => {
	if (provider.type !== "oidc" || !provider.config.issuer) throw new AccountError("OIDC issuer is required");
	const metadata = await discoverOidc({ issuer: provider.config.issuer });
	const keys = await fetchJwkSet(metadata.jwkSetUri);
	const data = await administration(provider);
	data.settings = { ...data.settings, ...metadata, jwkSet: keys };
	await saveAdministration(provider.id, data);
	return keys;
};
const refreshSaml = async (provider: Provider) => {
	if (provider.type !== "saml") throw new AccountError("SAML provider required");
	const data = await administration(provider);
	const metadata = await samlMetadata(data.settings.identityProviderMetadataUrl ?? data.settings.metadataUrl ?? data.settings.identityProviderMetadata ?? data.settings.metadata);
	data.settings = { ...data.settings, identityProviderMetadata: metadata };
	await saveAdministration(provider.id, data);
	return metadata;
};
const generateKeys = async (provider: Provider, input: unknown) => {
	if (provider.type !== "saml") throw new AccountError("SAML provider required");
	const data = await administration(provider);
	const pair = await samlKeyPair(text(data.settings.entityId) || data.realm, input);
	data.settings = { ...data.settings, privateKey: pair.privateKey, certificate: pair.certificate, fingerprint: pair.fingerprint, expiresAt: pair.expiresAt };
	delete data.settings.keyStore;
	await saveAdministration(provider.id, data);
	const { privateKey: _privateKey, ...result } = pair;
	return result;
};

const controlPanel = async ({ path, method, body, url }: Ctx) => {
	const parts = path.slice("/control-panel/api/".length).split("/").map(decodeURIComponent);
	if (parts[0] !== "authentication-provider") return undefined;
	const [_, id, sub, item, detail] = parts;
	if (!currentUser().isAdmin) return permissionDenied();
	try {
		if (parts.length === 3 && id === "oidc" && sub === "discover" && method === "POST") return json(await discoverOidc(await body()));
		if (parts.length === 2 && id === "categories" && method === "PUT") {
			const ids = await body();
			if (!strings(ids)) return invalid("provider RIDs must be an array");
			const result: Record<string, unknown> = {};
			for (const rid of ids) {
				const provider = await getProvider(providerId(rid));
				if (provider && provider.type !== "oidc" && provider.type !== "saml") result[rid] = (await administration(provider)).category;
			}
			return json(result);
		}
		if (parts.length === 5 && id === "enrollment" && item === "oidc" && detail === "discover" && method === "PUT") {
			if (!(await validEnrollment(sub))) return missing();
			return json(await discoverOidc(await body()));
		}
		if (parts.length === 4 && id === "enrollment" && item === "samlIdentityProviderMetadata" && method === "PUT") {
			if (!(await validEnrollment(sub))) return missing();
			return json(await samlMetadata(await body()));
		}
		if (id === "enrollment" && !item && method === "GET") {
			if (!(await validEnrollment(sub))) return missing();
			const providers = await listProviders();
			const views = await Promise.all(providers.map(async (p) => ({ p, data: await administration(p) })));
			return json(await Promise.all(views.filter((v) => v.data.enrollment_rid === sub).map((v) => nativeView(v.p, v.data))));
		}
		if (parts.length === 4 && id === "enrollment" && (item === "create" || item === "create-user-directory-v2-provider") && method === "POST") {
			if (!(await validEnrollment(sub))) return missing();
			const request = await body();
			const provider = await transaction(() => create(request, sub, item === "create" ? undefined : "userDirectoryV2"));
			return json(await nativeView(provider));
		}
		if (parts.length === 5 && id === "organization" && item === "create" && detail === "managed-by-palantir" && method === "POST") {
			if (sub !== org.rid) return missing();
			const provider = await transaction(() => create({ displayName: url.searchParams.get("displayName") }, enrollmentRid, "managedByPalantir"));
			return json(await nativeView(provider));
		}
		if (!id || ["enrollment", "organization", "oidc", "categories"].includes(id)) return undefined;
		const providerRoute =
			(parts.length === 2 && ["GET", "PUT", "DELETE"].includes(method)) ||
			(parts.length === 3 && (
				(method === "PUT" && ["update-category", "entityId", "keyStore", "refreshJwkSet", "refreshIdentityProviderMetadata"].includes(sub)) ||
				(method === "POST" && ["entityId", "saml-key-pair", "group"].includes(sub))
			)) ||
			(parts.length === 4 && (
				(method === "PUT" && (sub === "enrollment" || (sub === "enabled" && ["true", "false"].includes(item)))) ||
				(sub === "groups" && ["PUT", "DELETE"].includes(method))
			)) ||
			(parts.length === 5 && sub === "groups" && method === "PUT" && ["attributes", "organizations"].includes(detail));
		if (!providerRoute) return undefined;
		const provider = await getProvider(providerId(id));
		if (!provider) return missing();
		if (!sub && method === "GET") return json((await nativeView(provider)).provider);
		if (!sub && method === "PUT") return json(await nativeView(await transaction(async () => modify(provider, await body()))));
		if (!sub && method === "DELETE") { await deleteProvider(provider.id); return noContent(); }
		if (sub === "enabled" && method === "PUT" && (item === "true" || item === "false")) return json(await nativeView(await updateProvider(provider.id, { enabled: item === "true" })));
		if (sub === "enrollment" && item && method === "PUT") {
			if (!(await validEnrollment(item))) return missing();
			const data = await administration(provider);
			data.enrollment_rid = item;
			await saveAdministration(provider.id, data);
			return json(await nativeView(provider, data));
		}
		if (sub === "update-category" && method === "PUT") {
			if (provider.type === "oidc" || provider.type === "saml") return invalid("directory provider required");
			const category = object(await body());
			if (!text(category.type)) return invalid("category type is required");
			const data = await administration(provider);
			data.category = category;
			await saveAdministration(provider.id, data);
			return noContent();
		}
		if (sub === "entityId" && (method === "PUT" || method === "POST")) {
			if (provider.type !== "saml") return invalid("SAML provider required");
			const request = await body();
			const entityId = method === "POST" ? `urn:fossantir:saml:${crypto.randomUUID()}` : text(typeof request === "string" ? request : object(request).entityId);
			if (!entityId) return invalid("entityId is required");
			const data = await administration(provider);
			data.settings.entityId = entityId;
			await saveAdministration(provider.id, data);
			return json(entityId);
		}
		if (sub === "keyStore" && method === "PUT") {
			if (provider.type !== "saml") return invalid("SAML provider required");
			const data = await administration(provider);
			const keyStore = validateKeyStore(await body());
			data.settings = { ...data.settings, certificate: keyStore.certificate, fingerprint: keyStore.fingerprint, expiresAt: keyStore.expiresAt, keyStore: { certificate: keyStore.certificate, privateKey: keyStore.privateKey } };
			delete data.settings.privateKey;
			await saveAdministration(provider.id, data);
			return noContent();
		}
		if (sub === "refreshJwkSet" && method === "PUT") return json(await refreshJwks(provider));
		if (sub === "refreshIdentityProviderMetadata" && method === "PUT") return json(await refreshSaml(provider));
		if (sub === "saml-key-pair" && method === "POST") return json(await generateKeys(provider, await body()));
		if (sub === "group" && method === "POST") {
			const request = object(await body());
			const name = text(request.groupName ?? request.name);
			if (!name) return invalid("groupName is required");
			const attrs = object(request.attributes);
			if (!Object.values(attrs).every(strings)) return invalid("attributes must contain arrays of strings");
			const group = await transaction(async () => {
				const description = attrs["multipass:description"];
				const created = await createGroup(name, strings(description) ? description[0] : "");
				await pg`insert into authentication_provider_groups (group_id, provider_id) values (${created.id}, ${provider.id})`;
				await setCustomAttributes(created.id, attrs);
				return created;
			});
			return json(group.id);
		}
		if (sub === "groups" && item) {
			const [mapping] = await pg`select group_id from authentication_provider_groups where group_id::text = ${item} and provider_id = ${provider.id}`;
			if (!mapping) return missing();
			if (!detail && method === "DELETE") { await transaction(async () => { await deleteGroup(item); await forgetGroup(item); }); return noContent(); }
			if (!detail && method === "PUT") {
				const request = await body();
				const name = text(typeof request === "string" ? request : object(request).groupName ?? object(request).name);
				if (!name) return invalid("group name is required");
				await updateGroup(item, { name });
				return noContent();
			}
			if (detail === "attributes" && method === "PUT") {
				const request = object(await body());
				const attrs = object(request.attributes ?? request);
				if (!Object.values(attrs).every(strings)) return invalid("attributes must contain arrays of strings");
				const desc = attrs["multipass:description"];
				await transaction(async () => {
					if (strings(desc) && desc[0] !== undefined) await updateGroup(item, { description: desc[0] });
					await setCustomAttributes(item, attrs);
				});
				return noContent();
			}
			if (detail === "organizations" && method === "PUT") {
				const request = await body();
				const ids = Array.isArray(request) ? request : object(request).organizationRids;
				if (!strings(ids) || ids.some((rid) => rid !== org.rid)) return invalid("only the local organization is supported");
				await setGroupOrganizations(item, [...new Set(ids)]);
				return noContent();
			}
		}
		return undefined;
	} catch (error) { return errorResponse(error); }
};

const multipass = async ({ path, method, body }: Ctx) => {
	const parts = path.slice("/multipass/api/".length).split("/").map(decodeURIComponent);
	if (parts[0] !== "providers" || parts[1] !== "v2") return undefined;
	const [_, __, sub, realm, tail] = parts;
	if (parts.length === 3 && sub === "me" && method === "GET") return json(await myProviderSettings());
	if (!currentUser().isAdmin) return permissionDenied();
	try {
		if (!sub && method === "GET") return json(await Promise.all((await listProviders()).map(async (p) => providerView(p, await administration(p)))));
		if (!sub && method === "POST") {
			const created = await transaction(async () => create(await body(), enrollmentRid));
			return json(providerView(created, await administration(created)));
		}
		if (!sub && method === "PUT") {
			const request = await body();
			const realms = Array.isArray(request) ? request : object(request).realms;
			if (!strings(realms)) return invalid("realms must be an array");
			const providers = await Promise.all(realms.map(byRealm));
			return json(await Promise.all(providers.filter((p): p is Provider => !!p).map(async (p) => providerView(p, await administration(p)))));
		}
		if (parts.length === 4 && sub === "oidc" && realm === "discover" && method === "POST") return json(await discoverOidc(await body()));
		if (parts.length === 4 && sub === "saml" && realm === "metadata" && method === "POST") return json(await samlMetadata(await body()));
		const name = sub === "realm" ? realm : (sub === "oidc" || sub === "saml") && realm === "realm" ? tail : undefined;
		if (!name) return undefined;
		const realmRoute =
			(sub === "realm" && parts.length === 4 && ["GET", "PUT", "DELETE"].includes(method)) ||
			(sub === "realm" && parts.length === 6 && tail === "scim" && parts[5] === "token" && method === "POST") ||
			(parts.length === 6 && method === "POST" && (
				(sub === "oidc" && parts[5] === "jwkSet") ||
				(sub === "saml" && ["metadata", "keys"].includes(parts[5]))
			));
		if (!realmRoute) return undefined;
		const provider = await byRealm(name);
		if (!provider) return missing();
		const action = sub === "realm" ? tail : parts[5];
		if (sub === "realm" && !action && method === "GET") return json(providerView(provider, await administration(provider)));
		if (sub === "realm" && !action && method === "PUT") { const updated = await transaction(async () => modify(provider, await body())); return json(providerView(updated, await administration(updated))); }
		if (sub === "realm" && !action && method === "DELETE") { await deleteProvider(provider.id); return noContent(); }
		if (sub === "realm" && action === "scim" && parts[5] === "token" && method === "POST") {
			const token = randomBytes(32).toString("base64url");
			const data = await administration(provider);
			data.settings.scimTokenHash = createHash("sha256").update(token).digest("hex");
			await saveAdministration(provider.id, data);
			return json({ token });
		}
		if (sub === "oidc" && action === "jwkSet" && method === "POST") return json(await refreshJwks(provider));
		if (sub === "saml" && action === "metadata" && method === "POST") return json(await refreshSaml(provider));
		if (sub === "saml" && action === "keys" && method === "POST") return json(await generateKeys(provider, await body()));
		return undefined;
	} catch (error) { return errorResponse(error); }
};

export const controlPanelAuthenticationProvider: Service = { name: "authentication-provider-control-panel", prefix: "/control-panel/api/authentication-provider", handle: controlPanel };
export const multipassAuthenticationProvider: Service = { name: "authentication-provider-multipass", prefix: "/multipass/api/providers/v2", handle: multipass };
