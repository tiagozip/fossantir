export type ChunkFetchConfig = {
	host: string;
	origin: string;
	tokenPath: string;
};

export type ChunkFetchSetup =
	| { enabled: true; config: ChunkFetchConfig }
	| { enabled: false; reason: string; configured: boolean };

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const SAFE_TOKEN_PATH = /^[A-Za-z0-9._/~-]+$/;
const SAFE_HOST = /^[A-Za-z0-9._@:-]+$/;

export const isLoopbackHost = (host: string | null | undefined) => {
	if (!host) return false;
	const name = host.startsWith("[")
		? host.slice(0, host.indexOf("]") + 1)
		: host.split(":")[0];
	return LOOPBACK.has(name.toLowerCase());
};

const publicUrlReason = (value: string | undefined) => {
	if (!value) return undefined;
	const host = (() => {
		try {
			return new URL(value).host;
		} catch {
			return "";
		}
	})();
	if (isLoopbackHost(host)) return undefined;
	return `FOSSANTIR_PUBLIC_URL is ${value}, which is not a loopback address`;
};

export const chunkFetchSetup = (
	env: Record<string, string | undefined> = process.env,
): ChunkFetchSetup => {
	const host = env.FOSSANTIR_FETCH_HOST;
	const origin = env.FOSSANTIR_FETCH_ORIGIN;
	const tokenPath = env.FOSSANTIR_FETCH_TOKEN_PATH;
	if (!host || !origin || !tokenPath)
		return { enabled: false, reason: "not configured", configured: false };
	const refuse = (reason: string): ChunkFetchSetup => ({
		enabled: false,
		reason,
		configured: true,
	});
	const publicReason = publicUrlReason(env.FOSSANTIR_PUBLIC_URL);
	if (publicReason) return refuse(publicReason);
	if (env.FOSSANTIR_TRUST_PROXY === "1")
		return refuse("FOSSANTIR_TRUST_PROXY=1 means the server sits behind a proxy");
	if (!SAFE_HOST.test(host) || host.startsWith("-"))
		return refuse("FOSSANTIR_FETCH_HOST is not a plain ssh host");
	if (!SAFE_TOKEN_PATH.test(tokenPath))
		return refuse("FOSSANTIR_FETCH_TOKEN_PATH has characters other than letters, digits and ._/~-");
	if (!/^https:\/\/[A-Za-z0-9.-]+(:\d+)?$/.test(origin))
		return refuse("FOSSANTIR_FETCH_ORIGIN must be an https origin with no path");
	return { enabled: true, config: { host, origin, tokenPath } };
};

const LOOPBACK_ADDRESSES = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

export type PeerLookup = {
	requestIP: (req: Request) => { address: string } | null;
};

export const requestIsLocal = (req: Request, peer?: PeerLookup) => {
	const address = peer?.requestIP(req)?.address;
	if (!address || !LOOPBACK_ADDRESSES.has(address)) return false;
	for (const name of [
		"x-forwarded-for",
		"x-forwarded-host",
		"x-forwarded-proto",
		"forwarded",
		"x-real-ip",
	])
		if (req.headers.get(name)) return false;
	return isLoopbackHost(req.headers.get("host") ?? new URL(req.url).host);
};

export const chunkFetchFor = (
	setup: ChunkFetchSetup,
	req: Request,
	peer?: PeerLookup,
) => (setup.enabled && requestIsLocal(req, peer) ? setup.config : undefined);
