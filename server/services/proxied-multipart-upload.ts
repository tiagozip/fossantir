import { createHash } from "node:crypto";
import { migrate, pg } from "../db";
import { conflict, invalidArgument, resourceNotFound } from "../lib/conjure";
import { json, type Service } from "../router";

const prefix = "/mio/api/uploads/proxied";
const etagOf = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const validPartId = (id: string) => /^(0|[1-9]\d*)$/.test(id) && Number(id) <= 2147483647;

const svc: Service = {
	name: "proxied-multipart-upload",
	prefix,
	handle: async ({ path, method, req, body }) => {
		const rest = path.slice(prefix.length);
		const part = /^\/parts\/([^/]+)$/.exec(rest);
		if (!(part && method === "PUT") && !(rest === "/complete" && method === "POST")) return undefined;
		if (part && !validPartId(part[1])) return invalidArgument("MediaSetService:InvalidPartId", {});
		const token = req.headers.get("UploadToken");
		if (!token?.trim()) return invalidArgument("MediaSetService:MissingUploadToken", {});
		await migrate();
		return pg.begin(async (tx) => {
			const uploads = await tx`select etag from proxied_uploads where upload_token = ${token} for update`;
			if (!uploads.length) return resourceNotFound("MediaSetService:UploadNotFound", {});
			if (uploads[0].etag) return conflict("MediaSetService:UploadAlreadyCompleted", {});
			if (part) {
				const id = Number(part[1]);
				const bytes = new Uint8Array(await req.arrayBuffer());
				if (bytes.byteLength === 0) return invalidArgument("MediaSetService:EmptyPart", {});
				const etag = etagOf(bytes);
				await tx`insert into proxied_upload_parts (upload_token, part_id, bytes, etag) values (${token}, ${id}, ${bytes}, ${etag}) on conflict (upload_token, part_id) do update set bytes = excluded.bytes, etag = excluded.etag`;
				return json({ etag });
			}
			const input = await body();
			if (!input?.parts || typeof input.parts !== "object" || Array.isArray(input.parts) || !Object.keys(input.parts).length) return invalidArgument("MediaSetService:InvalidParts", {});
			const expected = Object.entries(input.parts);
			if (expected.some(([id]) => !validPartId(id))) return invalidArgument("MediaSetService:InvalidPartId", {});
			expected.sort(([a], [b]) => Number(a) - Number(b));
			const rows = await tx`select part_id, bytes, etag from proxied_upload_parts where upload_token = ${token}`;
			const parts = new Map(rows.map((row) => [String(row.part_id), row]));
			const chunks: Uint8Array[] = [];
			for (const [id, etag] of expected) {
				const found = parts.get(id);
				if (!found) return resourceNotFound("MediaSetService:PartNotFound", { partId: id });
				if (found.etag !== etag) return conflict("MediaSetService:PartEtagMismatch", { partId: id });
				chunks.push(new Uint8Array(found.bytes));
			}
			const bytes = Buffer.concat(chunks);
			await tx`update proxied_uploads set bytes = ${bytes}, etag = ${etagOf(bytes)}, completed_at = now() where upload_token = ${token}`;
			await tx`delete from proxied_upload_parts where upload_token = ${token}`;
			return new Response(null, { status: 204 });
		});
	},
};

export default svc;
