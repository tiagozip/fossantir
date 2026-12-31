import { pg } from "../db";
import { deleteCredential, putCredential } from "../lib/credentials";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

const scope = "external-system-connector";

export default {
	name: "connector-credentials",
	prefix: "/ai-fde/api/connector-credentials/v1",
	async handle({ path, method, body }) {
		if (path.endsWith("/configuration") && method === "GET") {
			const [row] = await pg`select count(*)::int as count from encrypted_credentials where scope = ${scope}`;
			return json(row.count > 0);
		}
		if (!path.endsWith("/credentials") || method !== "PUT") return undefined;
		if (!currentUser().isAdmin) return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, 403);
		const request = await body();
		const changes = request?.changes;
		if (typeof request?.sourceSystemId !== "string" || !request.sourceSystemId ||
			typeof request?.namespaceRid !== "string" || !request.namespaceRid ||
			!changes || typeof changes.updatedSecrets !== "object" || changes.updatedSecrets === null || Array.isArray(changes.updatedSecrets) ||
			!Object.values(changes.updatedSecrets).every((value) => typeof value === "string") ||
			!Array.isArray(changes.removedSecrets) || !changes.removedSecrets.every((alias: unknown) => typeof alias === "string"))
			return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
		const id = (alias: string) => JSON.stringify([request.namespaceRid, request.sourceSystemId, alias]);
		for (const [alias, secret] of Object.entries(changes.updatedSecrets)) await putCredential(scope, id(alias), secret);
		for (const alias of changes.removedSecrets) await deleteCredential(scope, id(alias));
		return new Response(null, { status: 204 });
	},
} satisfies Service;
