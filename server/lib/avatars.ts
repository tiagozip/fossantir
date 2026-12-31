import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { migrate, pg } from "../db";

export const MAX_AVATAR_BYTES = 1024 * 1024;
const FETCH_TIMEOUT_MS = 5000;
const MAX_REDIRECTS = 3;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class AvatarError extends Error {}

const startsWith = (bytes: Uint8Array, signature: number[], offset = 0) =>
	signature.every((b, i) => bytes[offset + i] === b);

export const sniffImage = (bytes: Uint8Array) => {
	if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
	if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
	if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
	if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38]) && (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61) return "image/gif";
	return undefined;
};

const pngKeep = new Set(["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "cHRM", "sRGB", "iCCP", "acTL", "fcTL", "fdAT"]);

const stripPng = (bytes: Uint8Array) => {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const parts: Uint8Array[] = [bytes.subarray(0, 8)];
	let at = 8;
	while (at + 12 <= bytes.length) {
		const length = view.getUint32(at);
		const end = at + 12 + length;
		if (end > bytes.length) throw new AvatarError("the png is truncated");
		const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
		if (pngKeep.has(type)) parts.push(bytes.subarray(at, end));
		at = end;
		if (type === "IEND") break;
	}
	return Buffer.concat(parts);
};

const stripJpeg = (bytes: Uint8Array) => {
	const parts: Uint8Array[] = [bytes.subarray(0, 2)];
	let at = 2;
	while (at + 4 <= bytes.length) {
		if (bytes[at] !== 0xff) throw new AvatarError("the jpeg is malformed");
		const marker = bytes[at + 1];
		if (marker === 0xda) {
			parts.push(bytes.subarray(at));
			return Buffer.concat(parts);
		}
		const end = at + 2 + ((bytes[at + 2] << 8) | bytes[at + 3]);
		if (end > bytes.length) throw new AvatarError("the jpeg is truncated");
		const metadata = (marker >= 0xe1 && marker <= 0xef && marker !== 0xee) || marker === 0xfe;
		if (!metadata) parts.push(bytes.subarray(at, end));
		at = end;
	}
	throw new AvatarError("the jpeg has no image data");
};

export const normalizeImage = (input: Uint8Array) => {
	if (!input.length) throw new AvatarError("the image is empty");
	if (input.length > MAX_AVATAR_BYTES) throw new AvatarError("the image is larger than 1 MB");
	const contentType = sniffImage(input);
	if (!contentType) throw new AvatarError("only png, jpeg, webp and gif images are allowed");
	const image =
		contentType === "image/png" ? stripPng(input) : contentType === "image/jpeg" ? stripJpeg(input) : Buffer.from(input);
	return { image, contentType, hash: createHash("sha256").update(image).digest("hex") };
};

const versions = new Map<string, string>();

await migrate();
for (const row of (await pg`select user_id, hash from user_avatars where hash is not null`) as { user_id: string; hash: string }[])
	versions.set(row.user_id, row.hash);

export const avatarVersion = (userId: string) => versions.get(userId);

export const avatarUrl = (userId: string) => {
	const hash = versions.get(userId);
	return hash ? `/avatars/api/users/${userId}?v=${hash.slice(0, 16)}` : null;
};

export const saveAvatar = async (userId: string, input: Uint8Array) => {
	const { image, contentType, hash } = normalizeImage(input);
	await pg`insert into user_avatars (user_id, image, content_type, hash, updated_at)
		values (${userId}, ${image}, ${contentType}, ${hash}, now())
		on conflict (user_id) do update set image = excluded.image, content_type = excluded.content_type, hash = excluded.hash, updated_at = now()`;
	versions.set(userId, hash);
	return hash;
};

export const removeAvatar = async (userId: string) => {
	if (!UUID.test(userId)) return;
	await pg`update user_avatars set image = null, content_type = null, hash = null, updated_at = now() where user_id = ${userId}`;
	versions.delete(userId);
};

export const readAvatar = async (userId: string) => {
	if (!UUID.test(userId)) return undefined;
	const [row] = (await pg`select image, content_type, hash, updated_at from user_avatars where user_id = ${userId} and image is not null`) as {
		image: Uint8Array;
		content_type: string;
		hash: string;
		updated_at: Date;
	}[];
	return row;
};

export const serveAvatar = async (req: Request, userId: string) => {
	const row = await readAvatar(userId);
	if (!row) return new Response("no avatar", { status: 404, headers: { "cache-control": "private, no-cache" } });
	const etag = `"${row.hash}"`;
	const headers = {
		etag,
		"cache-control": "private, max-age=300, must-revalidate",
		"last-modified": new Date(row.updated_at).toUTCString(),
		"x-content-type-options": "nosniff",
		"content-security-policy": "default-src 'none'; sandbox",
	};
	const match = req.headers.get("if-none-match");
	if (match?.split(",").some((tag) => tag.trim().replace(/^W\//, "") === etag)) return new Response(null, { status: 304, headers });
	return new Response(row.image, { headers: { ...headers, "content-type": row.content_type } });
};

const v4Private = (ip: string) => {
	const [a, b] = ip.split(".").map(Number);
	return (
		a === 0 ||
		a === 10 ||
		a === 127 ||
		a >= 224 ||
		(a === 100 && b >= 64 && b <= 127) ||
		(a === 169 && b === 254) ||
		(a === 172 && b >= 16 && b <= 31) ||
		(a === 192 && b === 168) ||
		(a === 192 && b === 0) ||
		(a === 198 && (b === 18 || b === 19))
	);
};

export const isPrivateAddress = (raw: string) => {
	const ip = raw.replace(/^\[|\]$/g, "").toLowerCase();
	const family = isIP(ip);
	if (family === 4) return v4Private(ip);
	if (family !== 6) return true;
	const mapped = ip.match(/^(?:0*:)*:?ffff:(\d+\.\d+\.\d+\.\d+)$/)?.[1];
	if (mapped) return v4Private(mapped);
	if (ip === "::" || ip === "::1") return true;
	const first = Number.parseInt(ip.split(":")[0] || "0", 16);
	return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 || (first & 0xff00) === 0xff00;
};

export type FetchDeps = {
	fetch: (url: string, init: RequestInit) => Promise<Response>;
	resolve: (host: string) => Promise<string[]>;
};

const defaultDeps: FetchDeps = {
	fetch: (url, init) => fetch(url, init),
	resolve: async (host) => (await lookup(host, { all: true })).map((a) => a.address),
};

const checkTarget = async (raw: string, deps: FetchDeps) => {
	const url = new URL(raw);
	if (url.protocol !== "https:") throw new AvatarError("only https picture urls are fetched");
	if (url.username || url.password) throw new AvatarError("picture urls with credentials are refused");
	const host = url.hostname.replace(/^\[|\]$/g, "");
	const addresses = isIP(host) ? [host] : await deps.resolve(host);
	if (!addresses.length || addresses.some(isPrivateAddress)) throw new AvatarError(`${host} resolves to a private address`);
	return url;
};

const readCapped = async (response: Response) => {
	const declared = Number(response.headers.get("content-length"));
	if (declared > MAX_AVATAR_BYTES) throw new AvatarError("the picture is larger than 1 MB");
	const reader = response.body?.getReader();
	if (!reader) throw new AvatarError("the picture response has no body");
	const chunks: Uint8Array[] = [];
	let total = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		total += value.length;
		if (total > MAX_AVATAR_BYTES) {
			await reader.cancel();
			throw new AvatarError("the picture is larger than 1 MB");
		}
		chunks.push(value);
	}
	return new Uint8Array(Buffer.concat(chunks));
};

export const fetchPicture = async (raw: string, deps: FetchDeps = defaultDeps) => {
	const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
	let target = await checkTarget(raw, deps);
	for (let hop = 0; ; hop++) {
		const response = await deps.fetch(target.href, { redirect: "manual", signal, headers: { accept: "image/png, image/jpeg, image/webp, image/gif" } });
		if (response.status >= 300 && response.status < 400) {
			const location = response.headers.get("location");
			await response.body?.cancel();
			if (!location || hop >= MAX_REDIRECTS) throw new AvatarError("too many redirects");
			target = await checkTarget(new URL(location, target).href, deps);
			continue;
		}
		if (!response.ok) {
			await response.body?.cancel();
			throw new AvatarError(`the picture request returned ${response.status}`);
		}
		const declared = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ?? "";
		if (!["image/png", "image/jpeg", "image/webp", "image/gif"].includes(declared)) {
			await response.body?.cancel();
			throw new AvatarError(`the picture has content type ${declared || "none"}`);
		}
		const bytes = await readCapped(response);
		if (sniffImage(bytes) !== declared) throw new AvatarError("the picture bytes do not match its content type");
		return bytes;
	}
};

export const syncPictureClaim = async (userId: string, claim: unknown, deps: FetchDeps = defaultDeps) => {
	if (typeof claim !== "string" || !claim) return "skipped";
	const [row] = (await pg`select claim_url from user_avatars where user_id = ${userId}`) as { claim_url: string | null }[];
	if (row?.claim_url === claim) return "unchanged";
	try {
		const bytes = await fetchPicture(claim, deps);
		await saveAvatar(userId, bytes);
		await pg`update user_avatars set claim_url = ${claim} where user_id = ${userId}`;
		return "updated";
	} catch (e) {
		console.error(`[avatars] picture claim for ${userId}: ${(e as Error).message}`);
		return "failed";
	}
};
