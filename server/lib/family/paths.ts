import { existsSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { ConfigError } from "./core";

export const dataDir = (envName: string, fallback: string) =>
	resolve(process.env[envName] ?? join(import.meta.dir, "..", "..", "..", "data", fallback));

export const resolveInside = (
	baseDir: string,
	requested: string,
	label: string,
	mustExist = true,
) => {
	if (!requested) throw new ConfigError(`config.${label} is required`);
	if (requested.includes("\0")) throw new ConfigError(`config.${label} is invalid`);
	if (!existsSync(baseDir))
		throw new ConfigError(`the ${label} data directory does not exist`);
	const baseReal = realpathSync(baseDir);
	const inside = (path: string, allowBase: boolean) => {
		const rel = relative(baseReal, path);
		if (rel === "") return allowBase;
		return !rel.startsWith("..") && !isAbsolute(rel);
	};
	const target = resolve(baseReal, requested.replace(/^\/+/, ""));
	if (!inside(target, true))
		throw new ConfigError(`config.${label} must stay inside the data directory`);
	if (!existsSync(target)) {
		if (mustExist) throw new ConfigError(`${label} not found: ${requested}`);
		return target;
	}
	const real = realpathSync(target);
	if (!inside(real, true))
		throw new ConfigError(`config.${label} must stay inside the data directory`);
	return real;
};
