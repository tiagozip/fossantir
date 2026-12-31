import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

type Stylesheet = {
	rid: string;
	parentNamespaceRid: string;
	content: string;
	createdBy?: string;
	metadata: { name: string; organizationMarkingIds: string[]; version: number };
};

const mayModify = (sheet: Stylesheet | undefined) =>
	!sheet || currentUser().isAdmin || sheet.createdBy === currentUser().id;

const denied = () =>
	json({ errorCode: "PERMISSION_DENIED", errorName: "Slate:PermissionDenied" }, 403);

const mount = (prefix: string): Service => ({
	name: "custom-stylesheet",
	prefix,
	handle: async ({ path, method, body }) => {
		const rest = path.slice(prefix.length).split("/").filter(Boolean).map(decodeURIComponent);
		if (rest.length > (method === "GET" && rest[0] === "load" ? 2 : 1)) return undefined;
		if (method === "GET" && (!rest[0] || (rest[0] === "load" && !rest[1]))) return undefined;
		await migrate();
		return transaction(async () => {
		if (method !== "GET") await pg`select pg_advisory_xact_lock(hashtext('slate:stylesheets'))`;
		const sheets = (await kvGet<Stylesheet[]>("slate", "stylesheets")) ?? [];
		if (method === "GET" && rest[0] !== "load")
			return json(sheets.filter((sheet) => sheet.parentNamespaceRid === rest[0]));
		const rid = rest[0] === "load" ? rest[1] : rest[0];
		const sheet = sheets.find((entry) => entry.rid === rid);
		if (rid && !sheet)
			return json({ errorCode: "NOT_FOUND", errorName: "Slate:StylesheetNotFound" }, 404);
		if (method === "GET") return json(sheet);
		if (method === "DELETE" && sheet) {
			if (!mayModify(sheet)) return denied();
			await kvSet("slate", "stylesheets", sheets.filter((entry) => entry.rid !== rid));
			return new Response(null, { status: 204 });
		}
		if (method !== "POST") return undefined;
		if (!mayModify(sheet)) return denied();
		const input = (await body()) ?? {};
		if (typeof input.name !== "string" || !input.name.trim() || typeof input.content !== "string" || (!sheet && typeof input.parentNamespaceRid !== "string"))
			return json({ errorCode: "INVALID_ARGUMENT", errorName: "Slate:InvalidStylesheet" }, 400);
		const updated: Stylesheet = {
			rid: sheet?.rid ?? `ri.slate.main.stylesheet.${crypto.randomUUID()}`,
			parentNamespaceRid: sheet?.parentNamespaceRid ?? input.parentNamespaceRid,
			content: input.content,
			createdBy: sheet?.createdBy ?? currentUser().id,
			metadata: {
				name: input.name,
				organizationMarkingIds: input.organizationMarkingIds ?? [],
				version: (sheet?.metadata.version ?? 0) + 1,
			},
		};
		await kvSet("slate", "stylesheets", [...sheets.filter((entry) => entry.rid !== rid), updated]);
		return json(updated);
		});
	},
});

export const customStylesheet = mount("/ai-fde/api/customStylesheet");
export const slateStylesheet = mount("/slate/api/customStylesheet");
