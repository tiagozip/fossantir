import { conjureErrorResponse } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { persistentMap } from "../lib/persistent-state";
import { byRid, me } from "../lib/store";
import { type Ctx, json, type Service } from "../router";

const prefix = "/resource-renderer/api";

const escapePdfText = (value: string) =>
	value
		.replaceAll("\\", "\\\\")
		.replaceAll("(", "\\(")
		.replaceAll(")", "\\)")
		.replace(/[^\x20-\x7e]/g, "?");

const renderPdf = (lines: string[]) => {
	const safeLines = (lines.length ? lines : ["Preview"]).slice(0, 40);
	const textOps = safeLines
		.map((line, index) => {
			const y = 740 - index * 16;
			return `1 0 0 1 54 ${y} Tm (${escapePdfText(line)}) Tj`;
		})
		.join("\n");
	const stream = `BT\n/F1 12 Tf\n${textOps}\nET`;
	const objects = [
		"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
		"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
		"3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n",
		`4 0 obj\n<< /Length ${Buffer.byteLength(stream, "utf8")} >>\nstream\n${stream}\nendstream\nendobj\n`,
		"5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
	];
	let body = "%PDF-1.4\n";
	const offsets: number[] = [0];
	for (const obj of objects) {
		offsets.push(Buffer.byteLength(body, "utf8"));
		body += obj;
	}
	const xrefOffset = Buffer.byteLength(body, "utf8");
	body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
	for (let i = 1; i <= objects.length; i++) {
		body += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
	}
	body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
	return new Uint8Array(Buffer.from(body, "utf8"));
};

const pngBytes = new Uint8Array(
	Buffer.from(
		"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
		"base64",
	),
);

const isPngRequest = (request: Record<string, unknown>) => {
	const format =
		(typeof request.exportFormat === "string" && request.exportFormat) ||
		(typeof request.format === "string" && request.format) ||
		(typeof (request.renderOptions as { exportFormat?: unknown })
			?.exportFormat === "string" &&
			(request.renderOptions as { exportFormat: string }).exportFormat) ||
		(typeof (request.command as { type?: unknown })?.type === "string" &&
			(request.command as { type: string }).type);
	return (
		typeof format === "string" &&
		(format.toUpperCase() === "PNG" || format === "printToPng")
	);
};

const buildPreviewBytes = (
	rid: string,
	request: Record<string, unknown>,
	resourceName?: string,
) => {
	if (isPngRequest(request)) return pngBytes;
	const title =
		(typeof request.title === "string" && request.title.trim()) ||
		resourceName ||
		(typeof request.resourceRid === "string" && request.resourceRid) ||
		"Resource Preview";
	const lines = [title, `Preview RID: ${rid}`];
	if (typeof request.resourceRid === "string") {
		lines.push(`Resource RID: ${request.resourceRid}`);
	}
	if (typeof request.url === "string") {
		lines.push(`URL: ${request.url}`);
	}
	if (typeof request.text === "string" && request.text.trim()) {
		lines.push(...request.text.split(/\r?\n/));
	}
	return renderPdf(lines);
};

type Preview = {
	createdBy: string;
	request: Record<string, unknown>;
	status: "SUCCEEDED" | "FAILED" | "CANCELED";
	duration: { start: string; end: string };
	bytes?: number[];
	error?: {
		errorCode: string;
		errorName: string;
		errorInstanceId: string;
	};
};

const { map: previews, save } = await persistentMap<string, Preview>(
	"resource-renderer",
	"previews",
);

const ownedPreview = (rid: string) => {
	const preview = previews.get(rid);
	const user = currentUser();
	return preview && (user.isAdmin || preview.createdBy === user.id) ? preview : undefined;
};

export const submitPreview = (
	request: Record<string, unknown>,
	resourceName?: string,
	prebuilt?: Uint8Array,
) => {
	const rid = `ri.resource-renderer.main.preview.${crypto.randomUUID()}`;
	const timestamp = new Date().toISOString();
	previews.set(rid, {
		createdBy: me.id,
		request,
		status: "SUCCEEDED",
		duration: { start: timestamp, end: timestamp },
		bytes: prebuilt ? [...prebuilt] : buildPreviewBytes(rid, request, resourceName),
	});
	return rid;
};

export default {
	name: "resource-renderer",
	prefix,
	async handle(ctx: Ctx) {
		const path = ctx.path.slice(prefix.length);
		if (ctx.method === "POST" && path === "/render/submit") {
			const request = await ctx.body();
			if (!request || typeof request !== "object" || Array.isArray(request)) {
				return json(
					{
						errorCode: "INVALID_ARGUMENT",
						errorName: "WebpageRenderer:InvalidRenderRequest",
					},
					{ status: 400 },
				);
			}
			const resource =
				typeof request.resourceRid === "string"
					? byRid(request.resourceRid)
					: undefined;
			if (typeof request.resourceRid === "string" && !resource) {
				return json(
					{
						errorCode: "NOT_FOUND",
						errorName: "WebpageRenderer:ResourceNotFound",
					},
					{ status: 404 },
				);
			}
			const rid = `ri.resource-renderer.main.preview.${crypto.randomUUID()}`;
			const timestamp = new Date().toISOString();
			previews.set(rid, {
				createdBy: me.id,
				request,
				status: "SUCCEEDED",
				duration: { start: timestamp, end: timestamp },
				bytes: [...buildPreviewBytes(rid, request, resource?.name)],
			});
			save();
			return json(rid);
		}
		const reportMatch = path.match(/^\/(v2\/)?report\/([^/]+)$/);
		if (ctx.method === "POST" && reportMatch) {
			const isV2 = reportMatch[1] === "v2/";
			const resourceRid = decodeURIComponent(reportMatch[2]);
			const request = await ctx.body();
			const resource = byRid(resourceRid);
			
			const rid = `ri.resource-renderer.main.preview.${crypto.randomUUID()}`;
			const timestamp = new Date().toISOString();
			previews.set(rid, {
				createdBy: me.id,
				request: request as Record<string, unknown>,
				status: "SUCCEEDED",
				duration: { start: timestamp, end: timestamp },
				bytes: [...buildPreviewBytes(rid, request as Record<string, unknown>, resource?.name)],
			});
			save();

			if (isV2) {
				return json({
					type: "renderStarted",
					renderStarted: { previewRid: rid }
				});
			}
			return json(rid);
		}

		const legacyMatch = path.match(/^\/([^/]+)\/(metadata|stream|status|cancel|force-finish)$/);
		if (legacyMatch && !path.startsWith('/render/')) {
			const rid = decodeURIComponent(legacyMatch[1]);
			const action = legacyMatch[2];
			const preview = ownedPreview(rid);

			if (!preview) {
				return conjureErrorResponse("NOT_FOUND");
			}

			if (action === "metadata" && ctx.method === "GET") {
				return json({
					pageCount: 1,
					title: preview.request.title || "Preview",
				});
			}

			if (action === "stream" && ctx.method === "GET") {
				if (preview.bytes) {
					return new Response(Buffer.from(preview.bytes), {
						status: 200,
						headers: {
							"content-type": "application/octet-stream",
							"content-length": String(preview.bytes.length),
						},
					});
				}
				return conjureErrorResponse("CONFLICT");
			}

			if (action === "status" && ctx.method === "GET") {
				return json({
					status: preview.status,
					duration: preview.duration,
					...(preview.error ? { error: preview.error } : {}),
				});
			}

			if ((action === "cancel" || action === "force-finish") && ctx.method === "POST") {
				preview.status = action === "cancel" ? "CANCELED" : "SUCCEEDED";
				preview.duration.end = new Date().toISOString();
				if (action === "cancel") {
					delete preview.bytes;
					delete preview.error;
				}
				save();
				return new Response(null, { status: 204 });
			}
		}

		const match = path.match(/^\/render\/([^/]+)\/(status|download|cancel)$/);
		if (!match) return undefined;
		const action = match[2];
		if (ctx.method !== (action === "cancel" ? "PUT" : "GET")) {
			return undefined;
		}
		const preview = ownedPreview(decodeURIComponent(match[1]));
		if (!preview) {
			return json(
				{
					errorCode: "NOT_FOUND",
					errorName: "WebpageRenderer:PreviewNotFound",
				},
				{ status: 404 },
			);
		}
		if (action === "cancel") {
			preview.status = "CANCELED";
			preview.duration.end = new Date().toISOString();
			delete preview.bytes;
			delete preview.error;
			save();
			return new Response(null, { status: 204 });
		}
		if (action === "status") {
			return json({
				status: preview.status,
				duration: preview.duration,
				...(preview.error ? { error: preview.error } : {}),
			});
		}
		if (preview.status === "SUCCEEDED" && preview.bytes) {
			return new Response(Buffer.from(preview.bytes), {
				status: 200,
				headers: {
					"content-type": "application/octet-stream",
					"content-length": String(preview.bytes.length),
				},
			});
		}
		return json(
			{
				errorCode: "CONFLICT",
				errorName: "WebpageRenderer:PreviewNotReady",
			},
			{ status: 409 },
		);
	},
} satisfies Service;
