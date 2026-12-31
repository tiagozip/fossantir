import { kvGet } from "../db";
import { enrollmentRid } from "./workspace-settings-store";

const publicApi = /^\/api\/v[12]\/|^\/multipass\/api\/oauth2\/(token|revoke_token)$/;

const allowedOrigins = () =>
	new Set(
		(process.env.FOSSANTIR_CORS_ORIGINS ?? "")
			.split(",")
			.map((origin) => origin.trim().replace(/\/+$/, ""))
			.filter(Boolean),
	);

export const corsOrigin = (req: Request, path: string) => {
	const origin = req.headers.get("origin");
	if (!origin || !publicApi.test(path)) return undefined;
	return allowedOrigins().has(origin) ? origin : undefined;
};

export const configuredCorsOrigin = async (req: Request, path: string) => {
	const environment = corsOrigin(req, path);
	if (environment) return environment;
	const origin = req.headers.get("origin");
	if (!origin || !publicApi.test(path)) return undefined;
	const settings = await kvGet<Record<string, { allowedOrigins?: string[] }>>("cors-configurations", enrollmentRid);
	const domain = new URL(req.url).hostname;
	return settings?.[domain]?.allowedOrigins?.includes(origin) ? origin : undefined;
};

export const corsPreflight = (origin: string) =>
	new Response(null, {
		status: 204,
		headers: {
			"access-control-allow-origin": origin,
			"access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
			"access-control-allow-headers":
				"authorization, content-type, fetch-user-agent, x-osdk-request-context",
			"access-control-max-age": "600",
			vary: "origin",
		},
	});

export const withCors = (response: Response, origin: string) => {
	const copy = new Response(response.body, response);
	copy.headers.set("access-control-allow-origin", origin);
	copy.headers.append("vary", "origin");
	return copy;
};
