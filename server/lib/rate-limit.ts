import { json } from "../router";
import { currentUser } from "./current-user";

export type RateLimitBucket = "data" | "llm" | "pgWrite" | "external" | "auth" | "mcp" | "read" | "public" | "share";

type BucketConfig = {
	limit: number;
	windowMs: number;
};

type WindowEntry = {
	timestamps: number[];
};

const envPositiveInt = (name: string, fallback: number) => {
	const raw = Number(process.env[name]);
	return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : fallback;
};

const overrides = new Map<RateLimitBucket, Partial<BucketConfig>>();
const windows = new Map<string, WindowEntry>();

export const bucketConfig = (bucket: RateLimitBucket): BucketConfig => {
	const custom = overrides.get(bucket);
	const defaults: Record<RateLimitBucket, BucketConfig> = {
		data: {
			limit: envPositiveInt("FOSSANTIR_RATE_LIMIT_DATA_RPM", 120),
			windowMs: envPositiveInt("FOSSANTIR_RATE_LIMIT_DATA_WINDOW_MS", 60_000),
		},
		llm: {
			limit: envPositiveInt("FOSSANTIR_RATE_LIMIT_LLM_RPM", 60),
			windowMs: envPositiveInt("FOSSANTIR_RATE_LIMIT_LLM_WINDOW_MS", 60_000),
		},
		pgWrite: {
			limit: envPositiveInt("FOSSANTIR_RATE_LIMIT_PG_WRITE_RPM", 600),
			windowMs: envPositiveInt(
				"FOSSANTIR_RATE_LIMIT_PG_WRITE_WINDOW_MS",
				60_000,
			),
		},
		external: {
			limit: envPositiveInt("FOSSANTIR_RATE_LIMIT_EXTERNAL_RPM", 300),
			windowMs: envPositiveInt(
				"FOSSANTIR_RATE_LIMIT_EXTERNAL_WINDOW_MS",
				60_000,
			),
		},
		auth: {
			limit: envPositiveInt("FOSSANTIR_RATE_LIMIT_AUTH_RPM", 60),
			windowMs: envPositiveInt("FOSSANTIR_RATE_LIMIT_AUTH_WINDOW_MS", 60_000),
		},
		read: {
			limit: envPositiveInt("FOSSANTIR_RATE_LIMIT_READ_RPM", 6000),
			windowMs: envPositiveInt("FOSSANTIR_RATE_LIMIT_READ_WINDOW_MS", 60_000),
		},
		public: {
			limit: envPositiveInt("FOSSANTIR_RATE_LIMIT_PUBLIC_RPM", 1200),
			windowMs: envPositiveInt("FOSSANTIR_RATE_LIMIT_PUBLIC_WINDOW_MS", 60_000),
		},
		share: {
			limit: envPositiveInt("FOSSANTIR_RATE_LIMIT_SHARE_RPM", 120),
			windowMs: envPositiveInt("FOSSANTIR_RATE_LIMIT_SHARE_WINDOW_MS", 60_000),
		},
		mcp: {
			limit: envPositiveInt("FOSSANTIR_RATE_LIMIT_MCP_RPM", 120),
			windowMs: envPositiveInt("FOSSANTIR_RATE_LIMIT_MCP_WINDOW_MS", 60_000),
		},
	};
	return {
		limit: custom?.limit ?? defaults[bucket].limit,
		windowMs: custom?.windowMs ?? defaults[bucket].windowMs,
	};
};

export const setRateLimitOverride = (
	bucket: RateLimitBucket,
	config: Partial<BucketConfig> | null,
) => {
	if (!config) overrides.delete(bucket);
	else overrides.set(bucket, config);
};

export const resetRateLimits = () => {
	windows.clear();
	overrides.clear();
};

export const rateLimitSubject = (req?: Request, explicitSubject?: string) => {
	if (explicitSubject) return explicitSubject;
	const userId = currentUser().id;
	if (userId) return `user:${userId}`;
	const forwarded = req?.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
	return `ip:${forwarded || "local"}`;
};

export type RateLimitDecision = {
	allowed: boolean;
	limit: number;
	remaining: number;
	resetMs: number;
	retryAfterSeconds: number;
};

export const consumeRateLimit = (
	bucket: RateLimitBucket,
	subject = rateLimitSubject(),
	cost = 1,
): RateLimitDecision => {
	const { limit, windowMs } = bucketConfig(bucket);
	const now = Date.now();
	const cutoff = now - windowMs;
	const key = `${bucket}:${subject}`;
	if (windows.size > 20_000)
		for (const [name, stale] of windows)
			if ((stale.timestamps.at(-1) ?? 0) <= now - 3_600_000) windows.delete(name);
	const entry = windows.get(key) ?? { timestamps: [] };
	entry.timestamps = entry.timestamps.filter((ts) => ts > cutoff);
	if (entry.timestamps.length + cost > limit) {
		windows.set(key, entry);
		const oldest = entry.timestamps[0] ?? now;
		const resetMs = Math.max(1, oldest + windowMs - now);
		return {
			allowed: false,
			limit,
			remaining: 0,
			resetMs,
			retryAfterSeconds: Math.max(1, Math.ceil(resetMs / 1000)),
		};
	}
	for (let i = 0; i < cost; i++) entry.timestamps.push(now);
	windows.set(key, entry);
	const oldest = entry.timestamps[0] ?? now;
	const resetMs = Math.max(1, oldest + windowMs - now);
	return {
		allowed: true,
		limit,
		remaining: Math.max(0, limit - entry.timestamps.length),
		resetMs,
		retryAfterSeconds: Math.max(1, Math.ceil(resetMs / 1000)),
	};
};

export const rateLimitResponse = (
	decision: RateLimitDecision,
	message = "rate limit exceeded",
) =>
	json(
		{
			error: message,
			errorCode: "TOO_MANY_REQUESTS",
			errorName: "Default:RateLimitExceeded",
			retryAfterSeconds: decision.retryAfterSeconds,
		},
		{
			status: 429,
			headers: {
				"retry-after": String(decision.retryAfterSeconds),
				"x-ratelimit-limit": String(decision.limit),
				"x-ratelimit-remaining": String(decision.remaining),
			},
		},
	);

export const checkRateLimit = (
	bucket: RateLimitBucket,
	req?: Request,
	message?: string,
): Response | undefined => {
	const decision = consumeRateLimit(bucket, rateLimitSubject(req));
	if (!decision.allowed) return rateLimitResponse(decision, message);
	return undefined;
};
