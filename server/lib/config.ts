import { accessSync, constants, existsSync, mkdirSync } from "fs";

type Env = Record<string, string | undefined>;

const present = (value: string | undefined) =>
	value !== undefined && value !== "";

const checkInt = (
	env: Env,
	name: string,
	min: number,
	max: number,
	problems: string[],
) => {
	if (!present(env[name])) return;
	const value = Number(env[name]);
	if (!Number.isInteger(value) || value < min || value > max)
		problems.push(`${name} must be an integer from ${min} to ${max}, got "${env[name]}"`);
};

const checkUrl = (
	env: Env,
	name: string,
	protocols: string[],
	problems: string[],
) => {
	if (!present(env[name])) return;
	try {
		const url = new URL(env[name] as string);
		if (!protocols.includes(url.protocol))
			problems.push(`${name} must start with ${protocols.join(" or ")}`);
	} catch {
		problems.push(`${name} is not a valid url`);
	}
};

const checkBool = (env: Env, name: string, problems: string[]) => {
	if (!present(env[name])) return;
	if (!["0", "1", "true", "false"].includes(env[name] as string))
		problems.push(`${name} must be 0, 1, true or false, got "${env[name]}"`);
};

export const validateConfig = (env: Env = process.env) => {
	const problems: string[] = [];
	checkInt(env, "PORT", 0, 65535, problems);
	checkUrl(env, "FOSSANTIR_PG", ["postgres:", "postgresql:"], problems);
	checkInt(env, "FOSSANTIR_PG_MAX", 1, 200, problems);
	checkInt(env, "FOSSANTIR_PG_IDLE_TIMEOUT", 0, 86_400, problems);
	checkInt(env, "FOSSANTIR_PG_CONNECT_TIMEOUT", 1, 300, problems);
	checkInt(env, "FOSSANTIR_PG_MAX_LIFETIME", 0, 86_400, problems);
	checkInt(env, "FOSSANTIR_SESSION_HOURS", 1, 24 * 365, problems);
	checkInt(env, "FOSSANTIR_MAX_JSON_BODY_BYTES", 1024, 256 * 1024 * 1024, problems);
	checkInt(env, "FOSSANTIR_MAX_UPLOAD_BYTES", 1024, 4 * 1024 * 1024 * 1024, problems);
	checkInt(env, "FOSSANTIR_SHUTDOWN_GRACE_MS", 0, 600_000, problems);
	checkInt(env, "FOSSANTIR_RATE_LIMIT_READ_RPM", 1, 1_000_000, problems);
	checkInt(env, "FOSSANTIR_RATE_LIMIT_PUBLIC_RPM", 1, 1_000_000, problems);
	for (const bucket of ["DATA", "LLM", "PG_WRITE", "EXTERNAL", "AUTH", "MCP"]) {
		checkInt(env, `FOSSANTIR_RATE_LIMIT_${bucket}_RPM`, 1, 1_000_000, problems);
		checkInt(env, `FOSSANTIR_RATE_LIMIT_${bucket}_WINDOW_MS`, 1, 86_400_000, problems);
	}
	checkUrl(env, "FOSSANTIR_PUBLIC_URL", ["http:", "https:"], problems);
	checkBool(env, "FOSSANTIR_TRUST_PROXY", problems);
	if (present(env.FOSSANTIR_LOG_FORMAT) && !["json", "text"].includes(env.FOSSANTIR_LOG_FORMAT as string))
		problems.push(`FOSSANTIR_LOG_FORMAT must be json or text, got "${env.FOSSANTIR_LOG_FORMAT}"`);
	if (present(env.FOSSANTIR_METRICS_TOKEN) && (env.FOSSANTIR_METRICS_TOKEN as string).length < 16)
		problems.push("FOSSANTIR_METRICS_TOKEN must be at least 16 characters");
	const production = env.NODE_ENV === "production";
	if (production && !(env.FOSSANTIR_PUBLIC_URL ?? "").startsWith("https:"))
		problems.push("FOSSANTIR_PUBLIC_URL must be an https url when NODE_ENV is production");
	const dataDir = env.FOSSANTIR_DATA_DIR;
	if (present(dataDir)) {
		try {
			if (!existsSync(dataDir as string)) mkdirSync(dataDir as string, { recursive: true });
			accessSync(dataDir as string, constants.W_OK);
		} catch {
			problems.push(`FOSSANTIR_DATA_DIR ${dataDir} is not writable`);
		}
	}
	return problems;
};

export const assertConfig = (env: Env = process.env) => {
	const problems = validateConfig(env);
	if (!problems.length) return;
	console.error(
		`invalid configuration, ${problems.length} problem${problems.length === 1 ? "" : "s"}:\n${problems.map((problem) => `  ${problem}`).join("\n")}`,
	);
	process.exit(1);
};
