import { kvGet, kvSet, migrate } from "../db";
import { authorize, governedRid, READ, WRITE } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

type Import = {
	artifactImportRid: string;
	foundryNamespaceRid: string;
	gothamNamespaceRid: string;
	mpxSystemId?: string;
	status: "ENABLED" | "PAUSED";
	config: Record<string, unknown>;
	createdBy: string;
	createdAt: string;
};

const namespace = "gotham-artifact-import";
const failure = (status: number, message: string) => json({
	errorCode: status === 404 ? "NOT_FOUND" : "INVALID_ARGUMENT",
	errorName: status === 404 ? "Default:NotFound" : "Default:InvalidArgument",
	parameters: { message },
}, status);

const allowed = async (item: Import, operation: string) => {
	if (currentUser().isAdmin || item.createdBy === currentUser().id) return true;
	if (!governedRid(item.foundryNamespaceRid)) return false;
	return (await authorize(item.foundryNamespaceRid, operation)).allowed;
};

export default {
	name: "gotham-artifact-import",
	prefix: "/ai-fde/api/artifact-import",
	handle: async ({ path, method, body }) => {
		const rest = path.slice("/ai-fde/api/artifact-import".length).split("/").filter(Boolean).map(decodeURIComponent);
		await migrate();
		if (rest[0] === "create" && method === "PUT") {
			const input = await body();
			if (!input.foundryNamespaceRid || !input.gothamNamespaceRid) return failure(400, "both namespace rids are required");
			const item: Import = {
				artifactImportRid: `ri.gotham.main.artifact-import.${crypto.randomUUID()}`,
				foundryNamespaceRid: input.foundryNamespaceRid,
				gothamNamespaceRid: input.gothamNamespaceRid,
				...(input.mpxSystemId ? { mpxSystemId: input.mpxSystemId } : {}),
				status: "ENABLED",
				config: { classificationMarkings: input.classificationMarkings ?? [] },
				createdBy: currentUser().id,
				createdAt: new Date().toISOString(),
			};
			await kvSet(namespace, item.artifactImportRid, item);
			return json(item);
		}
		if (rest.length === 2 && rest[1] === "all" && method === "GET") {
			const { pg } = await import("../db");
			const rows = await pg`select value from kv where namespace = ${namespace} and value->>'foundryNamespaceRid' = ${rest[0]} order by key`;
			const visible = [];
			for (const row of rows) if (await allowed(row.value as Import, READ)) visible.push(row.value);
			return json(visible);
		}
		const input = method === "PUT" && rest[0] === "update-config" ? await body() : {};
		const rid = rest[0] === "update-config" ? input.artifactImportRid : rest[0];
		if (!rid) return undefined;
		const item = await kvGet<Import>(namespace, rid);
		if (!item || !(await allowed(item, method === "GET" ? READ : WRITE))) return failure(404, `import ${rid} not found`);
		if (rest.length === 1 && method === "GET") return json(item);
		if (rest.length === 1 && method === "DELETE") {
			const { pg } = await import("../db");
			await pg`delete from kv where namespace = ${namespace} and key = ${rid}`;
			return json({});
		}
		if (method !== "PUT") return undefined;
		if (rest[0] === "update-config") {
			if (!input.config || typeof input.config !== "object" || Array.isArray(input.config)) return failure(400, "config must be an object");
			item.config = { ...item.config, ...input.config };
		} else if (rest[1] === "pause") item.status = "PAUSED";
		else if (rest[1] === "resume") item.status = "ENABLED";
		else return undefined;
		await kvSet(namespace, rid, item);
		return json(item);
	},
} satisfies Service;
