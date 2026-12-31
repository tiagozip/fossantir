import { kvGet, kvWriter, pg } from "../db";
import { AccessDeniedError } from "./access";
import { currentUser } from "./current-user";

export const SOURCE_CREATORS = ["everyone", "admins", "groups"] as const;
export type SourceCreators = (typeof SOURCE_CREATORS)[number];
type SourceCreationSettings = { creators: SourceCreators; groupIds: string[] };

const settings: SourceCreationSettings = { creators: "everyone", groupIds: [] };
let loading: Promise<void> | undefined;

const load = () => {
	loading ??= kvGet<Partial<SourceCreationSettings>>("source-creation-settings", "state")
		.then((stored) => {
			Object.assign(settings, stored);
		})
		.catch(() => {
			loading = undefined;
		});
	return loading;
};

const save = kvWriter("source-creation-settings", "state", () => settings);

export const sourceCreationSettings = async () => {
	await load();
	return { creators: settings.creators, groupIds: [...settings.groupIds] };
};

export const setSourceCreationSettings = async (creators: SourceCreators, groupIds: string[]) => {
	await load();
	settings.creators = creators;
	settings.groupIds = [...new Set(groupIds)];
	await save();
	return sourceCreationSettings();
};

export const canCreateSources = async () => {
	const user = currentUser();
	if (user.isAdmin) return true;
	const { creators, groupIds } = await sourceCreationSettings();
	if (creators === "everyone") return true;
	if (creators === "admins" || !groupIds.length) return false;
	const rows = await pg`select 1 from group_members where user_id::text = ${user.id} and group_id::text = any(${groupIds}::text[]) limit 1`.catch(() => []);
	return rows.length > 0;
};

export const assertCanCreateSources = async () => {
	if (await canCreateSources()) return;
	throw new AccessDeniedError({ allowed: false, resource: "", operation: "magritte:create-source", reason: "role" });
};
