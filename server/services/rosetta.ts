import { handleRosettaMetadata } from "../lib/rosetta-metadata";
import { type Ctx, json, type Service } from "../router";

const prefix = "/documentation/api";

export default {
	name: "rosetta",
	prefix,
	async handle(ctx: Ctx) {
		const path = ctx.path.slice(prefix.length);
		if (path.startsWith("/metadata/")) return handleRosettaMetadata(path, ctx.method, ctx.body);
		if (ctx.method !== "POST") return undefined;
		if (
			path === "/v2/release-notes/pagination" ||
			path === "/v2/release-notes/paginationV2" ||
			path === "/v2/release-notes/date"
		) return json({ releaseNotes: [], nextOffset: null });
		if (path === "/v2/release-notes/media") return json({ errorCode: "NOT_FOUND", errorName: "ReleaseNotesService:MediaNotFound" }, { status: 404 });
		return undefined;
	},
} satisfies Service;
