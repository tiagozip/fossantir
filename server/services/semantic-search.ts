import { migrate, pg, transaction } from "../db";
import { currentUser } from "../lib/current-user";
import { embed, LOCAL_EMBEDDING_MODEL } from "../lib/embeddings";
import { byRid, flush, type Resource, resources } from "../lib/store";
import { json, type Service } from "../router";

const prefix = "/language-model-service/api/semantics/v1";
type Data = Record<string, unknown>;
type Index = {
	rid: string;
	config: Data;
	owner_id: string;
	user_scoped: boolean;
	resource_backed: boolean;
	dimensions: number | null;
};
type Document = Data & { documentId: string; text: string; metadata: Data };
type Row = { index_rid: string; document: Document; embedding: number[] };
class InvalidInput extends Error {}
const object = (value: unknown): Data => {
	if (!value || typeof value !== "object" || Array.isArray(value))
		throw new InvalidInput("Expected an object");
	return value as Data;
};
const strings = (value: unknown): string[] => {
	if (!Array.isArray(value) || !value.every((item) => typeof item === "string"))
		throw new InvalidInput("Expected an array of strings");
	return value;
};
const vector = (value: unknown): number[] => {
	if (!Array.isArray(value) || !value.length || !value.every((v) => typeof v === "number" && Number.isFinite(v)))
		throw new InvalidInput("Expected a nonempty finite embedding");
	return value;
};
const limitOf = (value: unknown, fallback = 10) => {
	if (value === undefined) return fallback;
	if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 1000)
		throw new InvalidInput("Limit must be between 1 and 1000");
	return value;
};
const indexView = (index: Index) => ({
	...index.config,
	indexRid: index.rid,
	...(index.dimensions === null ? {} : { dimensions: index.dimensions }),
});
const findIndex = async (rid: string): Promise<Index | undefined> => {
	const [index] = await pg`select * from semantic_search_indexes where rid = ${rid}
		and (not user_scoped or owner_id = ${currentUser().id})`;
	return index;
};
const missing = () => json({ errorCode: "NOT_FOUND", errorName: "SemanticSearch:IndexNotFound" }, 404);
const denied = () => json({ errorCode: "PERMISSION_DENIED", errorName: "SemanticSearch:PermissionDenied" }, 403);
const writable = (index: Index) => index.owner_id === currentUser().id || currentUser().isAdmin;
const cosine = (a: number[], b: number[]) => {
	if (a.length !== b.length) throw new InvalidInput("Embedding dimensions do not match the index");
	const norm = Math.sqrt(a.reduce((sum, v) => sum + v * v, 0) * b.reduce((sum, v) => sum + v * v, 0));
	return norm ? a.reduce((sum, v, i) => sum + v * b[i], 0) / norm : 0;
};
const search = async (indexes: Index[], input: Data) => {
	const limit = limitOf(input.limit ?? input.topK);
	const filter = input.filter === undefined ? {} : object(input.filter);
	const query = input.query;
	if (input.embedding === undefined && typeof query !== "string")
		throw new InvalidInput("A query or embedding is required");
	const queryVector = input.embedding === undefined
		? Array.from((await embed([query as string], LOCAL_EMBEDDING_MODEL)).vectors[0])
		: vector(input.embedding);
	const rows: Row[] = [];
	for (const index of indexes) {
		if (index.dimensions !== null && queryVector.length !== index.dimensions)
			throw new InvalidInput("Embedding dimensions do not match the index");
		rows.push(...await pg`select index_rid, document, embedding from semantic_search_documents where index_rid = ${index.rid}`);
	}
	const results = rows.filter((row) => Object.entries(filter).every(([key, value]) => row.document.metadata[key] === value))
		.map((row) => ({ ...row.document, indexRid: row.index_rid, score: cosine(queryVector, row.embedding) }))
		.sort((a, b) => b.score - a.score || a.indexRid.localeCompare(b.indexRid) || a.documentId.localeCompare(b.documentId))
		.slice(0, limit);
	return { results };
};
const create = async (rid: string, input: Data, userScoped: boolean, resourceBacked: boolean) => {
	const config = input.config === undefined ? input : object(input.config);
	const dimensions = config.dimensions;
	if (dimensions !== undefined && (typeof dimensions !== "number" || !Number.isInteger(dimensions) || dimensions < 1))
		throw new InvalidInput("Dimensions must be a positive integer");
	if (resourceBacked && input.parentRid !== undefined && (typeof input.parentRid !== "string" || !byRid(input.parentRid)))
		throw new InvalidInput("Parent resource does not exist");
	const resource: Resource = {
		rid,
		name: typeof input.name === "string" ? input.name : rid,
		type: "semantic-search-index",
		parent: typeof input.parentRid === "string" ? input.parentRid : null,
		createdBy: currentUser().id,
		createdAt: new Date().toISOString(),
		updatedAt: new Date().toISOString(),
	};
	const index = await transaction(async () => {
		const [row] = await pg`insert into semantic_search_indexes (rid, config, owner_id, user_scoped, resource_backed, dimensions)
			values (${rid}, ${config}, ${currentUser().id}, ${userScoped}, ${resourceBacked}, ${dimensions ?? null})
			on conflict (rid) do nothing returning *`;
		if (!row) return undefined;
		if (resourceBacked) await pg`insert into resources (rid, name, type, parent, created_by, created_at, updated_at)
			values (${rid}, ${resource.name}, ${resource.type}, ${resource.parent}, ${resource.createdBy}, ${resource.createdAt}, ${resource.updatedAt})`;
		return row as Index;
	});
	if (!index) return json({ errorCode: "CONFLICT", errorName: "SemanticSearch:IndexAlreadyExists" }, 409);
	if (resourceBacked) {
		resources.push(resource);
		await flush();
	}
	return json(indexView(index));
};
const updateDocuments = async (index: Index, input: Data, withEmbeddings: boolean) => {
	if (!Array.isArray(input.documents)) throw new InvalidInput("Documents must be an array");
	const removed = input.deletedDocuments === undefined ? [] : strings(input.deletedDocuments);
	const prepared = await Promise.all(input.documents.map(async (value) => {
		const raw = object(value);
		if (typeof raw.documentId !== "string" || !raw.documentId || typeof raw.text !== "string")
			throw new InvalidInput("Documents require documentId and text");
		const { embedding: supplied, ...fields } = raw;
		const document = { ...fields, metadata: raw.metadata === undefined ? {} : object(raw.metadata) } as Document;
		const embedding = withEmbeddings ? vector(supplied) : Array.from((await embed([document.text], LOCAL_EMBEDDING_MODEL)).vectors[0]);
		return { document, embedding };
	}));
	await transaction(async () => {
		const [locked] = await pg`select dimensions from semantic_search_indexes where rid = ${index.rid} for update`;
		if (!locked) throw new InvalidInput("Index was deleted");
		const dimensions = locked.dimensions ?? prepared[0]?.embedding.length;
		if (prepared.some((row) => row.embedding.length !== dimensions))
			throw new InvalidInput("Embedding dimensions do not match the index");
		if (dimensions !== undefined) await pg`update semantic_search_indexes set dimensions = ${dimensions} where rid = ${index.rid}`;
		for (const id of removed) await pg`delete from semantic_search_documents where index_rid = ${index.rid} and document_id = ${id}`;
		for (const row of prepared) await pg`insert into semantic_search_documents (index_rid, document_id, document, embedding)
			values (${index.rid}, ${row.document.documentId}, ${row.document}, ${pg.json(row.embedding)})
			on conflict (index_rid, document_id) do update set document = excluded.document, embedding = excluded.embedding`;
	});
	return json({ updatedDocuments: prepared.map((row) => row.document.documentId), deletedDocuments: removed });
};

export default {
	name: "semantic-search",
	prefix,
	handle: async ({ path, method, url, body }) => {
		const rest = path.slice(prefix.length);
		const resourceMatch = rest.match(/^\/createIndexAndResource\/([^/]+)\/v2$/);
		const match = rest.match(/^\/indexes\/([^/]+)(?:\/(v2|documents\/(?:get|getWithEmbeddings|get-all-ids|search|search-bulk|update|updateWithEmbeddings)))?$/);
		if (rest !== "/indexes" && rest !== "/documents/search" && !resourceMatch && !match) return undefined;
		await migrate();
		try {
			if (rest === "/indexes") {
				if (method === "PUT") return await create(`ri.language-model-service.main.semantic-index.${crypto.randomUUID()}`, object(await body()), true, false);
				if (method !== "GET") return undefined;
				const requested = url.searchParams.getAll("indexRids").flatMap((value) => value.split(","));
				const owner = currentUser().id;
				const indexes: Index[] = requested.length
					? await pg`select * from semantic_search_indexes where (not user_scoped or owner_id = ${owner}) and rid = any(${pg.array(requested)}) order by rid`
					: await pg`select * from semantic_search_indexes where not user_scoped or owner_id = ${owner} order by rid`;
				return json({ indexes: indexes.map(indexView) });
			}
			if (rest === "/documents/search" && method === "POST") {
				const input = object(await body());
				const indexes: Index[] = [];
				for (const rid of strings(input.indexRids)) {
					const index = await findIndex(rid);
					if (!index) return missing();
					indexes.push(index);
				}
				return json(await search(indexes, input));
			}
			if (resourceMatch && method === "PUT") return await create(decodeURIComponent(resourceMatch[1]), object(await body()), false, true);
			if (!match) return undefined;
			const rid = decodeURIComponent(match[1]);
			const operation = match[2];
			if (method === "PUT" && (!operation || operation === "v2")) return await create(rid, object(await body()), false, false);
			const index = await findIndex(rid);
			if (!index) return missing();
			if (!operation && method === "GET") return json(indexView(index));
			if ((method === "DELETE" || operation?.startsWith("documents/update")) && !writable(index)) return denied();
			if (!operation && method === "DELETE") {
				await transaction(async () => {
					await pg`delete from semantic_search_indexes where rid = ${rid}`;
					if (index.resource_backed) await pg`delete from resources where rid = ${rid}`;
				});
				if (index.resource_backed) {
					const position = resources.findIndex((resource) => resource.rid === rid);
					if (position !== -1) resources.splice(position, 1);
					await flush();
				}
				return new Response(null, { status: 204 });
			}
			if (operation === "documents/get-all-ids" && (method === "GET" || method === "POST")) {
				const input = method === "POST" ? object(await body()) : {};
				const pageSize = limitOf(input.pageSize, 1000);
				if (input.pageToken !== undefined && typeof input.pageToken !== "string") throw new InvalidInput("Invalid page token");
				const rows = await pg`select document_id from semantic_search_documents where index_rid = ${rid}
					and document_id > ${input.pageToken ?? ""} order by document_id limit ${method === "POST" ? pageSize + 1 : null}`;
				const selected = method === "GET" ? rows : rows.slice(0, pageSize);
				return json({ documents: selected.map((row) => row.document_id), ...(method === "POST" && rows.length > pageSize ? { nextPageToken: selected.at(-1).document_id } : {}) });
			}
			if (method !== "POST") return undefined;
			const input = object(await body());
			if (operation === "documents/update" || operation === "documents/updateWithEmbeddings") return await updateDocuments(index, input, operation.endsWith("WithEmbeddings"));
			if (operation === "documents/get" || operation === "documents/getWithEmbeddings") {
				const ids = strings(input.documents);
				const rows: Row[] = await pg`select document, embedding from semantic_search_documents where index_rid = ${rid} and document_id = any(${pg.array(ids)}) order by document_id`;
				return json({ documents: rows.map((row) => operation.endsWith("WithEmbeddings") ? { ...row.document, embedding: row.embedding } : row.document) });
			}
			if (operation === "documents/search") return json(await search([index], input));
			if (operation === "documents/search-bulk") {
				if (!Array.isArray(input.queries)) throw new InvalidInput("Queries must be an array");
				return json({ results: await Promise.all(input.queries.map((query) => search([index], object(query)))) });
			}
			return undefined;
		} catch (error) {
			if (!(error instanceof InvalidInput)) throw error;
			return json({ errorCode: "INVALID_ARGUMENT", errorName: "SemanticSearch:InvalidRequest", parameters: { message: error.message } }, 400);
		}
	},
} satisfies Service;
