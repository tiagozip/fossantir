import { migrate, pg } from "../db";
import { assertAccess, READ, WRITE } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { byRid, now, resources, scheduleFlush } from "../lib/store";
import { json, type Service } from "../router";

const prefix = "/aip-assist/api/flow-capture";
const invalid = () => json({ errorCode: "INVALID_ARGUMENT", errorName: "FlowCapture:InvalidRequest" }, 400);
const missing = () => json({ errorCode: "NOT_FOUND", errorName: "FlowCapture:NotFound" }, 404);
const empty = () => new Response(null, { status: 204 });
const object = (value: unknown): value is Record<string, unknown> =>
	value !== null && typeof value === "object" && !Array.isArray(value);
const attachmentInput = (input: unknown) => {
	if (!object(input) || (input.type !== "audio" && input.type !== "image")) return;
	const data = input[input.type];
	if (!object(data) || typeof data.binaryContent !== "string" || typeof data.mimeType !== "string") return;
	return { kind: input.type, data };
};
type Attachment = { rid: string; kind: "audio" | "image"; data: Record<string, unknown> };
const attachmentMetadata = ({ rid, kind, data }: Attachment) => {
	const { binaryContent: _, ...metadata } = data;
	return { type: kind, [kind]: { ...metadata, rid } };
};

const svc: Service = {
	name: "flow-capture",
	prefix,
	handle: async ({ path, method, body }) => {
		const rest = path.slice(prefix.length);
		if (!rest && method === "POST") {
			const input = await body();
			if (!object(input) || typeof input.name !== "string" || !input.name.trim() || typeof input.parentCompassRid !== "string") return invalid();
			const parent = byRid(input.parentCompassRid);
			if (!parent || (parent.type !== "compass-folder" && parent.type !== "compass-project")) return missing();
			await assertAccess(parent.rid, WRITE);
			const rid = `ri.aip-assist.main.flow-capture.${crypto.randomUUID()}`;
			const timestamp = now();
			const description = typeof input.description === "string" ? input.description : "";
			const metadata = { rid, name: input.name, description, parentCompassRid: parent.rid };
			await migrate();
			await pg`insert into flow_captures (rid, metadata) values (${rid}, ${metadata})`;
			resources.push({ rid, name: input.name, description, parent: parent.rid, type: "flow-capture", createdBy: currentUser().id, createdAt: timestamp, updatedAt: timestamp });
			scheduleFlush();
			return json(metadata);
		}

		const attachment = rest.match(/^\/(attachments-content|attachments)\/([^/]+)(\/transcription)?$/);
		if (attachment) {
			const [, area, rid, transcription] = attachment;
			await migrate();
			const [row] = (area === "attachments-content"
				? await pg`select rid, capture_rid, kind, data from flow_capture_attachments where rid = ${rid}`
				: await pg`select rid, capture_rid, kind, data - 'binaryContent' as data from flow_capture_attachments where rid = ${rid}`) as (Attachment & { capture_rid: string })[];
			if (!row) return missing();
			await assertAccess(row.capture_rid, method === "GET" ? READ : WRITE);
			if (area === "attachments-content") {
				if (method !== "GET" || transcription) return;
				return json({ type: row.kind, [row.kind]: { binaryContent: row.data.binaryContent, mimeType: row.data.mimeType } });
			}
			if (transcription) {
				if (method !== "PUT") return;
				const text = await body();
				if (row.kind !== "audio" || typeof text !== "string") return invalid();
				await pg`update flow_capture_attachments set data = data || ${{ transcription: text }}::jsonb where rid = ${rid}`;
				return empty();
			}
			if (method === "GET") return json(attachmentMetadata(row));
			if (method === "DELETE") {
				await pg`delete from flow_capture_attachments where rid = ${rid}`;
				return empty();
			}
			if (method !== "PUT") return;
			const input = attachmentInput(await body());
			if (!input || input.kind !== row.kind) return invalid();
			await pg`update flow_capture_attachments set data = data || ${input.data}::jsonb where rid = ${rid}`;
			return empty();
		}

		const capture = rest.match(/^\/([^/]+)(?:\/(content|details|attachments))?$/);
		if (!capture) return;
		const [, rid, area] = capture;
		await migrate();
		const [row] = area === "details" && method === "GET"
			? await pg`select metadata, content from flow_captures where rid = ${rid}`
			: area === "content" && method === "GET"
				? await pg`select content from flow_captures where rid = ${rid}`
				: await pg`select metadata from flow_captures where rid = ${rid}`;
		if (!row) return missing();
		await assertAccess(rid, method === "GET" ? READ : WRITE);
		if (area === "details" && method === "GET") {
			const attachments = await pg`select rid, kind, data - 'binaryContent' as data from flow_capture_attachments where capture_rid = ${rid} order by data->>'uploadTime', rid` as Attachment[];
			return json({ ...row, attachments: attachments.map(attachmentMetadata) });
		}
		if (area === "content") {
			if (method === "GET") return json(row.content);
			if (method !== "PUT") return;
			const input = await body();
			if (!object(input) || !object(input.content)) return invalid();
			await pg`update flow_captures set content = ${input} where rid = ${rid}`;
			return empty();
		}
		if (area === "attachments" && method === "POST") {
			const input = attachmentInput(await body());
			if (!input) return invalid();
			const attachmentRid = `ri.aip-assist.main.flow-capture-attachment.${crypto.randomUUID()}`;
			await pg`insert into flow_capture_attachments (rid, capture_rid, kind, data) values (${attachmentRid}, ${rid}, ${input.kind}, ${input.data})`;
			return json(attachmentRid);
		}
		if (area) return;
		if (method === "GET") return json(row.metadata);
		if (method === "DELETE") {
			await pg`delete from flow_captures where rid = ${rid}`;
			const resource = byRid(rid);
			if (resource) {
				resources.splice(resources.indexOf(resource), 1);
				scheduleFlush();
			}
			return empty();
		}
		if (method !== "POST") return;
		const input = await body();
		if (!object(input)) return invalid();
		const updates = Object.fromEntries(Object.entries(input).filter(([key, value]) =>
			(key === "name" || key === "description" || key === "linkedWalkthroughRid") && typeof value === "string"));
		const [updated] = await pg`update flow_captures set metadata = metadata || ${updates}::jsonb where rid = ${rid} returning metadata`;
		if (!updated) return missing();
		const resource = byRid(rid);
		if (resource) {
			resource.name = updated.metadata.name;
			resource.description = updated.metadata.description;
			resource.updatedAt = now();
			scheduleFlush();
		}
		return json(updated.metadata);
	},
};
export default svc;
