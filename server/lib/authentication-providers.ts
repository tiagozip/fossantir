import { pg } from "../db";
import { getProvider, type OidcConfig, type Provider } from "./accounts";
import { currentUser } from "./current-user";
import { decryptSecret, encryptSecret, type EncryptedPayload } from "./credentials";
import { org } from "./store";
import { enrollmentRid } from "./workspace-settings-store";

const prefix = "ri.multipass..authentication-provider.";
export const providerRid = (id: string) => `${prefix}${id}`;
export const providerId = (rid: string) => rid.startsWith(prefix) ? rid.slice(prefix.length) : rid;
export const object = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
export const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
export const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string");
export const defaultCategory = { type: "userDirectoryV2", userDirectoryV2: {} };

export type Administration = {
	realm: string;
	enrollment_rid: string;
	settings: Record<string, unknown>;
	category: Record<string, unknown>;
};
export const administration = async (p: Provider): Promise<Administration> => {
	const [row] = await pg`select realm, enrollment_rid, settings, category from authentication_provider_administration where provider_id = ${p.id}`;
	if (!row) return { realm: p.id, enrollment_rid: enrollmentRid, settings: {}, category: defaultCategory };
	const data = row as Administration;
	for (const key of ["privateKey", "keyStore"]) {
		if (object(data.settings[key]).ciphertext) data.settings[key] = decryptSecret(data.settings[key] as EncryptedPayload);
	}
	return data;
};
export const saveAdministration = (id: string, data: Administration) => {
	const settings = { ...data.settings };
	for (const key of ["privateKey", "keyStore"]) {
		if (settings[key] !== undefined) settings[key] = encryptSecret(settings[key]);
	}
	return pg`insert into authentication_provider_administration (provider_id, realm, enrollment_rid, settings, category)
		values (${id}, ${data.realm}, ${data.enrollment_rid}, ${settings}, ${data.category})
		on conflict (provider_id) do update set realm = excluded.realm, enrollment_rid = excluded.enrollment_rid, settings = excluded.settings, category = excluded.category`;
};
export const byRealm = async (realm: string) => {
	const [row] = await pg`select provider_id from authentication_provider_administration where realm = ${realm}`;
	if (row) return getProvider(row.provider_id);
	const p = await getProvider(realm);
	return p && (await administration(p)).realm === realm ? p : undefined;
};

const mapper = (name: string) => ({ aggregation: "FIRST", attributeNames: name ? [name] : [], format: "CASE_SENSITIVE", replacements: [] });
const first = (value: unknown) => {
	const raw = Array.isArray(value) ? value : object(value).attributeNames;
	return strings(raw) ? raw[0] : undefined;
};
export const fromNativeOidc = (oidc: Record<string, unknown>): Partial<OidcConfig> => {
	const users = object(oidc.users);
	return {
		...(typeof oidc.issuer === "string" ? { issuer: oidc.issuer } : {}),
		...(typeof oidc.clientId === "string" ? { clientId: oidc.clientId } : {}),
		...(text(oidc.clientSecret) ? { clientSecretRef: text(oidc.clientSecret) } : {}),
		...(strings(oidc.scope) ? { scopes: oidc.scope } : {}),
		...Object.fromEntries(Object.entries({
			usernameClaim: first(users.usernameAttributeMapper),
			emailClaim: first(users.emailAttributeMapper),
			displayNameClaim: first(users.firstNameAttributeMapper),
			groupsClaim: typeof oidc.groupsClaim === "string" ? oidc.groupsClaim : undefined,
		}).filter(([, value]) => value !== undefined)),
		...(oidc.groupMapping ? { groupMapping: Object.fromEntries(Object.entries(object(oidc.groupMapping)).filter((entry): entry is [string, string] => typeof entry[1] === "string")) } : {}),
	};
};

const publicSettings = (settings: Record<string, unknown>) => Object.fromEntries(Object.entries(settings).filter(([key]) => !["privateKey", "keyStore", "clientSecret", "clientSecretRef", "scimToken", "scimTokenHash"].includes(key)));
export const providerView = (p: Provider, data: Administration) => {
	const common = { ...publicSettings(data.settings), name: p.id, realm: data.realm, displayName: p.displayName, enabled: p.enabled };
	if (p.type === "saml") return { type: "saml", saml: { groupAssignmentRules: { rules: [] }, ...common } };
	if (p.type === "userDirectoryV2" || p.type === "managedByPalantir") return { type: p.type, [p.type]: common };
	return {
		type: "oidc",
		oidc: {
			clientAuthenticationMethod: "CLIENT_SECRET_POST",
			authorizationEndpoint: "", tokenEndpoint: "", jwkSetUri: "", userInfoEndpoint: null, endSessionEndpoint: null,
			refreshJwkSet: true, prompt: [], networkPolicyRids: [], supportedHosts: [], supportedUsernamePatterns: [], asyncUserManagers: [],
			clients: {}, scimEnabled: false, organizations: [org.rid], defaultOrganization: org.rid, hosts: ["localhost"],
			attributes: {}, groupAttributes: [], groups: { attributes: [], pattern: null }, importGroupsBehavior: "IMPORT_ALL", groupAssignmentRules: { rules: [] },
			...common,
			issuer: p.type === "oidc" ? p.config.issuer ?? "" : `fossantir:${p.type}`,
			clientId: p.config.clientId ?? "", clientSecret: p.config.clientSecretRef ?? "", scope: p.config.scopes ?? ["openid"],
			groupsClaim: p.config.groupsClaim, groupMapping: p.config.groupMapping,
			users: {
				idAttributeMapper: mapper("sub"), lastNameAttributeMapper: mapper(""), additionalAttributeMappers: {},
				...object(data.settings.users),
				usernameAttributeMapper: mapper(p.config.usernameClaim ?? "preferred_username"),
				emailAttributeMapper: mapper(p.config.emailClaim ?? "email"),
				firstNameAttributeMapper: mapper(p.config.displayNameClaim ?? "name"),
			},
		},
	};
};
export const nativeView = async (p: Provider, data?: Administration) => ({ rid: providerRid(p.id), provider: providerView(p, data ?? await administration(p)) });
export const myProviderSettings = async () => {
	const [identity] = await pg`select p.id from oidc_identities i join auth_providers p on p.id = i.provider_id
		where i.user_id::text = ${currentUser().id} and p.enabled order by p.created_at, p.id limit 1`;
	const provider = identity ? await getProvider(identity.id) : undefined;
	const data = provider ? await administration(provider) : undefined;
	return { realm: data?.realm ?? "fossantir", groupAccessMessage: text(data?.settings.groupAccessMessage), groupAccessUrl: text(data?.settings.groupAccessUrl) };
};
