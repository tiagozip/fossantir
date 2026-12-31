import { existsSync } from "node:fs";
import { join } from "node:path";
import { registerTaskingSeed } from "../lib/tasking-seed";
import type { Service } from "../router";

const root = join(import.meta.dir, "..", "..", "examples", "apps");
const seeds: Record<string, () => unknown> = { tasking: registerTaskingSeed };
const types: Record<string, string> = {
	html: "text/html; charset=utf-8",
	js: "text/javascript; charset=utf-8",
	css: "text/css; charset=utf-8",
};
const route = /^\/example-apps\/([a-z0-9-]+)(?:\/([a-z0-9-]+\.(html|js|css))?)?$/;

export const exampleAppsService: Service = {
	name: "example-apps",
	prefix: "/example-apps",
	async handle({ path, method }) {
		if (method !== "GET") return undefined;
		const match = route.exec(path);
		if (!match) return undefined;
		const [, app, file = "index.html"] = match;
		if (!match[2] && !path.endsWith("/"))
			return new Response(null, { status: 302, headers: { location: `${path}/` } });
		const target = join(root, app, file);
		if (!existsSync(target)) return undefined;
		seeds[app]?.();
		return new Response(Bun.file(target), {
			headers: { "content-type": types[file.split(".").pop() ?? "html"] },
		});
	},
};
