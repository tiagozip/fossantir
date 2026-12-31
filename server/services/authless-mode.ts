import { kvGet, kvSet } from "../db";
import { currentUser } from "../lib/current-user";
import { byRid } from "../lib/store";
import { json, type Service } from "../router";

export const handleAuthless: Service["handle"] = async ({ path, method }) => {
	const id = decodeURIComponent(path.split("/").at(-1) ?? "");
	if (!id || id === "authless-mode") return undefined;
	const documents = await kvGet<{ rid: string }[]>("slate", "documents") ?? [];
	const doc = documents.find((entry) => entry.rid === id || entry.rid.split(".").at(-1) === id);
	if (!doc && byRid(id)?.type !== "slate-document") return json({ errorName: "Slate:DocumentNotFound" }, 404);
	const key = doc?.rid ?? id;
	if (method === "GET") return json((await kvGet<{ enabled: boolean }>("slate-authless", key))?.enabled ?? false);
	if (method !== "POST" && method !== "DELETE") return undefined;
	if (!currentUser().isAdmin && byRid(key)?.createdBy !== currentUser().id)
		return json({ errorName: "Default:PermissionDenied" }, 403);
	await kvSet("slate-authless", key, { enabled: method === "POST" });
	return new Response(null, { status: 204 });
};

export default {
	name: "authless-mode",
	prefix: "/ai-fde/api/authless-mode",
	handle: handleAuthless,
} satisfies Service;
