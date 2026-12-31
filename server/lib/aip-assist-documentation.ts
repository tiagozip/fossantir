import { pg } from "../db";
import { conjureErrorResponse } from "./conjure";
import { currentUser } from "./current-user";
import { type Ctx, json } from "../router";

type Data = {
	[key: string]: unknown;
	source?: { compass?: { parentRid?: string }; notepad?: { notepadRid?: string } };
	sourceRid?: string;
	ownerId?: string;
	createdBy?: string;
	public?: unknown;
	documentationRids?: string[];
	documentNames?: string[];
	query?: string;
	resultCountLimit?: number;
};
const sourceRid = (data: Data) => data.source?.compass?.parentRid ?? data.source?.notepad?.notepadRid ?? data.sourceRid;

const ownerOf = (data: Data) =>
	(typeof data.ownerId === "string" && data.ownerId ? data.ownerId : undefined) ??
	(typeof data.createdBy === "string" && data.createdBy ? data.createdBy : undefined);

const isPublic = (data: Data) => data.public === true || data.public === "true";

const readable = (data: Data) => {
	const user = currentUser();
	return user.isAdmin || ownerOf(data) === user.id || isPublic(data);
};

const writable = (data: Data) => {
	const user = currentUser();
	return user.isAdmin || ownerOf(data) === user.id;
};

export const documentationAvailable = async (input: Data = {}) => {
	const rows = await pg`select rid, data from aip_assist_documentation`;
	const ids = input.documentationRids ?? [];
	return rows.some((row) => readable(row.data) && (!ids.length || ids.includes(row.rid)) && (!input.sourceRid || sourceRid(row.data) === input.sourceRid));
};

export const handleDocumentation = async (ctx: Ctx, path: string) => {
	if (!path.startsWith("/documentation/")) return undefined;
	const { method } = ctx;
	const parts = path.split("/").filter(Boolean).map(decodeURIComponent);
	const input: Data = method === "GET" || method === "DELETE" ? {} : (await ctx.body()) ?? {};
	if (parts[1] === "create" && method === "POST") {
		const rid = `ri.aip-assist.main.documentation.${crypto.randomUUID()}`;
		const ownerId = currentUser().id;
		const data = { ...input, rid, ownerId, createdAt: new Date().toISOString(), createdBy: ownerId };
		await pg`insert into aip_assist_documentation (rid, data) values (${rid}, ${pg.json(data)})`;
		return json({ documentationRid: rid, documentation: data });
	}
	if (parts[1] === "check-custom-docs-availability" && method === "POST")
		return json({ available: await documentationAvailable(input) });
	if (parts[1] === "list" && method === "GET") {
		const rows = await pg`select data from aip_assist_documentation order by rid`;
		return json({ documentations: rows.filter((row) => readable(row.data)).map((row) => row.data) });
	}
	if (parts[1] === "source" && method === "GET") {
		const rows = await pg`select rid, data from aip_assist_documentation`;
		return json({ documentationRid: rows.find((row) => readable(row.data) && sourceRid(row.data) === parts[2])?.rid ?? null });
	}
	if (parts[1] === "notepad" && parts[3] === "enabled" && method === "GET")
		return json({ enabled: await documentationAvailable({ sourceRid: parts[2] }) });
	if (parts[1] === "sync-status" && method === "GET") {
		const ids = ctx.url.searchParams.getAll("documentationRids");
		const rows = await pg`select d.rid, d.data, count(f.name)::int as document_count from aip_assist_documentation d left join aip_assist_documents f on f.documentation_rid = d.rid group by d.rid, d.data`;
		return json({ statuses: Object.fromEntries(rows.filter((row) => readable(row.data) && (!ids.length || ids.includes(row.rid))).map((row) => [row.rid, { status: "SYNCED", documentCount: row.document_count }])) });
	}
	if (parts[1] === "search-custom-docs" && method === "POST") {
		const rows = await pg`select f.documentation_rid, f.name, f.data, d.data as documentation from aip_assist_documents f join aip_assist_documentation d on d.rid = f.documentation_rid`;
		const query = String(input.query ?? "").toLowerCase();
		const ids: string[] = input.documentationRids ?? [];
		const results = rows.filter((row) => readable(row.documentation) && (!ids.length || ids.includes(row.documentation_rid)) && `${row.name} ${JSON.stringify(row.data)}`.toLowerCase().includes(query)).slice(0, Math.max(0, Math.min(100, Number(input.resultCountLimit ?? 20)))).map((row) => ({ documentationRid: row.documentation_rid, documentName: row.name, document: row.data, citation: { type: "rosetta", rosetta: { url: row.data.reference?.url ?? "", documentName: row.name } } }));
		return json({ results });
	}
	const rid = parts[1];
	const rows = await pg`select data from aip_assist_documentation where rid = ${rid}`;
	if (!rows.length || !readable(rows[0].data)) return conjureErrorResponse("NOT_FOUND");
	const readingDocuments = method === "PUT" && parts[2] === "documents";
	const mutating = method === "DELETE" || (method === "PUT" && !readingDocuments);
	if (mutating && !writable(rows[0].data)) return conjureErrorResponse("NOT_FOUND");
	if (parts.length === 2) {
		if (method === "GET") return json({ documentation: rows[0].data });
		if (method === "PUT") {
			const data = { ...rows[0].data, ...input, rid, ownerId: rows[0].data.ownerId, createdAt: rows[0].data.createdAt, createdBy: rows[0].data.createdBy };
			await pg`update aip_assist_documentation set data = ${pg.json(data)} where rid = ${rid}`;
			return json({ documentation: data });
		}
		if (method === "DELETE") {
			await pg`delete from aip_assist_documentation where rid = ${rid}`;
			return json({});
		}
	}
	if (parts[2] === "documents" && method === "PUT") {
		const documents = await pg`select name, data from aip_assist_documents where documentation_rid = ${rid}`;
		const names: string[] = input.documentNames ?? [];
		return json({ documents: documents.filter((row) => !names.length || names.includes(row.name)).map((row) => ({ ...row.data, name: row.name })) });
	}
	if (parts[2] === "document" && parts[3]) {
		const name = parts[3];
		if (method === "PUT") {
			await pg`insert into aip_assist_documents (documentation_rid, name, data) values (${rid}, ${name}, ${pg.json(input)}) on conflict (documentation_rid, name) do update set data = excluded.data`;
			return json({});
		}
		if (method === "DELETE") {
			await pg`delete from aip_assist_documents where documentation_rid = ${rid} and name = ${name}`;
			return json({});
		}
	}
	return undefined;
};
