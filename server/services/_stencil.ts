import { createHash } from "node:crypto";
import { kvGet, migrate, pg, transaction } from "../db";
import { getUser } from "../lib/accounts";
import type { Revision } from "../lib/app-config-store";
import { conjureErrorResponse, type ConjureErrorCode } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { type Ctx, json } from "../router";

type Json = Record<string, any>;
type Reviewer = { userId: string; role: string; status: string };
type Stencil = {
	id: string;
	title: string;
	definitionId: string;
	deployNumber: number;
	version: number;
	readonly: boolean;
	state: string;
	slides: unknown[];
	reviewRequested: boolean;
	reviewers: Reviewer[];
	reviews: Json[];
	history: Json[];
	createdBy: string;
	createdAt: string;
	updatedAt: string;
};

const failure = (status: number, errorCode: ConjureErrorCode, message: string) =>
	conjureErrorResponse(errorCode, undefined, { message }, { status });
const invalid = (message: string) => failure(400, "INVALID_ARGUMENT", message);
const missing = (message: string) => failure(404, "NOT_FOUND", message);
const denied = () => failure(403, "PERMISSION_DENIED", "stencil is not accessible");
const record = (value: unknown): Json => value && typeof value === "object" && !Array.isArray(value) ? value as Json : {};
const snapshot = (stencil: Stencil) => ({ version: stencil.version, title: stencil.title, slides: structuredClone(stencil.slides), state: stencil.state });
const insert = (stencil: Stencil) => pg`insert into stencils (rid, owner_id, document) values (${stencil.id}, ${stencil.createdBy}, ${stencil})`;
const update = (stencil: Stencil) => pg`update stencils set document = ${stencil}, updated_at = now() where rid = ${stencil.id}`;
const accessible = (stencil: Stencil) => currentUser().isAdmin || stencil.createdBy === currentUser().id || stencil.reviewers.some((reviewer) => reviewer.userId === currentUser().id);
const owner = (stencil: Stencil) => currentUser().isAdmin || stencil.createdBy === currentUser().id;
const touch = (stencil: Stencil) => { stencil.updatedAt = new Date().toISOString(); };

const create = async (input: Json, readonly: boolean) => {
	if (typeof input.title !== "string" || !input.title.trim()) return invalid("title is required");
	if (typeof input.definitionId !== "string" || !input.definitionId) return invalid("definitionId is required");
	const deployNumber = Number(input.deployNumber ?? 1);
	if (!Number.isSafeInteger(deployNumber) || deployNumber < 1) return invalid("deployNumber must be a positive integer");
	const date = new Date().toISOString();
	const stencil: Stencil = {
		id: `ri.stencil.main.stencil.${crypto.randomUUID()}`,
		title: input.title.trim(), definitionId: input.definitionId,
		deployNumber, version: 1, readonly,
		state: "DRAFT", slides: Array.isArray(input.slides) ? input.slides : [],
		reviewRequested: false, reviewers: [], reviews: [], history: [],
		createdBy: currentUser().id, createdAt: date, updatedAt: date,
	};
	await insert(stencil);
	return json(stencil);
};

const binary = async (ctx: Ctx, parts: string[]) => {
	if (ctx.method === "POST" && parts.length === 1) {
		const input = record(await ctx.body());
		if (typeof input.data !== "string") return invalid("data must contain base64 bytes");
		if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(input.data)) return invalid("invalid base64 data");
		const bytes = Buffer.from(input.data, "base64");
		if (bytes.length > 1024 * 1024) return invalid("binary exceeds one MiB");
		const hash = createHash("sha256").update(bytes).digest("hex");
		const artifactGid = String(input.artifactGid ?? "default");
		const metadata = { hash, artifactGid, size: bytes.length, contentType: String(input.contentType ?? "application/octet-stream"), name: String(input.name ?? ""), createdBy: currentUser().id };
		const [stored] = await pg`insert into stencil_binaries (artifact_gid, hash, content, metadata) values (${artifactGid}, ${hash}, ${bytes}, ${metadata}) on conflict (artifact_gid, hash) do update set artifact_gid = excluded.artifact_gid returning metadata`;
		return json(stored.metadata);
	}
	if (ctx.method !== "GET") return undefined;
	const metadataOnly = parts[1] === "metadata";
	const keys = parts.slice(metadataOnly ? 2 : 1);
	if (keys.length < 1 || keys.length > 2) return undefined;
	const hash = keys.at(-1) ?? "";
	const artifact = keys.length === 2 ? keys[0] : undefined;
	const rows = artifact === undefined
		? await pg`select content, metadata from stencil_binaries where hash = ${hash} order by artifact_gid limit 1`
		: await pg`select content, metadata from stencil_binaries where hash = ${hash} and artifact_gid = ${artifact}`;
	if (!rows[0]) return missing("binary does not exist");
	if (metadataOnly) return json(rows[0].metadata);
	return new Response(rows[0].content, { headers: { "content-type": "application/octet-stream", "content-length": String(rows[0].content.length) } });
};

const readActions = new Map([
	["loadDecoratedStencil", "POST"], ["loadDecoratedStencilV2", "PUT"],
	["checkVersionsForRevertibility", "PUT"], ["verifyStencilState", "PUT"], ["retrieveReviews", "PUT"],
]);
const writeActions = new Map([
	["copyStencil", "POST"], ["deleteStencil", "DELETE"], ["promoteStencil", "PUT"],
	["unbreakStencil", "PUT"], ["revertStencil", "POST"], ["publishStencil", "POST"],
	["addReviewer", "POST"], ["removeReviewer", "POST"], ["bulkAssignReviewers", "POST"],
	["requestReview", "POST"], ["recallReviewRequest", "POST"], ["submitReview", "POST"],
]);

const operate = async (action: string, input: Json, stencil: Stencil) => {
	if (!accessible(stencil)) return denied();
	if (action === "loadDecoratedStencil" || action === "loadDecoratedStencilV2") return json({ stencil, id: stencil.id, version: stencil.version, reviewerStatuses: stencil.reviewers });
	if (action === "retrieveReviews") return json({ reviews: stencil.reviews.filter((review) => input.version == null || review.version === Number(input.version)) });
	if (action === "checkVersionsForRevertibility") {
		const versions = Array.isArray(input.versions) ? input.versions.map(Number) : [Number(input.version)];
		return json({ versions: Object.fromEntries(versions.map((version: number) => [String(version), stencil.history.some((entry) => entry.version === version)])) });
	}
	if (action === "verifyStencilState") return json({ valid: input.expectedState == null || input.expectedState === stencil.state, state: stencil.state, version: stencil.version });
	if (action !== "submitReview" && !owner(stencil)) return denied();
	if (action === "copyStencil") {
		const copy = structuredClone(stencil);
		copy.id = `ri.stencil.main.stencil.${crypto.randomUUID()}`;
		copy.title = String(input.title ?? `${stencil.title} (copy)`);
		copy.version = 1; copy.state = "DRAFT"; copy.createdBy = currentUser().id;
		copy.createdAt = new Date().toISOString(); touch(copy);
		copy.history = []; copy.reviews = []; copy.reviewers = []; copy.reviewRequested = false;
		await insert(copy); return json(copy);
	}
	if (action === "deleteStencil") { await pg`delete from stencils where rid = ${stencil.id}`; return new Response(null, { status: 204 }); }
	if (stencil.readonly) return failure(409, "CONFLICT", "readonly stencil cannot be changed");
	if (input.currentVersion != null && Number(input.currentVersion) !== stencil.version) return failure(409, "CONFLICT", "stencil version mismatch");
	if (action === "promoteStencil" || action === "revertStencil" || action === "unbreakStencil" || action === "publishStencil") {
		const previous = snapshot(stencil);
		if (action === "revertStencil") {
			const target = stencil.history.find((entry) => entry.version === Number(input.version));
			if (!target) return missing("version does not exist");
			stencil.title = target.title; stencil.slides = structuredClone(target.slides); stencil.state = target.state;
		} else if (action === "promoteStencil") {
			if (Array.isArray(input.slides)) stencil.slides = input.slides;
			if (typeof input.title === "string") stencil.title = input.title;
			stencil.state = "PROMOTED";
		} else if (action === "publishStencil") {
			if (stencil.reviewRequested && stencil.reviewers.some((reviewer) => reviewer.status !== "APPROVED")) return failure(409, "CONFLICT", "reviewers have not approved");
			stencil.state = "PUBLISHED";
		} else stencil.state = "DRAFT";
		stencil.history.push(previous); stencil.version += 1;
		if (action !== "publishStencil") for (const reviewer of stencil.reviewers) reviewer.status = stencil.reviewRequested ? "PENDING" : "ASSIGNED";
	} else if (action === "addReviewer" || action === "bulkAssignReviewers") {
		const values = action === "addReviewer" ? [input] : input.reviewers;
		if (!Array.isArray(values)) return invalid("reviewers must be an array");
		const reviewers = values.map((value) => record(value));
		if (reviewers.some((reviewer) => typeof reviewer.userId !== "string" || !reviewer.userId)) return invalid("reviewer userId is required");
		for (const reviewer of reviewers) {
			const existing = stencil.reviewers.find((entry) => entry.userId === reviewer.userId);
			if (existing) existing.role = String(reviewer.role ?? "REVIEWER");
			else stencil.reviewers.push({ userId: reviewer.userId, role: String(reviewer.role ?? "REVIEWER"), status: stencil.reviewRequested ? "PENDING" : "ASSIGNED" });
		}
	} else if (action === "removeReviewer") stencil.reviewers = stencil.reviewers.filter((reviewer) => reviewer.userId !== input.userId);
	else if (action === "requestReview" || action === "recallReviewRequest") {
		stencil.reviewRequested = action === "requestReview";
		for (const reviewer of stencil.reviewers) reviewer.status = stencil.reviewRequested ? "PENDING" : "ASSIGNED";
	} else if (action === "submitReview") {
		const reviewer = stencil.reviewers.find((entry) => entry.userId === currentUser().id);
		if (!reviewer) return denied();
		if (!stencil.reviewRequested) return failure(409, "CONFLICT", "review has not been requested");
		if (!["APPROVED", "REJECTED"].includes(input.status)) return invalid("status must be APPROVED or REJECTED");
		reviewer.status = input.status;
		stencil.reviews.push({ id: crypto.randomUUID(), userId: reviewer.userId, version: stencil.version, status: input.status, comment: String(input.comment ?? ""), submittedAt: new Date().toISOString() });
	}
	touch(stencil); await update(stencil); return json(stencil);
};

const configuration = async (namespace = "default") => {
	const documents = await kvGet<Record<string, Revision[]>>("app-config", "documents") ?? {};
	const prefix = `stencil|namespace:${namespace}|`;
	return Object.entries(documents).filter(([key]) => key.startsWith(prefix)).map(([key, revisions]) => ({ id: key.slice(prefix.length), ...record(revisions[0]?.content) }));
};

const configActions = new Map([
	["stencilPacks", "GET"], ["stencilPack", "GET"],
	["deployedDeckTemplates", "GET"], ["deployedDeckTemplatesV2", "PUT"],
	["deployedDeckTemplatesMetadata", "GET"], ["deployedDeckTemplatesMetadataV2", "PUT"],
	["deployedDeckTemplate", "PUT"],
]);

const configRoute = async (ctx: Ctx, action: string, parts: string[]) => {
	const input = ctx.method === "GET" ? Object.fromEntries(ctx.url.searchParams) : record(await ctx.body());
	const packs = await configuration(String(input.namespace ?? "default"));
	if (action === "stencilPacks") return json({ stencilPacks: packs });
	if (action === "stencilPack") {
		const pack = packs.find((entry) => entry.id === parts[1]);
		return pack ? json(pack) : missing("stencil pack does not exist");
	}
	const all: Json[] = packs.flatMap((pack) => Array.isArray(pack.deckTemplates) ? pack.deckTemplates : []);
	const filtered = input.deckTemplateIds ? all.filter((entry) => Array.isArray(input.deckTemplateIds) && input.deckTemplateIds.includes(entry.deckTemplateId)) : all;
	const templates = input.loadAllVersions ? filtered : filtered.filter((entry) => !filtered.some((other) => other.deckTemplateId === entry.deckTemplateId && Number(other.deployNumber) > Number(entry.deployNumber)));
	if (action === "deployedDeckTemplate") {
		const candidates = all.filter((entry) => entry.deckTemplateId === input.deckTemplateId && (input.deployNumber == null || Number(entry.deployNumber) === Number(input.deployNumber)));
		const template = candidates.sort((a, b) => Number(b.deployNumber) - Number(a.deployNumber))[0];
		return template ? json({ deckTemplate: template }) : missing("deck template does not exist");
	}
	if (action.includes("Metadata")) return json({ deployedDeckTemplateMetadata: templates.map(({ slideTemplates: _slides, ...metadata }) => metadata) });
	return json({ deployedDeckTemplates: templates });
};

const validatePack = (pack: Json) => {
	const errors: string[] = [];
	if (typeof pack.id !== "string" || !pack.id) errors.push("id is required");
	if (!Array.isArray(pack.deckTemplates)) errors.push("deckTemplates must be an array");
	const identities = new Set<string>();
	for (const raw of Array.isArray(pack.deckTemplates) ? pack.deckTemplates : []) {
		const template = record(raw);
		const identity = `${template.deckTemplateId}:${template.deployNumber}`;
		if (identities.has(identity)) errors.push(`duplicate template ${identity}`);
		identities.add(identity);
		if (typeof template.deckTemplateId !== "string") errors.push("deckTemplateId is required");
		if (!Number.isInteger(template.deployNumber) || template.deployNumber < 1) errors.push("deployNumber must be a positive integer");
		if (!Array.isArray(template.slideTemplates)) errors.push("slideTemplates must be an array");
	}
	return { valid: errors.length === 0, errors };
};

const aggregate = (input: Json) => {
	if (!Array.isArray(input.fields)) return invalid("fields must be an array");
	const results: Json = {};
	for (const raw of input.fields) {
		const field = record(raw);
		if (typeof field.id !== "string" || !Array.isArray(field.values)) return invalid("each field needs id and values");
		const values = field.values.filter((value: unknown) => typeof value === "number" && Number.isFinite(value));
		const sum = values.reduce((total: number, value: number) => total + value, 0);
		if (field.operation === "count") results[field.id] = field.values.length;
		else if (field.operation === "sum") results[field.id] = sum;
		else if (field.operation === "average") results[field.id] = values.length ? sum / values.length : null;
		else if (field.operation === "min") results[field.id] = values.length ? Math.min(...values) : null;
		else if (field.operation === "max") results[field.id] = values.length ? Math.max(...values) : null;
		else return invalid("unsupported aggregation operation");
	}
	return json({ fieldValues: results });
};

export const stencilRoute = async (ctx: Ctx, base = "/ai-fde/api") => {
	let parts: string[];
	try {
		parts = ctx.path.slice(base.length).split("/").filter(Boolean).map(decodeURIComponent);
	} catch {
		return invalid("invalid path encoding");
	}
	const action = parts[0];
	if (configActions.get(action) === ctx.method) return configRoute(ctx, action, parts);
	if (action === "product" && ((parts[1] === "loadSlideConfiguration" && ctx.method === "GET") || (parts[1] === "loadSlideConfigurationV2" && ctx.method === "PUT"))) {
		const input = ctx.method === "GET" ? Object.fromEntries(ctx.url.searchParams) : record(await ctx.body());
		return json({ config: Object.assign({}, ...(await configuration(String(input.namespace ?? "default"))).map((pack) => record(pack.slideConfiguration))) });
	}
	if (action === "validateStencilPack" && ctx.method === "PUT") {
		const input = record(await ctx.body());
		return json(validatePack(record(input.stencilPack ?? input)));
	}
	if (action === "aggregationFieldValues" && ctx.method === "PUT") return aggregate(record(await ctx.body()));
	if (action === "reviewRoles" && ctx.method === "GET") {
		await migrate();
		const rows = await pg`select distinct reviewer->>'role' as role from stencils, jsonb_array_elements(document->'reviewers') reviewer where owner_id = ${currentUser().id} order by role`;
		return json({ reviewRoles: rows.map((row) => row.role) });
	}
	if (action === "definitions" && ctx.method === "GET" && parts.length === 1) {
		await migrate();
		const rows = await pg`select distinct document->>'definitionId' as id from stencils where owner_id = ${currentUser().id} order by id`;
		return json({ definitions: rows.map((row) => ({ id: row.id })) });
	}
	if (action === "binary") { await migrate(); return binary(ctx, parts); }
	if (((action === "me" && parts.length === 1) || (action === "user" && parts.length === 2)) && ctx.method === "GET") {
		await migrate();
		const user = await getUser(action === "me" ? currentUser().id : parts[1]);
		return user ? json({ userId: user.id, username: user.username, displayName: user.displayName, email: user.email }) : missing("user does not exist");
	}
	if (["createStencil", "createStencilV2", "createReadonlyStencil"].includes(action) && ctx.method === "POST") {
		await migrate();
		const input = record(await ctx.body());
		const creation = action === "createStencilV2" ? record(input.createStencilRequest) : input;
		const prepopulate = record(input.prepopulateValue);
		return create({ ...creation, slides: prepopulate.prepopulateSlides ?? creation.slides }, action === "createReadonlyStencil");
	}
	const statuses = action === "getReviewerStatuses" && ctx.method === "GET" && parts.length === 2;
	if (!statuses && readActions.get(action) !== ctx.method && writeActions.get(action) !== ctx.method) return undefined;
	await migrate();
	const input = statuses ? { stencilRid: parts[1] } : record(await ctx.body());
	const id = input.stencilRid ?? input.id;
	if (typeof id !== "string" || !id) return invalid("stencilRid is required");
	return transaction(async () => {
		const rows = await pg`select document from stencils where rid = ${id} for update`;
		if (!rows[0]) return missing("stencil does not exist");
		const stencil = rows[0].document as Stencil;
		if (statuses) return accessible(stencil) ? json({ reviewerStatuses: stencil.reviewers }) : denied();
		return operate(action, input, stencil);
	});
};
