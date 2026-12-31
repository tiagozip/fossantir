import { demoData, onDemoPurge } from "../lib/demo-data";
import { AccessDeniedError, assertAccess, authorize, governedRid, READ, WRITE } from "../lib/access";
import { resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { persistentMap } from "../lib/persistent-state";
import { me, resources, scheduleFlush } from "../lib/store";
import { type Ctx, json, type Service } from "../router";

type Json = Record<string, unknown>;
type RegistryModel = {
	rid: string;
	name: string;
	description: string;
	createdAt: string;
	createdBy: string;
	source: unknown;
	branches: string[];
};
type RegistryVersion = {
	rid: string;
	modelRid: string;
	branch: string;
	semver: string;
	stage: unknown;
	createdAt: string;
	createdBy: string;
	[key: string]: unknown;
};

const prefix = "/models/api/model";
const modelPrefix = "ri.models.main.model.";
const reserved = new Set(["v2", "v3", "variant", "variants", "config", "version", "bulk", "codegen"]);

const { map: models, save: saveModels } = await persistentMap<string, RegistryModel>(
	"models-registry",
	"models",
);
const { map: versions, save: saveVersions } = await persistentMap<string, RegistryVersion>(
	"models-registry",
	"versions",
);

const demoModel = "ri.models.main.model.demo";
if (demoData() && !models.has(demoModel)) {
	models.set(demoModel, {
		rid: demoModel,
		name: "Demo model",
		description: "",
		createdAt: "2026-11-01T09:00:00.000Z",
		createdBy: me.id,
		source: null,
		branches: ["master"],
	});
}
if (demoData() && !versions.has("1")) {
	versions.set("1", {
		rid: "1",
		modelRid: demoModel,
		branch: "master",
		semver: "0.0.1",
		stage: { type: "staged" },
		createdAt: "2026-11-01T09:00:00.000Z",
		createdBy: me.id,
	});
}

await saveModels();
await saveVersions();

const emptyZip = Uint8Array.from(atob("UEsFBgAAAAAAAAAAAAAAAAAAAAAAAA=="), (c) => c.charCodeAt(0));

const missing = (rid: string) => resourceNotFound("Default:NotFound", { modelRid: rid });
const missingVersion = (rid: string) =>
	resourceNotFound("Default:NotFound", { modelVersionRid: rid });
const noContent = () => new Response(null, { status: 204 });

export const registryModel = (rid: string) => models.get(rid);
export const registryVersion = (rid: string) => versions.get(rid);

export const externalSource = (value: unknown) => {
	if (!value || typeof value !== "object" || !("type" in value) || value.type !== "external" || !("external" in value)) return undefined;
	const source = value.external;
	if (!source || typeof source !== "object") return undefined;
	return source as { modelType?: string; externalModelId?: string; baseUrl?: string; credentialEgressConfig?: { egressPolicy?: string } };
};

export const externalRegistryVersions = () => [...versions.values()].flatMap((version) => {
	const model = models.get(version.modelRid);
	const source = externalSource(version.source ?? model?.source);
	return model && source ? [{ version, model, source }] : [];
});

export const versionsOf = (modelRid: string, branch?: string) =>
	[...versions.values()]
		.reverse()
		.filter((item) => item.modelRid === modelRid && (!branch || item.branch === branch))
		.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

const nextSemver = (modelRid: string, branch: string) => `0.0.${versionsOf(modelRid, branch).length + 1}`;

const addVersion = async (model: RegistryModel, input: Json, override: Json = {}) => {
	const branch = String(override.branch ?? input.branch ?? "master");
	const version: RegistryVersion = {
		...input,
		rid: `ri.models.main.model-version.${crypto.randomUUID()}`,
		modelRid: model.rid,
		branch,
		semver: String(override.semver ?? input.semver ?? nextSemver(model.rid, branch)),
		stage: input.stage ?? { type: "staged" },
		createdAt: new Date().toISOString(),
		createdBy: me.id,
	};
	versions.set(version.rid, version);
	if (!model.branches.includes(branch)) model.branches.push(branch);
	await saveVersions();
	await saveModels();
	return version;
};

const paged = <T>(items: T[], token: string | null, size: string | null) => {
	const start = Number(token) || 0;
	const count = Math.min(Math.max(Number(size) || 50, 1), 500);
	const end = start + count;
	return { values: items.slice(start, end), nextPageToken: end < items.length ? String(end) : null };
};

const compatibility = (version: RegistryVersion) => {
	const reasons = [
		...(version.containerConfig ? [] : ["No container configuration is stored"]),
		...(version.artifactFile ? [] : ["No model artifact is stored"]),
	];
	return { compatible: reasons.length === 0, reasons };
};

const fileResponse = (value: unknown, name: string) => {
	if (value === undefined || value === null) return resourceNotFound("Default:NotFound", { artifact: name });
	const data = typeof value === "object" && "base64" in value
		? Buffer.from(String((value as Json).base64), "base64")
		: typeof value === "string" ? value : JSON.stringify(value);
	return new Response(data, { headers: { "content-type": "application/octet-stream" } });
};

const byRid = async (rids: unknown) => {
	const found = await Promise.all((Array.isArray(rids) ? rids : []).map(async (rid) => {
		const version = versions.get(String(rid));
		return version && (await authorize(version.modelRid)).allowed ? [[version.rid, version]] : [];
	}));
	return Object.fromEntries(found.flat());
};

const requireModel = async (rid: string, operation = READ) => {
	if (governedRid(rid)) return assertAccess(rid, operation);
	if (operation === READ || currentUser().isAdmin || models.get(rid)?.createdBy === me.id) return;
	throw new AccessDeniedError({ allowed: false, resource: rid, operation, reason: "role" });
};

const handle = async ({ path, method, url, body }: Ctx) => {
	const rest = path.slice(prefix.length).replace(/\/+$/, "");
	const parts = rest.split("/").filter(Boolean).map(decodeURIComponent);
	if (method === "POST" && rest === "/v2") {
		const input = (await body()) ?? {};
		if (input.type !== "byParentRidName" && input.type !== "byPath") return undefined;
		const details = input.type === "byParentRidName" ? input.byParentRidName : input.byPath;
		if (input.type === "byPath")
			return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument", parameters: { message: "Use byParentRidName to select a local folder" } }, 400);
		if (!details || typeof details.name !== "string" || !details.name.trim())
			return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument", parameters: { name: details?.name } }, 400);
		const parentRid = String(details.parentRid ?? details.folderRid ?? "ri.compass.main.folder.root");
		if (resources.some((item) => item.parent === parentRid && item.name === details.name && item.type === "model"))
			return json({ errorCode: "CONFLICT", errorName: "Models:ResourceNameAlreadyExists", parameters: { name: details.name } }, 409);
		const rid = `${modelPrefix}${crypto.randomUUID()}`;
		const createdAt = new Date().toISOString();
		const model: RegistryModel = {
			rid,
			name: details.name,
			description: String(details.description ?? ""),
			createdAt,
			createdBy: me.id,
			source: details.modelCreationSource ?? null,
			branches: [],
		};
		models.set(rid, model);
		resources.push({ rid, name: model.name, type: "model", parent: parentRid, createdAt, updatedAt: createdAt, createdBy: me.id, markings: details.markings ?? [] });
		scheduleFlush();
		await saveModels();
		return json({ modelRid: rid });
	}
	if (reserved.has(parts[0] ?? "")) return undefined;

	if (parts.length === 0) {
		if (method !== "POST") return undefined;
		const input = (await body()) ?? {};
		const model: RegistryModel = {
			rid: `${modelPrefix}${crypto.randomUUID()}`,
			name: String(input.name ?? input.displayName ?? "Untitled model"),
			description: String(input.description ?? ""),
			createdAt: new Date().toISOString(),
			createdBy: me.id,
			source: null,
			branches: [],
		};
		models.set(model.rid, model);
		await saveModels();
		return json(model);
	}

	if (method === "POST" && parts[0] === "versions" && parts[1] === "batch") {
		const input = (await body()) ?? {};
		return json({ modelVersions: await byRid(input.modelVersionRids ?? input.versionRids) });
	}

	if (method === "GET" && parts[0] === "versions" && parts[2] === "environment") {
		const version = versions.get(parts[1]);
		if (!version) return missingVersion(parts[1]);
		await requireModel(version.modelRid);
		return json(version.environment ?? { packages: (version.condaSolve as Json | undefined)?.packages ?? [], pythonVersion: null });
	}

	if (method === "PUT" && parts[0] === "model-version-search") {
		const input = (await body()) ?? {};
		const found = versionsOf(String(input.modelRid), input.branch).find(
			(item) => !input.semver || item.semver === input.semver,
		);
		return json(found ?? null);
	}

	if (method === "POST" && parts[0] === "promote" && parts[2] === "model" && parts[4] === "branch") {
		const source = versions.get(parts[1]);
		if (!source) return missingVersion(parts[1]);
		const target = models.get(parts[3]);
		if (!target) return missing(parts[3]);
		await requireModel(source.modelRid);
		await requireModel(target.rid, WRITE);
		const { rid, createdAt, createdBy, ...carried } = source;
		return json(await addVersion(target, carried, { branch: parts[5], semver: nextSemver(target.rid, parts[5]) }));
	}

	const [head, tail, third, fourth] = parts;

	if (tail?.startsWith("mice-") || tail === "usage") {
		const version = versions.get(head);
		if (!version) return missingVersion(head);
		await requireModel(version.modelRid);
		const result = compatibility(version);
		if (method === "GET" && tail === "mice-compatible") return json(result.compatible);
		if (method === "GET" && tail === "mice-build-status") return json({ status: version.miceBuildStatus ?? "NOT_STARTED" });
		if (method === "GET" && tail === "mice-compatibility") return json(result);
		if (method === "PUT" && tail === "usage") {
			const input = (await body()) ?? {};
			const usages = [...versions.values()]
				.filter((item) => item.referenceVersionRid === head)
				.filter((item) => !input.modelRid || item.modelRid === input.modelRid)
				.map((item) => ({ modelRid: item.modelRid, modelVersionRid: item.rid, branch: item.branch }));
			return json({ usages });
		}
		return undefined;
	}

	const model = models.get(head);
	if (!model) return head.startsWith("ri.") ? missing(head) : undefined;
	await requireModel(head, method === "GET" || tail === "resolved-branch" ? READ : WRITE);

	if (parts.length === 1) {
		if (method === "GET") return json(model);
		if (method === "DELETE") {
			models.delete(head);
			const index = resources.findIndex((item) => item.rid === head);
			if (index >= 0) {
				resources.splice(index, 1);
				scheduleFlush();
			}
			for (const version of versionsOf(head)) versions.delete(version.rid);
			await saveModels();
			await saveVersions();
			return noContent();
		}
		return undefined;
	}

	if (method === "PUT" && tail === "resolved-branch") {
		const input = (await body()) ?? {};
		const candidates = Array.isArray(input.branches) ? input.branches.map(String) : [String(input.branch ?? "master")];
		const branch = candidates.find((candidate: string) => versionsOf(head, candidate).length > 0) ?? candidates[0] ?? "master";
		const versionRid = versionsOf(head, branch)[0]?.rid ?? null;
		return json({ branch, versionRid, modelVersionRidAndBranch: versionRid ? { modelVersionRid: versionRid, branch } : null });
	}
	if (method === "POST" && tail === "source") {
		const input = (await body()) ?? {};
		model.source = input.modelCreationSource ?? input;
		await saveModels();
		return noContent();
	}
	if (method === "POST" && (tail === "versions" || tail === "versionFromReference") && parts.length === 2) {
		const input = (await body()) ?? {};
		if (tail === "versionFromReference") {
			const ref = input.modelAdapterReference;
			const variant = ref && typeof ref.type === "string" ? (ref[ref.type] ?? ref) : ref;
			const referenceRid = input.referenceVersionRid ?? input.modelVersionRid ?? variant?.modelVersionRid;
			const source = referenceRid ? versions.get(String(referenceRid)) : undefined;
			if (referenceRid && !source) return missingVersion(String(referenceRid));
			if (source) {
				await requireModel(source.modelRid);
				const { rid, createdAt, createdBy, ...carried } = source;
				const branch = String(input.branch ?? variant?.branch ?? source.branch);
				const created = await addVersion(model, { ...carried, ...input, referenceVersionRid: source.rid }, {
					branch,
					semver: input.semver ?? nextSemver(model.rid, branch),
				});
				return json({ ...created, modelVersion: created });
			}
			const created = await addVersion(model, input, { branch: input.branch ?? variant?.branch });
			return json({ ...created, modelVersion: created });
		}
		const created = await addVersion(model, input);
		return json({ ...created, modelVersion: created });
	}
	if (method === "GET" && tail === "versions" && parts.length === 2)
		return json({ modelVersions: versionsOf(head), values: versionsOf(head) });
	if (method === "GET" && tail === "branch" && fourth === "versions") {
		const result = paged(versionsOf(head, third), url.searchParams.get("pageToken"), url.searchParams.get("pageSize"));
		return json({ modelVersions: result.values, values: result.values, nextPageToken: result.nextPageToken });
	}
	if (method === "GET" && tail === "branch" && fourth === "lms-registration-eligibility") {
		const selected = url.searchParams.get("modelVersionRid");
		const version = versionsOf(head, third).find((item) => !selected || item.rid === selected);
		const reasons = version ? compatibility(version).reasons : ["No matching model version on branch"];
		return json({ eligible: reasons.length === 0, reasons });
	}

	if (tail === "versions" && third) {
		const version = versions.get(third);
		if (!version || version.modelRid !== head) return missingVersion(third);
		if (method === "GET" && parts.length === 3) return json(version);
		if (method === "POST" && parts.length === 3) {
			version.stage = (await body()) ?? version.stage;
			await saveVersions();
			return json(version);
		}
		const isDemoVersion = head === demoModel && third === "1";
		if (method === "GET" && fourth === "condaSolve") {
			if (version.condaSolve) return json(version.condaSolve);
			if (isDemoVersion) return json({ status: "SUCCEEDED", packages: [] });
			return resourceNotFound("Default:NotFound", { artifact: "condaSolve" });
		}
		if (method === "GET" && fourth === "containerConfig" && version.containerConfig == null)
			return new Response(emptyZip, { headers: { "content-type": "application/octet-stream" } });
		if (method === "GET" && (fourth === "artifactFile" || fourth === "containerConfig"))
			return fileResponse(version[fourth], fourth);
		if (method === "GET" && fourth === "layerBlob") {
			const dockerName = url.searchParams.get("dockerName") ?? "";
			const digest = url.searchParams.get("digest") ?? "";
			const layers = version.layers as Record<string, Json> | undefined;
			return fileResponse(layers?.[dockerName]?.[digest], `${dockerName}@${digest}`);
		}
	}
	return undefined;
};

export default { name: "models-registry", prefix, handle } satisfies Service;

onDemoPurge(async () => {
	if (!models.delete(demoModel)) return;
	for (const [rid, version] of versions) if (version.modelRid === demoModel) versions.delete(rid);
	await saveModels();
	await saveVersions();
});
