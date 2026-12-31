import { kvGet, kvSet, pg } from "../db";

const NS = "multipass-groups";

type Expirations = Record<string, string>;

const read = async <T>(kind: string, groupId: string) => kvGet<T>(NS, `${kind}:${groupId}`);
const write = (kind: string, groupId: string, value: unknown) => kvSet(NS, `${kind}:${groupId}`, value);

const contactPreferences = new Set(["DEFAULT", "EMAIL", "NO_CONTACT_PREFERENCE"]);

export const contactDetails = async (groupIds: string[]) =>
	Object.fromEntries(
		(await Promise.all(groupIds.map(async (id) => [id, (await read("contact", id)) ?? null] as const))).filter(
			([, value]) => value != null,
		),
	);

export const setContactDetails = async (groupId: string, request: { emailAddress?: unknown; contactPreference?: unknown }) => {
	const contactPreference = String(request?.contactPreference ?? "");
	if (!contactPreferences.has(contactPreference)) return false;
	const emailAddress = typeof request?.emailAddress === "string" && request.emailAddress ? request.emailAddress : null;
	if (contactPreference === "EMAIL" && !emailAddress) return false;
	await write("contact", groupId, { contactPreference, emailAddress });
	return true;
};

export const clearContactDetails = (groupId: string) =>
	pg`delete from kv where namespace = ${NS} and key = ${`contact:${groupId}`}`;

export const expirationSettings = async (groupIds: string[]) =>
	Object.fromEntries(
		await Promise.all(groupIds.map(async (id) => [id, (await read<object>("expiry-settings", id)) ?? {}] as const)),
	);

export const setExpirationSettings = (groupId: string, request: { maxExpiration?: unknown; maxDurationInSeconds?: unknown }) =>
	write("expiry-settings", groupId, {
		...(typeof request?.maxExpiration === "string" ? { maxExpiration: request.maxExpiration } : {}),
		...(typeof request?.maxDurationInSeconds === "number" ? { maxDurationInSeconds: request.maxDurationInSeconds } : {}),
	});

export const memberExpirations = async (groupId: string) => (await read<Expirations>("member-expirations", groupId)) ?? {};

export const changeMemberExpirations = async (groupId: string, set: Expirations, remove: string[]) => {
	const next = { ...(await memberExpirations(groupId)), ...set };
	for (const id of remove) delete next[id];
	await write("member-expirations", groupId, next);
};

export const expirationsForPrincipals = async (groupIds: string[], principalIds: string[]) => {
	const byGroup = await Promise.all(groupIds.map(async (id) => [id, await memberExpirations(id)] as const));
	return Object.fromEntries(
		principalIds.map((principalId) => [
			principalId,
			{
				expirationsByGroupId: Object.fromEntries(
					byGroup.filter(([, e]) => e[principalId]).map(([groupId, e]) => [groupId, e[principalId]]),
				),
			},
		]),
	);
};

const computed = new Set(["multipass:realm", "multipass:organization", "multipass:organization-rid", "multipass:description"]);

export const customAttributes = async () =>
	Object.fromEntries(
		(
			(await pg`select key, value from kv where namespace = ${NS} and key like 'attributes:%'`) as {
				key: string;
				value: Record<string, string[]>;
			}[]
		).map((row) => [row.key.slice("attributes:".length), row.value]),
	) as Record<string, Record<string, string[]>>;

export const groupOrganizations = async (groupId: string) => read<string[]>("organizations", groupId);
export const setGroupOrganizations = (groupId: string, organizations: string[]) => write("organizations", groupId, organizations);

export const setCustomAttributes = (groupId: string, attributes: Record<string, unknown>) =>
	write(
		"attributes",
		groupId,
		Object.fromEntries(
			Object.entries(attributes ?? {})
				.filter(([key, value]) => !computed.has(key) && Array.isArray(value))
				.map(([key, value]) => [key, (value as unknown[]).map(String)]),
		),
	);

export const forgetGroup = (groupId: string) =>
	pg`delete from kv where namespace = ${NS} and key like ${`%:${groupId}`}`;

type Managers = { memberManagers: string[]; managerManagers: string[] };

export const managers = async (groupId: string): Promise<Managers> => ({
	memberManagers: [],
	managerManagers: [],
	...((await read<Managers>("managers", groupId)) ?? {}),
});

const strings = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);

export const modifyManagers = async (groupId: string, request: Record<string, unknown>) => {
	const current = await managers(groupId);
	const apply = (list: string[], add: unknown, remove: unknown) => {
		const dropped = new Set(strings(remove));
		return [...new Set([...list, ...strings(add)])].filter((id) => !dropped.has(id));
	};
	await write("managers", groupId, {
		memberManagers: apply(current.memberManagers, request?.newMemberManagers, request?.deletedMemberManagers),
		managerManagers: apply(current.managerManagers, request?.newManagerManagers, request?.deletedManagerManagers),
	});
};

