import { json, type Service } from "../router";
import { conjureErrorResponse, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { magritteSourceOf, saveSources, sources, type SourceRecord } from "./magritte-coordinator";

const prefix = "/ai-fde/api/code-resource-source-import";
const stringList = (value: unknown): string[] | undefined => Array.isArray(value) && value.every((id) => typeof id === "string") ? [...new Set(value)] : undefined;
const idsOf = (input: unknown, key: string) => stringList(Array.isArray(input) ? input : input && typeof input === "object" ? (input as Record<string, unknown>)[key] : undefined);
const imports = (source: SourceRecord): string[] => stringList(source.config.codeResourceImports) ?? [];
const restrictions = (source: SourceRecord) => source.config.codeResourceImportUsageRestrictionsV2 ?? {};
const needsNetworking = (source: SourceRecord) => (source.runtimePlatform as { type?: string } | undefined)?.type === "cloud";
const owns = (source: SourceRecord) => currentUser().isAdmin || source.createdBy === currentUser().id;
const invalid = () => conjureErrorResponse("INVALID_ARGUMENT");

export default {
	name: "code-resource-source-import",
	prefix,
	async handle({ method, path, body }) {
		const rest = path.slice(prefix.length);
		const code = /^\/code-resources\/([^/]+)\/(sources|require-source-based-networking)$/.exec(rest);
		if (code) {
			const rid = decodeURIComponent(code[1]);
			const imported = sources.filter((source) => imports(source).includes(rid));
			if (method === "GET") return json({ sourceRids: imported.filter((source) => code[2] === "sources" || needsNetworking(source)).map((source) => source.rid) });
			if (method !== "PUT" || code[2] !== "sources") return undefined;
			const input = await body();
			const replace = idsOf(input, "sourceRids");
			const add = replace ?? idsOf(input, "sourcesToImport");
			const remove = replace ? imported.map((source) => source.rid).filter((id) => !replace.includes(id)) : idsOf(input, "sourcesToRemove") ?? [];
			if (!add || [...add, ...remove].some((id) => !magritteSourceOf(id))) return invalid();
			if ([...add, ...remove].some((id) => !owns(magritteSourceOf(id) as SourceRecord))) return permissionDenied();
			for (const source of sources) {
				if (add.includes(source.rid)) source.config.codeResourceImports = [...new Set([...imports(source), rid])];
				if (remove.includes(source.rid)) source.config.codeResourceImports = imports(source).filter((id) => id !== rid);
			}
			await saveSources();
			return new Response(null, { status: 204 });
		}
		if (rest === "/sources/require-source-based-networking" && method === "POST") {
			const ids = idsOf(await body(), "sourceRids");
			if (!ids) return invalid();
			return json({ sourceRids: ids.filter((id) => { const source = magritteSourceOf(id); return source && owns(source) && needsNetworking(source); }) });
		}
		if (rest === "/sources/usage-restrictions/bulk" && method === "PUT") {
			const ids = idsOf(await body(), "sourceRids");
			if (!ids) return invalid();
			return json({ usageRestrictions: Object.fromEntries(ids.flatMap((id) => { const source = magritteSourceOf(id); return source && owns(source) ? [[id, restrictions(source)]] : []; })) });
		}
		const match = /^\/sources\/([^/]+)\/(code-resources|usage-restrictions)$/.exec(rest);
		if (!match) return undefined;
		const source = magritteSourceOf(decodeURIComponent(match[1]));
		if (!source) return resourceNotFound("Magritte:SourceNotFound", { sourceRid: decodeURIComponent(match[1]) });
		if (!owns(source)) return permissionDenied();
		if (match[2] === "code-resources" && method === "GET") return json({ codeResourceRids: imports(source) });
		if (match[2] === "code-resources" && method === "DELETE") {
			const ids = idsOf(await body(), "codeResourceRids");
			if (!ids) return invalid();
			source.config.codeResourceImports = imports(source).filter((id) => !ids.includes(id));
			await saveSources();
			return new Response(null, { status: 204 });
		}
		if (match[2] !== "usage-restrictions" || method !== "PUT") return undefined;
		const input = await body();
		const keys = ["allowStemmaRepositoriesUsage", "allowDeployedApplicationsUsage", "allowEddiePipelinesUsage"];
		if (!input || typeof input !== "object" || Array.isArray(input) || Object.entries(input).some(([key, value]) => !keys.includes(key) || typeof value !== "boolean")) return invalid();
		source.config.codeResourceImportUsageRestrictionsV2 = { ...(restrictions(source) as object), ...input };
		await saveSources();
		return new Response(null, { status: 204 });
	},
} satisfies Service;
