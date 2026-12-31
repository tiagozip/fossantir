import { conjureErrorResponse } from "../lib/conjure";
import { kvGet, kvSet, pg } from "../db";
import { authorize, requireWrite } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { byRid, me, now, resources } from "../lib/store";
import { json, type Service } from "../router";

type Blob = { bytes: Uint8Array; mimeType: string };

const blobs = new Map<string, Blob>();

const saltNamespace = "blobster-salt";
const attachmentNamespace = "blobster-attachments";

const attachmentReadable = async (rid: string) => {
	const metadata = await kvGet<{ owner: string; parentRids: string[] }>(attachmentNamespace, rid);
	if (!metadata) return true;
	if (metadata.owner === currentUser().id) return true;
	for (const parent of metadata.parentRids) if (byRid(parent) && (await authorize(parent)).allowed) return true;
	return false;
};

const ridInUse = async (rid: string) =>
	!!(await kvGet(attachmentNamespace, rid)) || !!(await getBlob(rid)) || !!(await kvGet(saltNamespace, rid));

const storeSaltPayload = async (
	rid: string,
	req: Request,
	url: URL,
	body: () => Promise<unknown>,
) => {
	const mediaType =
		url.searchParams.get("mediaType") ??
		req.headers.get("content-type") ??
		"application/octet-stream";
	if (mediaType.includes("json")) {
		await kvSet(saltNamespace, rid, (await body()) ?? {});
		blobs.delete(rid);
		await pg`delete from kv where namespace = 'blobster' and key = ${rid}`;
		return;
	}
	await putBlob(rid, new Uint8Array(await req.arrayBuffer()), mediaType);
	await pg`delete from kv where namespace = ${saltNamespace} and key = ${rid}`;
};

const saltResource = async (url: URL, source?: string) => {
	const rid = url.searchParams.get("rid");
	const parent = url.searchParams.get("parent");
	const filename = url.searchParams.get("filename");
	if (!rid || !parent || !filename) return undefined;
	if (!byRid(parent) || byRid(rid) || (await ridInUse(rid))) return undefined;
	const stamp = now();
	resources.push({
		rid,
		name: filename,
		type: "blacksmith-document",
		parent,
		createdBy: me.id,
		createdAt: stamp,
		updatedAt: stamp,
	});
	return { rid, source };
};

const extensionTypes: Record<string, string> = {
	pdf: "pdf",
	png: "image",
	jpg: "image",
	jpeg: "image",
	gif: "image",
	svg: "image",
	webp: "image",
	bmp: "image",
	mp4: "video",
	webm: "video",
	mov: "video",
	mp3: "audio",
	wav: "audio",
	ogg: "audio",
	htm: "html",
	html: "html",
	md: "document",
	rtf: "document",
	txt: "log",
	log: "log",
	csv: "log",
	json: "code",
	yaml: "code",
	yml: "code",
	js: "code",
	ts: "code",
	py: "code",
	java: "code",
	xml: "code",
};

const fileType = (filename: string) =>
	extensionTypes[filename.split(".").pop()?.toLowerCase() ?? ""] ?? "file";

const createFile = async (url: URL, req: Request) => {
	const parent = url.searchParams.get("parent");
	const filename = url.searchParams.get("filename");
	if (!parent || !filename || !byRid(parent)) return saltInvalid();
	await requireWrite(parent);
	const rid = `ri.blobster.main.${fileType(filename)}.${crypto.randomUUID()}`;
	await putBlob(
		rid,
		new Uint8Array(await req.arrayBuffer()),
		req.headers.get("content-type") ?? "application/octet-stream",
	);
	const stamp = now();
	resources.push({
		rid,
		name: filename,
		type: "blobster-file",
		parent,
		createdBy: me.id,
		createdAt: stamp,
		updatedAt: stamp,
	});
	return json({ rid, name: filename, parentRid: parent });
};

const saltInvalid = () =>
	json(
		{
			errorCode: "INVALID_ARGUMENT",
			errorName: "Blobster:InvalidSaltRequest",
			parameters: {},
		},
		{ status: 400 },
	);

const handleSalt = async (
	rest: string,
	method: string,
	url: URL,
	req: Request,
	body: () => Promise<unknown>,
) => {
	if (method === "POST" && rest === "/salt" && !url.searchParams.has("rid"))
		return createFile(url, req);
	if (method === "POST" && ["/salt", "/salt/autosave"].includes(rest)) {
		const created = await saltResource(url);
		if (!created) return saltInvalid();
		await storeSaltPayload(created.rid, req, url, body);
		return json({ rid: created.rid });
	}
	if (method === "POST" && rest === "/salt/duplicate") {
		const source = url.searchParams.get("source");
		const readable = !source || (await attachmentReadable(source));
		const original = source && readable ? await kvGet<object>(saltNamespace, source) : undefined;
		const originalBlob = source && readable ? await getBlob(source) : undefined;
		if (!original && !originalBlob) return conjureErrorResponse("NOT_FOUND");
		const created = await saltResource(url, source ?? undefined);
		if (!created) return saltInvalid();
		if (originalBlob) await putBlob(created.rid, originalBlob.bytes, originalBlob.mimeType);
		else await kvSet(saltNamespace, created.rid, original);
		return json({ rid: created.rid });
	}
	const match = rest.match(/^\/salt\/([^/]+)(\/token|\/metadata)?$/);
	if (!match) return undefined;
	const rid = match[1];
	if (method === "PUT" && !match[2]) {
		const resource = byRid(rid);
		if (
			!resource ||
			(resource.type !== "blacksmith-document" &&
				resource.type !== "blobster-file")
		)
			return conjureErrorResponse("NOT_FOUND");
		await storeSaltPayload(rid, req, url, body);
		resource.updatedAt = now();
		return json({ rid });
	}
	if (method === "GET" && match[2] && !(await attachmentReadable(rid))) return conjureErrorResponse("NOT_FOUND");
	if (method === "GET" && match[2] === "/metadata") {
		const resource = byRid(rid);
		const blob = await getBlob(rid);
		const salt = await kvGet<object>(saltNamespace, rid);
		if (!blob && !salt) return conjureErrorResponse("NOT_FOUND");
		return json({
			rid,
			filename: resource?.name ?? rid,
			parent: resource?.parent ?? null,
			mediaType: blob?.mimeType ?? "application/octet-stream",
			size: blob?.bytes.byteLength ?? Buffer.byteLength(JSON.stringify(salt)),
		});
	}
	if (method === "GET" && match[2]) {
		const blob = await getBlob(rid);
		if (!blob) {
			const value = await kvGet<object>(saltNamespace, rid);
			if (value) return json(value);
		}
		return blob
			? new Response(blob.bytes, {
					headers: { "content-type": "application/octet-stream" },
				})
			: conjureErrorResponse("NOT_FOUND");
	}
	return undefined;
};

export const putBlob = async (
	rid: string,
	bytes: Uint8Array,
	mimeType: string,
) => {
	blobs.set(rid, { bytes, mimeType });
	await kvSet("blobster", rid, {
		mimeType,
		base64: Buffer.from(bytes).toString("base64"),
	});
};

export const getBlob = async (rid: string) => {
	const cached = blobs.get(rid);
	if (cached) return cached;
	const stored = await kvGet<{ mimeType: string; base64: string }>(
		"blobster",
		rid,
	);
	if (!stored) return undefined;
	const blob = {
		bytes: new Uint8Array(Buffer.from(stored.base64, "base64")),
		mimeType: stored.mimeType,
	};
	blobs.set(rid, blob);
	return blob;
};

const downloadSalt: Service["handle"] = async ({ path, method, url }) => {
	const match = path.match(/^\/(?:ai-fde|blobster)\/api\/salt\/([^/]+)$/);
	if (!match || method !== "GET") return undefined;
	const rid = match[1];
	if (!(await attachmentReadable(rid))) return conjureErrorResponse("NOT_FOUND");
	const stored = await kvGet<{ mimeType: string; base64: string }>(
		"blobster",
		rid,
	);
	const blob = stored
		? {
				bytes: new Uint8Array(Buffer.from(stored.base64, "base64")),
				mimeType: stored.mimeType,
			}
		: blobs.get(rid);
	if (!blob) return conjureErrorResponse("NOT_FOUND");
	const filename = encodeURIComponent(byRid(rid)?.name ?? rid).replace(/'/g, "%27");
	return new Response(blob.bytes, {
		headers: {
			"content-type": blob.mimeType,
			"content-disposition": `${url.searchParams.get("inline") === "true" ? "inline" : "attachment"}; filename*=UTF-8''${filename}`,
			"x-content-type-options": "nosniff",
			"content-security-policy": "default-src 'none'; sandbox",
		},
	});
};

export const blobsterCookieFiles: Service = {
	name: "blobster-cookie-files",
	prefix: "/ai-fde/api/salt",
	handle: downloadSalt,
};

const svc: Service = {
	name: "blobster",
	prefix: "/blobster/api",
	handle: async ({ req, url, path, method, body }) => {
		const rest = path.slice("/blobster/api".length);
		if (rest === "/ping" && method === "GET") {
			const [row] = await pg`select current_timestamp as checked_at`;
			return json({ checkedAt: row.checked_at });
		}

		const download = await downloadSalt({ req, url, path, method, body });
		if (download) return download;
		const salt = await handleSalt(rest, method, url, req, body);
		if (salt) return salt;

		if (rest === "/foundry" && method === "POST") {
			if (url.searchParams.has("parent")) return createFile(url, req);
			const rid = `ri.blobster.main.blob.${crypto.randomUUID()}`;
			blobs.set(rid, {
				bytes: new Uint8Array(await req.arrayBuffer()),
				mimeType: req.headers.get("content-type") ?? "application/octet-stream",
			});
			return json({ rid, name: url.searchParams.get("filename") ?? rid });
		}

		if (rest.startsWith("/salt/") || rest.startsWith("/foundry/")) {
			const blobRid = rest.split("/")[2] ?? "";
			const blob = (await attachmentReadable(blobRid)) ? await getBlob(blobRid) : undefined;
			if (!blob) return new Response(null, { status: 404 });
			return new Response(blob.bytes, {
				headers: {
					"content-type": blob.mimeType,
					"x-content-type-options": "nosniff",
					"content-security-policy": "default-src 'none'; sandbox",
				},
			});
		}

		return undefined;
	},
};

export default svc;
