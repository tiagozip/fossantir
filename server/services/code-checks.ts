import { kvGet, kvSet, pg } from "../db";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

const prefix = "/data-health/api";
type Definition = Record<string, unknown>;
const record = (value: unknown): value is Definition =>
	typeof value === "object" && value !== null && !Array.isArray(value);
const ids = (value: unknown): string[] => {
	if (Array.isArray(value)) return value.filter((id): id is string => typeof id === "string");
	if (!record(value)) return [];
	const values = value.versionIds ?? value.versions ?? value.ids ?? value.requests;
	return Array.isArray(values)
		? values.map((item) => typeof item === "string" ? item : record(item) ? item.versionId : undefined).filter((id): id is string => typeof id === "string")
		: Object.keys(value);
};
const fetchDefinition = (id: string) => kvGet<Definition>("code-checks", `definition:${id}`);
const fetchDefinitions = async (versionIds: string[]) => {
	if (!versionIds.length) return {};
	const keys = versionIds.map((id) => `definition:${id}`);
	const rows = (await pg`select key, value from kv where namespace = 'code-checks' and key = any(${keys}::text[])`) as { key: string; value: Definition }[];
	return Object.fromEntries(rows.map(({ key, value }) => [key.slice("definition:".length), value]));
};
const svc: Service = {
	name: "code-checks",
	prefix,
	handle: async ({ method, path, body }) => {
		const rest = path.slice(prefix.length);
		if (rest === "/code-checks" && method === "POST") {
			const input = await body();
			const definitions = Array.isArray(input) ? input : Array.isArray(input?.definitions) ? input.definitions : [input];
			const entries = definitions.filter((entry: unknown): entry is Definition => record(entry) && Object.keys(entry).length > 0);
			if (entries.length === 0) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
			const user = currentUser();
			const pending = entries.map((entry: Definition) => {
				const id = String(entry.versionId ?? (record(entry.version) ? entry.version.id : undefined) ?? entry.id ?? crypto.randomUUID());
				return { id, value: { ...entry, versionId: id } };
			});
			for (const { id } of pending) {
				const owner = await kvGet<string>("code-checks", `owner:${id}`);
				const exists = owner !== undefined || (await fetchDefinition(id)) !== undefined;
				if (exists && !user.isAdmin && owner !== user.id)
					return json({ errorCode: "PERMISSION_DENIED", errorName: "CodeChecks:PermissionDenied", parameters: { versionId: id } }, 403);
			}
			const registered = new Map<string, Definition>();
			for (const { id, value } of pending) {
				if ((await kvGet<string>("code-checks", `owner:${id}`)) === undefined)
					await kvSet("code-checks", `owner:${id}`, user.id);
				await kvSet("code-checks", `definition:${id}`, value);
				registered.set(id, value);
			}
			return json({ definitions: Object.fromEntries(registered) });
		}
		if (rest.startsWith("/code-checks/") && method === "GET" && !rest.slice("/code-checks/".length).includes("/")) {
			const id = decodeURIComponent(rest.slice("/code-checks/".length));
			const definition = await fetchDefinition(id);
			return definition ? json(definition) : json({ errorCode: "NOT_FOUND", errorName: "CodeChecks:DefinitionNotFound", parameters: { versionId: id } }, 404);
		}
		if (method === "POST" && rest === "/code-checks/batch/definitions") {
			return json({ definitions: await fetchDefinitions(ids(await body())) });
		}
		if (method === "POST" && rest === "/code-checks/batch/registrations") {
			return json({ registrations: await fetchDefinitions(ids(await body())) });
		}
		return undefined;
	},
};
export default svc;
