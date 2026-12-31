const INLINE_SAFE = new Set([
	"image/png",
	"image/jpeg",
	"image/gif",
	"image/webp",
	"image/bmp",
	"image/avif",
	"audio/mpeg",
	"audio/mp4",
	"audio/ogg",
	"audio/wav",
	"video/mp4",
	"video/webm",
	"video/ogg",
	"application/pdf",
	"text/plain",
	"text/csv",
]);

const FALLBACK = "application/octet-stream";

export const userContentType = (value: unknown) => {
	const base = String(value ?? "")
		.split(";")[0]
		.trim()
		.toLowerCase();
	return INLINE_SAFE.has(base) ? base : FALLBACK;
};

export const inlineScriptJson = (value: unknown) =>
	JSON.stringify(value)
		.replaceAll("<", "\\u003c")
		.replaceAll(">", "\\u003e")
		.replaceAll("\u2028", "\\u2028")
		.replaceAll("\u2029", "\\u2029");

export const userContentHeaders = (
	mediaType: unknown,
	extra: Record<string, string> = {},
) => {
	const type = userContentType(mediaType);
	return {
		"content-type": type,
		"x-content-type-options": "nosniff",
		"content-security-policy": "default-src 'none'; sandbox",
		...(type === FALLBACK ? { "content-disposition": "attachment" } : {}),
		...extra,
	};
};
