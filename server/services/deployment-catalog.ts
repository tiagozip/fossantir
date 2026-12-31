import { assertAccess } from "../lib/access";
import { resourceNotFound } from "../lib/conjure";
import { persistentMap } from "../lib/persistent-state";
import { submissions } from "../lib/objectives";
import { me } from "../lib/store";
import { trainedVersionOf } from "./models";
import { json, type Service } from "../router";

const prefix = "/foundry-ml/api/deployment/catalog/v1";
type Release = {
	releaseRid: string;
	objectiveRid: string;
	submissionRid: string;
	releaseName: unknown;
	releaseDescription: string;
	createdAt: string;
	createdBy: string;
	tags: string[];
	configuration: Record<string, unknown>;
	[key: string]: unknown;
};
const { map: releases, save } = await persistentMap<string, Release>("deployment-catalog", "releases");
const missing = (rid: string) => resourceNotFound("DeploymentCatalog:ReleaseNotFound", { releaseRid: rid });
const nameOf = (value: unknown) => {
	const name = value && typeof value === "object" ? (value as { unrestrictedName?: unknown }).unrestrictedName : value;
	return typeof name === "string" ? name : JSON.stringify(value);
};
const view = (release: Release) => ({
	...release,
	name: { type: "unrestrictedName", unrestrictedName: nameOf(release.releaseName) },
	creationDate: release.createdAt,
	creationUserId: release.createdBy,
});
const binary = (value: unknown) => new Response(JSON.stringify(value), { headers: { "content-type": "application/octet-stream", "content-disposition": "attachment" } });

const service: Service = {
	name: "deployment-catalog",
	prefix,
	handle: async ({ method, path, url, body }) => {
		const parts = path.slice(prefix.length).split("/").filter(Boolean).map(decodeURIComponent);
		if (method === "POST" && parts.join("/") === "download/model") {
			const input = await body();
			const versionRid = input?.modelVersionRid ?? input?.model?.modelVersionRid;
			const found = [...releases.values()].find((item) => item.modelVersionRid === versionRid);
			if (found) await assertAccess(found.objectiveRid);
			const artifact = (found?.model as { artifact?: unknown } | undefined)?.artifact;
			return artifact ? binary(artifact) : missing(String(versionRid ?? ""));
		}
		if (parts[0] !== "objective" || !parts[1] || parts[2] !== "releases") return undefined;
		const objectiveRid = parts[1];
		const all = () => [...releases.values()].filter((item) => item.objectiveRid === objectiveRid).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
		if (parts[3] === "v2" && method === "POST") {
			const input = await body();
			const submission = submissions.find((item) => item.rid === input?.submissionRid && item.objectiveRid === objectiveRid);
			if (!submission) return resourceNotFound("DeploymentCatalog:SubmissionNotFound", { submissionRid: input?.submissionRid });
			const model = trainedVersionOf(submission.modelVersionRid);
			if (!model) return resourceNotFound("Default:NotFound", { modelVersionRid: submission.modelVersionRid });
			const releaseName = input.releaseName ?? submission.name;
			if (all().some((item) => nameOf(item.releaseName) === nameOf(releaseName))) return json({ errorCode: "CONFLICT", errorName: "FoundryMl:DuplicateObjectiveVersionName" }, { status: 409 });
			const release: Release = {
				...input,
				releaseRid: `ri.foundry-ml.main.release.${crypto.randomUUID()}`,
				objectiveRid,
				submissionRid: submission.rid,
				modelVersionRid: submission.modelVersionRid,
				model: structuredClone(model),
				releaseName,
				releaseDescription: input.releaseDescription ?? "",
				createdAt: new Date().toISOString(),
				createdBy: me.id,
				tags: [],
				configuration: input.configuration ?? {},
			};
			releases.set(release.releaseRid, release);
			await save();
			return json(view(release));
		}
		if (parts[3] === "v2" && method === "GET") {
			const start = Math.max(0, Number(url.searchParams.get("pageStartToken") ?? 0) || 0);
			const size = Math.max(1, Math.min(1000, Number(url.searchParams.get("pageSize") ?? 100) || 100));
			return json({ values: all().slice(start, start + size).map(view), nextPageStartToken: start + size < all().length ? String(start + size) : null });
		}
		if (parts[3] === "tag" && parts[5] === "latest" && parts[6] === "v2" && method === "GET") {
			const found = all().find((item) => item.tags.includes(parts[4]));
			return found ? json(view(found)) : missing(parts[4]);
		}
		if (parts[3] === "tag" && parts[4] && method === "POST") {
			const found = releases.get(parts[4]);
			if (!found || found.objectiveRid !== objectiveRid) return missing(parts[4]);
			const tag = (await body())?.tagId;
			if (typeof tag !== "string" || !tag) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, { status: 400 });
			found.tags = [...new Set([...found.tags, tag])];
			await save();
			return json(view(found));
		}
		const found = releases.get(parts[3]);
		if (!found || found.objectiveRid !== objectiveRid) return parts[3] ? missing(parts[3]) : undefined;
		if (method !== "GET") return undefined;
		if (parts[4] === "v2") return json(view(found));
		if (parts[4] === "download") return binary({ release: found, artifact: (found.model as { artifact?: unknown }).artifact });
		if (parts[4] === "execution-plan") return json({ objectiveRid, submissionRid: found.submissionRid, modelVersionRid: found.modelVersionRid, configuration: found.configuration });
		if (parts[4] === "environmentConfigurations") return json(found.configuration);
		return undefined;
	},
};
export default service;
