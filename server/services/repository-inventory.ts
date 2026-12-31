import { assertAccess, authorize } from "../lib/access";
import { defaultBranchOf, filesAt } from "../lib/code-repo";
import { conjureErrorResponse } from "../lib/conjure";
import { byRid } from "../lib/store";
import { json, type Service } from "../router";

type Alias = { type: "dataset"; dataset: { datasetRid: string } } | { type: "restrictedView"; restrictedView: { restrictedViewRid: string } };
const kinds = {
	aliases: "aliases",
	dashboards: "dashboards",
	"lms-models": "lmsModels",
	"model-assets": "modelAssets",
	transforms: "transforms",
} as const;
const service = {
	name: "RepositoryService",
	prefix: "/foundry-container-service/api/repositories",
	async handle(ctx) {
		const [repositoryRid, kind, extra] = ctx.path.slice(service.prefix.length).split("/").filter(Boolean).map(decodeURIComponent);
		if (ctx.method !== "GET" || !repositoryRid || !kind || extra || !Object.hasOwn(kinds, kind)) return undefined;
		if (byRid(repositoryRid)?.type !== "code-repository") return conjureErrorResponse("NOT_FOUND");
		await assertAccess(repositoryRid);
		const tree = filesAt(repositoryRid, defaultBranchOf(repositoryRid));
		const field = kinds[kind as keyof typeof kinds];
		if (kind === "transforms") return json({ transforms: [...tree].filter(([path, source]) => path.endsWith(".py") && /@transform(?:_df)?\s*\(/.test(source)).map(([path]) => ({ path })) });
		const text = tree.get(".fossantir-resources.json");
		const manifest: unknown = text ? await new Response(text).json().catch(() => null) : {};
		if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) return conjureErrorResponse("INVALID_ARGUMENT");
		const raw = (manifest as Record<string, unknown>)[field];
		if (raw != null && (!Array.isArray(raw) || raw.some((rid) => typeof rid !== "string"))) return conjureErrorResponse("INVALID_ARGUMENT");
		const visible = (await Promise.all([...new Set<string>(raw as string[] | undefined)].map(async (rid) => (await authorize(rid)).allowed ? rid : undefined))).filter((rid): rid is string => !!rid);
		if (kind !== "aliases") return json({ [field]: visible });
		return json({ aliases: visible.flatMap<Alias>((rid) => {
			const type = byRid(rid)?.type;
			if (type === "dataset") return [{ type: "dataset", dataset: { datasetRid: rid } }];
			if (type === "restricted-view") return [{ type: "restrictedView", restrictedView: { restrictedViewRid: rid } }];
			return [];
		}) });
	},
} satisfies Service;
export default service;
