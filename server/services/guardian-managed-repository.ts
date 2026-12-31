import { kvGet, kvSet, migrate, pg } from "../db";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

const namespace = "guardian-managed-repository";
const prefix = "/ai-fde/api/repositories";
const ridOf = (value: unknown) => typeof value === "string" ? value : value && typeof value === "object" && typeof (value as Record<string, unknown>).repositoryRid === "string" ? (value as { repositoryRid: string }).repositoryRid : undefined;
const invalid = () => json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument", parameters: { message: "repositoryRid is required" } }, 400);

export default {
	name: "guardian-managed-repository",
	prefix,
	handle: async ({ method, path, body }) => {
		const action = path.slice(prefix.length);
		await migrate();
		if (method === "GET" && action === "") {
			const rows = await pg`select value from kv where namespace = ${namespace} order by key`;
			return json(rows.map((row) => row.value));
		}
		if (method === "GET" && action.startsWith("/")) {
			const rid = decodeURIComponent(action.slice(1));
			const item = await kvGet(namespace, rid);
			return item ? json(item) : json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound" }, 404);
		}
		if (!((method === "POST" && (action === "/register" || action === "/registerForPreview")) || (method === "DELETE" && action === "/unregister"))) return undefined;
		const input = await body();
		const rid = ridOf(input);
		if (!rid) return invalid();
		if (method === "DELETE") {
			await pg`delete from kv where namespace = ${namespace} and key = ${rid}`;
			return json({});
		}
		const previous = await kvGet<Record<string, unknown>>(namespace, rid);
		const metadata = { ...(previous ?? {}), ...(typeof input === "object" && input !== null ? input : {}), repositoryRid: rid, preview: action === "/registerForPreview", registeredBy: currentUser().id };
		await kvSet(namespace, rid, metadata);
		return json(metadata);
	},
} satisfies Service;
