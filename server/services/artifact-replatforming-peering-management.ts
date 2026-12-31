import { kvGet, kvSet } from "../db";
import { endpointNotFound, permissionDenied } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { type Ctx, json, type Service } from "../router";

const prefix = "/ai-fde/api/artifact-replatforming-peering-management";
const namespace = "artifact-replatforming-peering-management";

export default {
	name: "artifact-replatforming-peering-management",
	prefix,
	async handle(ctx: Ctx) {
		const operation = ctx.path.slice(prefix.length);
		const read = operation === "/get-is-arp-config" && ctx.method === "POST";
		const write = operation === "/update-is-arp-config" && ctx.method === "PUT";
		if (!read && !write)
			return endpointNotFound("ArtifactReplatformingPeeringManagementService", ctx.method, ctx.path);
		if (write && !currentUser().isAdmin) return permissionDenied();
		const input = await ctx.body();
		if (
			typeof input?.localRelationshipRid !== "string" || !input.localRelationshipRid ||
			typeof input?.gothamNamespaceRid !== "string" || !input.gothamNamespaceRid ||
			(write && typeof input.isArp !== "boolean")
		)
			return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
		const key = JSON.stringify([input.localRelationshipRid, input.gothamNamespaceRid]);
		const config = await kvGet<{ localIsArp: boolean; remoteIsArp: boolean }>(namespace, key);
		if (read) return json(config ?? { localIsArp: false, remoteIsArp: false });
		await kvSet(namespace, key, { localIsArp: input.isArp, remoteIsArp: config?.remoteIsArp ?? false });
		return json({});
	},
} satisfies Service;
