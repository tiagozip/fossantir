import { publicOrigin } from "./auth";

export const isCrossSite = (req: Request) => {
	if (req.headers.has("authorization")) return false;
	const origin = req.headers.get("origin");
	if (!origin) return req.headers.get("sec-fetch-site") === "cross-site";
	return origin !== publicOrigin(req) && origin !== new URL(req.url).origin;
};

export const refuseCrossSite = (req: Request) =>
	isCrossSite(req)
		? new Response(
				JSON.stringify({
					errorCode: "PERMISSION_DENIED",
					errorName: "Default:PermissionDenied",
					parameters: { reason: "cross-site request refused" },
				}),
				{ status: 403, headers: { "content-type": "application/json; charset=utf-8" } },
			)
		: undefined;
