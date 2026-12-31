import {
	append,
	clearDocument,
	flushDocuments,
	configs,
	documentIds,
	history,
	latest,
	scopeKeyOf,
	type Revision,
} from "../lib/app-config-store";
import { kvGet, kvSet } from "../db";
import { currentUser } from "../lib/current-user";
import { org } from "../lib/store";
import { json, type Service } from "../router";

const config = "appconfig-maverick-mt-config";
const prefix = `/ai-fde/api/application/configs/custom/${config}`;
type Body = Record<string, unknown>;
const defaultScope = { type: "organization", organization: org.rid };
if (!(await kvGet("app-config-types", config)))
	await kvSet("app-config-types", config, configs[config]);
const scopeOf = (body: Body) => body.scope ?? defaultScope;
const keyOf = (body: Body) =>
	scopeKeyOf(scopeOf(body)) ?? `organization:${org.rid}`;
const idOf = (body: Body) =>
	typeof body.documentId === "string" ? body.documentId : undefined;
const locator = (id: string, scope: unknown, revision?: Revision) => ({
	documentId: id,
	scopeId: scope,
	...(revision ? { version: revision.version } : {}),
});
const metadata = (id: string, scope: unknown, revision?: Revision) => ({
	locator: locator(id, scope, revision),
	permissions: currentUser().isAdmin
		? ["READ", "WRITE", "CREATE", "MANAGE_SECURITY"]
		: ["READ"],
});
const entry = (revision: Revision) => ({
	history: {
		version: revision.version,
		author: revision.author,
		timestamp: revision.timestamp,
		...(revision.message ? { message: revision.message } : {}),
	},
});
const page = (entries: Revision[], size: number) => ({
	history: entries.slice(0, size).map(entry),
	...(entries.length > size
		? { pagingToken: String(entries[size - 1].version) }
		: {}),
});
const invalid = (field: string) =>
	json(
		{
			errorCode: "INVALID_ARGUMENT",
			errorName: "Default:InvalidArgument",
			parameters: { field },
		},
		400,
	);
const missing = (id: string) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "ApplicationConfig:DocumentNotFound",
			parameters: { documentId: id },
		},
		404,
	);
const load = (body: Body) => {
	const id = idOf(body);
	if (!id) return invalid("documentId");
	const scope = scopeOf(body);
	const entries = history(config, keyOf(body), id);
	const revision =
		body.version === undefined
			? entries[0]
			: entries.find((item) => String(item.version) === String(body.version));
	if (body.version !== undefined && !revision) return missing(id);
	return json({
		documentId: id,
		...(revision ? { content: revision.content } : {}),
		metadata: metadata(id, scope, revision),
	});
};
const list = (body: Body, full: boolean, url: URL) => {
	const scope = scopeOf(body);
	const ids = documentIds(config, keyOf(body));
	const offset = Math.max(
		0,
		Number(body.pagingToken ?? url.searchParams.get("pagingToken")) || 0,
	);
	const size = Math.max(
		1,
		Math.min(
			100,
			Number(body.pageSize ?? url.searchParams.get("pageSize")) || 20,
		),
	);
	const documents = ids.slice(offset, offset + size).map((id) => {
		const revision = latest(config, keyOf(body), id);
		return full
			? {
					documentId: id,
					...(revision ? { content: revision.content } : {}),
					metadata: metadata(id, scope, revision),
				}
			: {
					locator: locator(id, scope, revision),
					permissions: metadata(id, scope).permissions,
				};
	});
	return json({
		documents,
		...(offset + size < ids.length
			? { pagingToken: String(offset + size) }
			: {}),
	});
};
const write = async (body: Body) => {
	if (!currentUser().isAdmin)
		return json(
			{ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" },
			403,
		);
	const intent = body.intent as Body | undefined;
	const created = intent?.createDocument;
	const id =
		typeof intent?.updateDocument === "string"
			? intent.updateDocument
			: typeof created === "string"
				? created
				: typeof (created as Body | undefined)?.documentId === "string"
					? ((created as Body).documentId as string)
					: idOf(body);
	const payload = (body.writePayload ?? body) as Body;
	if (!id || !Object.hasOwn(payload, "content"))
		return invalid("writePayload.content");
	const details = (payload.metadata ?? {}) as Body;
	const previous = latest(config, keyOf(body), id);
	if (
		details.ifLatestVersion !== undefined &&
		String(details.ifLatestVersion) !== String(previous?.version)
	)
		return json(
			{ errorCode: "CONFLICT", errorName: "ApplicationConfig:VersionMismatch" },
			409,
		);
	const revision = append(config, keyOf(body), id, {
		author: currentUser().id,
		timestamp: new Date().toISOString(),
		message: typeof details.message === "string" ? details.message : null,
		content: payload.content,
	});
	await flushDocuments();
	return json(entry(revision));
};
const validate = (body: Body) => {
	const content =
		body.content ?? (body.writePayload as Body | undefined)?.content;
	const valid =
		content !== null && typeof content === "object" && !Array.isArray(content);
	return json({
		valid,
		errors: valid ? [] : [{ path: "content", message: "Expected an object" }],
	});
};
const schema = () => {
	const ids = documentIds(config, `organization:${org.rid}`);
	const keys = new Set<string>();
	for (const id of ids) {
		const content = latest(config, `organization:${org.rid}`, id)?.content;
		if (content && typeof content === "object" && !Array.isArray(content))
			for (const key of Object.keys(content)) keys.add(key);
	}
	return json({
		type: "object",
		properties: Object.fromEntries([...keys].map((key) => [key, {}])),
	});
};

export default {
	name: "ai-fde-maverick-config",
	prefix,
	handle: async ({ path, method, url, body }) => {
		const action = path.slice(prefix.length);
		if (action === "/type/schema/scope" && method === "GET")
			return json(
				(await kvGet<{ scope: string }>("app-config-types", config))?.scope,
			);
		if (action === "/type/schema" && method === "GET") return schema();
		if (action === "/document" && method === "PUT")
			return list(await body(), false, url);
		if (action === "/document/full" && method === "PUT")
			return list(await body(), true, url);
		if (action === "/document/load" && method === "PUT")
			return load(await body());
		if (action === "/document/history" && method === "PUT") {
			const input = (await body()) as Body;
			const id = idOf(input);
			if (!id) return invalid("documentId");
			const entries = history(config, keyOf(input), id).filter(
				(item) =>
					input.startingAfterVersion === undefined ||
					item.version < Number(input.startingAfterVersion),
			);
			return json(page(entries, Math.max(1, Number(input.pageSize) || 20)));
		}
		if (action === "/write" && method === "PUT") return write(await body());
		if (action === "/import-marketplace-payload" && method === "PUT") {
			const input = (await body()) as Body;
			return write({
				...input,
				writePayload: {
					content: input.content ?? input.payload,
					metadata: input.metadata ?? {},
				},
			});
		}
		if (action === "/reset" && method === "PUT") {
			const input = (await body()) as Body;
			const id = idOf(input);
			if (!id) return invalid("documentId");
			if (!currentUser().isAdmin)
				return json(
					{
						errorCode: "PERMISSION_DENIED",
						errorName: "Default:PermissionDenied",
					},
					403,
				);
			const existed = history(config, keyOf(input), id).length > 0;
			await clearDocument(config, keyOf(input), id);
			return json({ reset: existed });
		}
		if (
			(action === "/validate" || action === "/validate-content") &&
			method === "PUT"
		)
			return validate(await body());
		const match = action.match(/^\/document\/([^/]+)(?:\/(history|\d+))?$/);
		if (match && method === "GET") {
			const input = {
				documentId: decodeURIComponent(match[1]),
				scope: defaultScope,
			};
			if (match[2] === "history") {
				const entries = history(config, keyOf(input), input.documentId).filter(
					(item) =>
						!url.searchParams.has("startingAfterVersion") ||
						item.version < Number(url.searchParams.get("startingAfterVersion")),
				);
				return json(
					page(
						entries,
						Math.max(1, Number(url.searchParams.get("pageSize")) || 20),
					),
				);
			}
			return load(match[2] ? { ...input, version: match[2] } : input);
		}
		return undefined;
	},
} satisfies Service;
