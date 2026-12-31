import { configs, history, readDocuments, scopesForDocument, type Revision } from "../lib/app-config-store";
import { invalidArgument } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { json, type Ctx, type Service } from "../router";
import { list, load, page, write } from "./gfis";

type Body = Record<string, unknown>;
const object = (value: unknown): value is Body => value !== null && typeof value === "object" && !Array.isArray(value);
const invalid = (message: string) => invalidArgument(undefined, { message });
const missing = () => json({ errorCode: "NOT_FOUND", errorName: "ApplicationConfig:DocumentNotFound" }, 404);
const gaia = "appconfig-gaia-mt-config";
const enhancements = "appconfig-gaia-mt-enhancements-config";

const errorsOf = (content: unknown) => {
	const errors: { path: string; message: string }[] = [];
	if (!object(content)) return [{ path: "", message: "Content must be an object" }];
	const check = (path: string, value: unknown, min: number, max: number) => {
		if (value === undefined) return;
		if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max)
			errors.push({ path, message: `Expected a number between ${min} and ${max}` });
	};
	if (content.initialMapLocation !== undefined) {
		if (!object(content.initialMapLocation)) errors.push({ path: "initialMapLocation", message: "Expected an object" });
		else {
			check("initialMapLocation.lat", content.initialMapLocation.lat, -90, 90);
			check("initialMapLocation.lng", content.initialMapLocation.lng, -180, 180);
			check("initialMapLocation.zoom", content.initialMapLocation.zoom, 2, 20);
		}
	}
	if (content.mapControls !== undefined) {
		if (!object(content.mapControls)) errors.push({ path: "mapControls", message: "Expected an object" });
		else check("mapControls.mapPanningSpeed", content.mapControls.mapPanningSpeed, 1, 1000);
	}
	return errors;
};

const defaultScope = { type: "namespace", namespace: "default" };
const scopeOfKey = (key: string) => {
	const index = key.indexOf(":");
	const type = index < 0 ? key : key.slice(0, index);
	return { type, [type]: index < 0 ? "" : key.slice(index + 1) };
};
const revisionEntry = (revision: Revision) => ({ history: { version: revision.version, author: revision.author, timestamp: revision.timestamp, ...(revision.message ? { message: revision.message } : {}) } });
const schemaOf = (value: unknown): Body => {
	if (Array.isArray(value)) return { type: "array", ...(value.length ? { items: schemaOf(value[0]) } : {}) };
	if (object(value)) return { type: "object", properties: Object.fromEntries(Object.entries(value).map(([key, item]) => [key, schemaOf(item)])), additionalProperties: true };
	return { type: value === null ? "null" : typeof value };
};

const handleConfig = async (ctx: Ctx, config: string, action: string) => {
	const { method, url } = ctx;
	if (method === "GET" && action.startsWith("type/schema")) {
		const documents = await readDocuments();
		const entries = Object.entries(documents).filter(([key]) => key.startsWith(`${config}|`));
		if (action === "type/schema/scope") {
			const type = entries[0]?.[0].slice(config.length + 1).split(":")[0];
			return json(type?.toUpperCase() ?? configs[config].scope);
		}
		if (action === "type/schema") {
			const contents = entries.map(([, revisions]) => revisions[0]?.content).filter(object);
			return json({ ...schemaOf(Object.assign({}, ...contents)), title: config });
		}
		return undefined;
	}
	if (method === "GET") {
		const match = /^document\/([^/]+)(?:\/(history|\d+))?$/.exec(action);
		if (!match) return undefined;
		const documentId = decodeURIComponent(match[1]);
		const documents = await readDocuments();
		const scope = url.searchParams.get("namespace");
		const selected = scopesForDocument(config, documentId, documents)
			.filter((key) => !scope || key === `namespace:${scope}`)
			.flatMap((scopeKey) => history(documents, config, scopeKey, documentId).map((revision) => ({ scopeKey, revision })))
			.sort((a, b) => b.revision.timestamp.localeCompare(a.revision.timestamp) || b.revision.version - a.revision.version);
		if (match[2] === "history") {
			const after = Number(url.searchParams.get("startingAfterVersion") ?? Number.POSITIVE_INFINITY);
			const size = Math.max(1, Math.min(500, Number(url.searchParams.get("pageSize")) || 20));
			const all = selected.filter((item) => item.revision.version < after);
			const slice = all.slice(0, size);
			return json({ history: slice.map(({ revision }) => revisionEntry(revision)), ...(all.length > size ? { pagingToken: String(slice.at(-1)?.revision.version) } : {}) });
		}
		const found = selected.find(({ revision }) => !match[2] || revision.version === Number(match[2]));
		if (!found) return missing();
		return json({ documentId, content: found.revision.content, metadata: { locator: { documentId, scopeId: scopeOfKey(found.scopeKey), version: found.revision.version }, permissions: currentUser().isAdmin ? ["READ", "WRITE"] : ["READ"] } });
	}
	if (method !== "PUT") return undefined;
	const raw = await ctx.body();
	const body: Body = object(raw) ? raw : {};
	if (action === "validate" || action === "validate-content") {
		const payload = object(body.writePayload) ? body.writePayload : body;
		const content = action === "validate-content" ? (Object.hasOwn(body, "content") ? body.content : raw) : payload.content;
		const errors = errorsOf(content);
		return json({ valid: errors.length === 0, errors });
	}
	if (action === "write") {
		const payload = object(body.writePayload) ? body.writePayload : {};
		const errors = errorsOf(payload.content);
		if (errors.length) return invalid(errors.map((error) => `${error.path}: ${error.message}`).join("; "));
		return write(config, body) ?? invalid("scope, intent and writePayload are required");
	}
	if (action === "document/load") return load(config, body) ?? invalid("scope and documentId are required");
	if (action === "document/history") return page(config, body, url.searchParams.get("pagingToken")) ?? invalid("scope and documentId are required");
	if (action === "document") return list(config, body, url) ?? invalid("scope is required");
	if (action === "document/full") return list(config, body, url, true) ?? invalid("scope is required");
	if (action === "reset" || (action === "import-marketplace-payload" && config === gaia)) {
		const documentId = typeof body.documentId === "string" ? body.documentId : configs[config].documents[0];
		const scope = body.scope ?? defaultScope;
		const content = action === "reset" ? {} : (body.content ?? body.payload);
		const errors = errorsOf(content);
		if (errors.length) return invalid(errors[0].message);
		return write(config, { scope, intent: { updateDocument: documentId }, writePayload: { content, metadata: { message: action } } }) ?? invalid("Invalid scope");
	}
	return undefined;
};

const mount = (config: string, prefix: string): Service => ({
	name: config,
	prefix: `${prefix}/application/configs/custom/${config}`,
	handle: (ctx) => handleConfig(ctx, config, ctx.path.slice(`${prefix}/application/configs/custom/${config}/`.length)),
});

export const gaiaAppConfig = mount(gaia, "/ai-fde/api");
export const gaiaEnhancementsAppConfig = mount(enhancements, "/ai-fde/api");
export const gaiaNativeAppConfig = mount(gaia, "/gaia/api");
export const gaiaNativeEnhancementsAppConfig = mount(enhancements, "/gaia/api");
