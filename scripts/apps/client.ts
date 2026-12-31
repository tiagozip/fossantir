import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

export type Config = { url: string; token: string; ontology: string };

export const configFromEnv = (): Config => ({
	url: (process.env.FOSSANTIR_URL ?? "http://localhost:5173").replace(/\/+$/, ""),
	token: process.env.FOSSANTIR_TOKEN ?? "",
	ontology: process.env.FOSSANTIR_ONTOLOGY ?? "fossantir",
});

export const call = async (
	config: Config,
	method: string,
	path: string,
	body?: unknown,
) => {
	const response = await fetch(`${config.url}${path}`, {
		method,
		headers: {
			authorization: `Bearer ${config.token}`,
			...(body === undefined ? {} : { "content-type": "application/json" }),
		},
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	const text = await response.text();
	const parsed = (() => {
		try {
			return JSON.parse(text);
		} catch {
			return text;
		}
	})();
	if (!response.ok)
		throw new Error(
			`${method} ${path} failed with ${response.status}: ${typeof parsed === "string" ? parsed.slice(0, 500) : JSON.stringify(parsed)}`,
		);
	return parsed;
};

const walk = (dir: string): string[] =>
	readdirSync(dir).flatMap((entry) => {
		const full = join(dir, entry);
		return statSync(full).isDirectory() ? walk(full) : [full];
	});

export const deployDir = async (config: Config, name: string, dir: string) => {
	const files = walk(dir).map((file) => ({
		path: relative(dir, file).split("\\").join("/"),
		contentBase64: readFileSync(file).toString("base64"),
	}));
	const result = await call(
		config,
		"PUT",
		`/fossantir/apps/api/${encodeURIComponent(name)}`,
		{ files },
	);
	return { ...result, url: `${config.url}${result.url}` };
};
