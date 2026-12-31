import { authorize, READ, WRITE } from "../lib/access";
import { documentIds, latest, readDocuments } from "../lib/app-config-store";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { markingsHeldBy, markingsOf } from "../lib/markings-enforce";
import { byRid, resources } from "../lib/store";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { type Ctx, json, type Service } from "../router";
import { accessFor, artifacts, securityRid } from "./artifact-service";

const prefix = "/ai-fde/api/artifact-auth-chooser";
const presetConfig = "appconfig-enterprise-auth-presets-config";
const object = (value: unknown) => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string");

const evaluate = async (dataSetRids: string[], markingIds: string[]) => {
	const held = new Set((await markingsHeldBy(currentUser().id)).map(({ id }) => id));
	const deniedDataSetRids = [];
	const requiredMarkingIds = new Set(markingIds);
	for (const rid of new Set(dataSetRids)) {
		if (byRid(rid)?.type !== "dataset" || !(await authorize(rid, READ)).allowed) {
			deniedDataSetRids.push(rid);
			continue;
		}
		for (const id of markingsOf(rid)) requiredMarkingIds.add(id);
	}
	const missingMarkingIds = [...requiredMarkingIds].filter((id) => !held.has(id));
	return { allowed: !deniedDataSetRids.length && !missingMarkingIds.length, deniedDataSetRids, requiredMarkingIds: [...requiredMarkingIds], missingMarkingIds };
};

export default {
	name: "dispatchless-auth-chooser",
	prefix,
	async handle(ctx: Ctx) {
		const path = ctx.path.slice(prefix.length);
		if (ctx.method === "GET" && path === "/available-data-sets-and-markings") {
			const dataSets = [];
			for (const { rid, name, type } of resources) {
				if (type === "dataset" && (await authorize(rid, READ)).allowed) dataSets.push({ rid, name, markingIds: markingsOf(rid) });
			}
			return json({ dataSets, markings: await markingsHeldBy(currentUser().id) });
		}
		if (ctx.method === "GET" && path === "/load-presets") {
			const docs = await readDocuments();
			const presets = [`enrollment:${enrollmentRid}`, "enrollment:default"].flatMap((scope) => documentIds(docs, presetConfig, scope).flatMap((id) => {
				const content = object(latest(docs, presetConfig, scope, id)?.content);
				return Array.isArray(content.presets) ? content.presets : [];
			}));
			return json({ presets });
		}
		if (ctx.method !== "PUT" || !["/evaluate-authorization", "/evaluate-artifact-authorization", "/is-artifact-security-change-allowed", "/load-authorization-selection"].includes(path)) return undefined;
		const input = object(await ctx.body());
		const artifactId = input.artifactId ?? input.artifactGid ?? input.artifactRid;
		const artifact = typeof artifactId === "string" ? artifacts.get(artifactId) : undefined;
		if (path !== "/evaluate-authorization" && !artifact) return resourceNotFound("Artifact:ArtifactNotFound");
		if (artifact) {
			const access = await accessFor(artifact);
			if (access.mandatory !== "HAS_ACCESS" || access.discretionary !== "HAS_ACCESS") return resourceNotFound("Artifact:ArtifactNotFound");
		}
		const stored = object(artifact?.data.authorizationSelection);
		const current = { dataSetRids: stored.dataSetRids ?? artifact?.data.dataSetRids ?? [], markingIds: stored.markingIds ?? artifact?.data.markings ?? [] };
		if (path === "/load-authorization-selection") return json({ authorizationSelection: current });
		const selection = object(input.authorizationSelection ?? input);
		const dataSetRids = selection.dataSetRids ?? selection.datasetRids ?? current.dataSetRids;
		const markingIds = selection.markingIds ?? current.markingIds;
		if (!strings(dataSetRids) || !strings(markingIds)) return invalidArgument("DispatchlessAuthChooser:InvalidSelection");
		const result = await evaluate(dataSetRids, markingIds);
		if (path !== "/is-artifact-security-change-allowed" || !artifact) return json(result);
		const writeAllowed = byRid(securityRid(artifact))
			? (await authorize(securityRid(artifact), WRITE)).allowed
			: (await accessFor(artifact, currentUser().id, ["compass:edit"])).discretionary === "HAS_ACCESS";
		const retainedMarkings = strings(current.markingIds) && current.markingIds.every((id) => result.requiredMarkingIds.includes(id));
		return json({ ...result, allowed: result.allowed && writeAllowed && retainedMarkings });
	},
} satisfies Service;
