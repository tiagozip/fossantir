import { kvGet, kvSet, transaction } from "../db";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

type Stash = {
	analysis: Record<string, unknown>;
	objectSetRid: string;
	objectTypeRids: string[];
	createdBy: string;
	isPublic: boolean;
};
const prefix = "/hubble-server/api/insight/stash";
const invalid = () => json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);

export default {
	name: "insight-stash",
	prefix,
	async handle({ path, method, body }) {
		const action = path.slice(prefix.length);
		if (method !== "POST" || !["/save", "/load", "/update-visibility"].includes(action)) return undefined;
		const request = await body();
		const user = currentUser();
		if (action === "/save") {
			if (
				!request?.analysis ||
				typeof request.analysis !== "object" ||
				Array.isArray(request.analysis) ||
				typeof request.temporaryObjectSetRid !== "string" ||
				!Array.isArray(request.objectTypeRids) ||
				!request.objectTypeRids.every((rid: unknown) => typeof rid === "string")
			)
				return invalid();
			const locator = crypto.randomUUID();
			await kvSet("hubble-insight-stash", locator, {
				analysis: request.analysis,
				objectSetRid: request.temporaryObjectSetRid,
				objectTypeRids: request.objectTypeRids,
				createdBy: user.id,
				isPublic: false,
			} satisfies Stash);
			return json({ locator });
		}
		if (typeof request?.locator !== "string") return invalid();
		return transaction(async () => {
			const stash = await kvGet<Stash>("hubble-insight-stash", request.locator);
			if (!stash) return json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound" }, 404);
			const isCreator = stash.createdBy === user.id;
			if (!isCreator && (action === "/update-visibility" || !stash.isPublic))
				return json({ errorCode: "PERMISSION_DENIED", errorName: "Insight:WorkbookStashPermissionDenied" }, 403);
			if (action === "/load")
				return json({
					analysis: stash.analysis,
					objectSetRid: stash.objectSetRid,
					objectTypeRids: stash.objectTypeRids,
					isPublic: stash.isPublic,
					isCreator,
				});
			if (typeof request.isPublic !== "boolean") return invalid();
			await kvSet("hubble-insight-stash", request.locator, { ...stash, isPublic: request.isPublic });
			return new Response(null, { status: 204 });
		});
	},
} satisfies Service;
