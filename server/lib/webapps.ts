import { join } from "node:path";

const WEB = join(import.meta.dir, "..", "..", "web");

export const webApps = ["connections", "access", "ai-models", "product", "documentation"] as const;
export type WebApp = (typeof webApps)[number];

export const isWebApp = (name: string): name is WebApp =>
	(webApps as readonly string[]).includes(name);

type Bundle = { js: string; css: string };

const built = new Map<string, Promise<Bundle>>();

const build = async (name: string) => {
	const result = await Bun.build({
		entrypoints: [join(WEB, `${name}.tsx`)],
		target: "browser",
		format: "iife",
		minify: true,
		define: { "process.env.NODE_ENV": '"production"' },
	});
	if (!result.success)
		throw new Error(result.logs.map((l) => l.message).join("\n"));
	const js = result.outputs.find((o) => o.path.endsWith(".js"));
	const css = result.outputs.find((o) => o.path.endsWith(".css"));
	const own = (await css?.text()) ?? "";
	if (name !== "login") return { js: (await js?.text()) ?? "", css: own };
	const blueprint = await Bun.file(
		join(
			import.meta.dir,
			"..",
			"..",
			"node_modules",
			"@blueprintjs",
			"core",
			"lib",
			"css",
			"blueprint.css",
		),
	).text();
	return {
		js: (await js?.text()) ?? "",
		css: `${blueprint.replace(/\/\*[\s\S]*?\*\//g, "")}\n${own}`,
	};
};

export const bundleOf = (name: string) => {
	const cached = built.get(name);
	if (cached) return cached;
	const pending = build(name);
	pending.catch(() => built.delete(name));
	built.set(name, pending);
	return pending;
};

export const webAppScript = async (name: WebApp) => (await bundleOf(name)).js;
