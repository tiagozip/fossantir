import { gothamIcon, gothamSettings, saveGothamSettings } from "../lib/gotham-apps";
import { productTraits } from "../lib/product-flavor";
import { gothamAppFor } from "../../web/gotham/paths";
import { registerTaskingSeed } from "../lib/tasking-seed";
import { demoData } from "../lib/demo-data";
import { currentUser } from "../lib/current-user";
import { gothamApi } from "../lib/gotham-store";
import { publicFontHashes, publicLinksApi } from "../lib/public-links";
import { publicLinksEnabled } from "../lib/public-link-settings";
import { logoSvg, readSettings } from "./fossantir-settings";
import { join } from "node:path";
import { json, type Service } from "../router";

const WEB = join(import.meta.dir, "..", "..", "web", "gotham");
const BLUEPRINT = join(import.meta.dir, "..", "..", "node_modules", "@blueprintjs");
const MAPLIBRE = join(import.meta.dir, "..", "..", "node_modules", "maplibre-gl", "dist");


let bundle: Promise<{ js: string; css: string }> | undefined;

const build = async () => {
	const result = await Bun.build({
		entrypoints: [join(WEB, "main.tsx")],
		target: "browser",
		format: "iife",
		minify: true,
		define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" },
	});
	if (!result.success) throw new Error(result.logs.map((l) => l.message).join("\n"));
	const js = await result.outputs.find((o) => o.path.endsWith(".js"))?.text();
	const own = (await result.outputs.find((o) => o.path.endsWith(".css"))?.text()) ?? "";
	const core = await Bun.file(join(BLUEPRINT, "core", "lib", "css", "blueprint.css")).text();
	const maplibre = await Bun.file(join(MAPLIBRE, "maplibre-gl.css")).text();
	const select = await Bun.file(join(BLUEPRINT, "select", "lib", "css", "blueprint-select.css")).text();
	return { js: js ?? "", css: `${core}\n${select}\n${maplibre}\n${own}` };
};

const workers = new Map<string, Promise<string>>();

const buildWorker = async (entry: string) => {
	const result = await Bun.build({ entrypoints: [join(WEB, entry)], target: "browser", format: "iife", minify: true });
	if (!result.success) throw new Error(result.logs.map((l) => l.message).join("\n"));
	return (await result.outputs[0]?.text()) ?? "";
};

const workerJs = (entry: string) => {
	if (process.env.FOSSANTIR_GOTHAM_REBUILD === "1") return buildWorker(entry);
	const cached = workers.get(entry) ?? buildWorker(entry).catch((error) => {
		workers.delete(entry);
		throw error;
	});
	workers.set(entry, cached);
	return cached;
};

const assets = () => {
	if (process.env.FOSSANTIR_GOTHAM_REBUILD === "1") return build();
	bundle ??= build().catch((error) => {
		bundle = undefined;
		throw error;
	});
	return bundle;
};

const BUNDLES = join(import.meta.dir, "..", "..", "bundles", "frontend");
const publicGlyphHashes = new Set(["6077167f36d78b85f89c3daa5b85c19bb92b149b3573f4c602d8c7bebfc11ed2"]);
const jsHeaders = { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache" };

export const gothamPublicAsset = async (path: string) => {
	if (!path.startsWith("/s/assets/") || !(await publicLinksEnabled())) return undefined;
	const name = path.slice("/s/assets/".length);
	if (name === "app.js") return new Response((await assets()).js, { headers: jsHeaders });
	if (name === "app.css") return new Response((await assets()).css, { headers: { "content-type": "text/css; charset=utf-8", "cache-control": "no-cache" } });
	if (name === "earth-worker.js") return new Response(await workerJs(join("earth3d", "tiles.worker.ts")), { headers: jsHeaders });
	if (name === "satellites-worker.js") return new Response(await workerJs("satellites.worker.ts"), { headers: jsHeaders });
	if (name === "maplibre-worker.js") return new Response(Bun.file(join(MAPLIBRE, "maplibre-gl-worker.mjs")), { headers: { ...jsHeaders, "cache-control": "public, max-age=3600" } });
	if (name === "emoji.json") return new Response(Bun.file(join(WEB, "emoji.json")), { headers: { "content-type": "application/json", "cache-control": "public, max-age=86400" } });
	if (name === "logo.svg") return new Response(logoSvg((await readSettings()).logo, "#f6f7f9"), { headers: { "content-type": "image/svg+xml", "cache-control": "no-cache" } });
	const glyph = name.match(/^glyphs\/([0-9a-f]{64})\.svg$/)?.[1];
	if (glyph && publicGlyphHashes.has(glyph)) {
		const source = Bun.file(join(BUNDLES, `${glyph}.svg`));
		if (await source.exists()) return new Response(source, { headers: { "content-type": "image/svg+xml", "cache-control": "public, max-age=31536000, immutable" } });
	}
	const font = name.match(/^fonts\/([0-9a-f]{64})\.woff2$/)?.[1];
	if (font && publicFontHashes.has(font)) {
		const source = Bun.file(join(BUNDLES, `${font}.woff2`));
		if (await source.exists()) return new Response(source, { headers: { "content-type": "font/woff2", "cache-control": "public, max-age=31536000, immutable" } });
	}
	return undefined;
};

const page = (app: string) => `<!doctype html>
<html lang="en" class="bp6-dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Gotham | ${app}</title>
<link rel="preload" as="font" type="font/woff2" crossorigin href="/assets/content-addressable-storage/frontend/63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23.woff2">
<style>@font-face{font-family:source-sans-pro;font-style:normal;font-weight:400;font-display:swap;src:url(/assets/content-addressable-storage/frontend/63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23.woff2) format("woff2")}@font-face{font-family:source-sans-pro;font-style:normal;font-weight:600;font-display:swap;src:url(/assets/content-addressable-storage/frontend/a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11.woff2) format("woff2")}@font-face{font-family:source-sans-pro;font-style:normal;font-weight:700;font-display:swap;src:url(/assets/content-addressable-storage/frontend/9853e7ee2f1807d61ea20cd49da857438509e4097c8e46cc417a79cd7ccb1885.woff2) format("woff2")}</style>
<link rel="stylesheet" href="/gotham/assets/app.css">
</head>
<body class="bp6-dark"${demoData() ? ' data-demo="1"' : ""}>
<div id="root"></div>
<script src="/gotham/assets/app.js"></script>
</body>
</html>`;

export const gothamWorkspacePage = (path: string) => {
	const app = gothamAppFor(path.match(/^\/workspace\/([^/]+)\/?$/)?.[1]);
	if (!app || !productTraits().athena || !gothamSettings().apps[app]?.enabled) return undefined;
	if (app === "gaia" && demoData()) registerTaskingSeed();
	return new Response(page(app), { headers: { "content-type": "text/html; charset=utf-8" } });
};

const svc: Service = {
	name: "gotham",
	prefix: "/gotham",
	handle: async ({ req, path, method, body, url }) => {
		if (path === "/gotham/assets/app.js") {
			const { js } = await assets();
			return new Response(js, { headers: { "content-type": "text/javascript; charset=utf-8" } });
		}
		if (path === "/gotham/assets/earth-worker.js")
			return new Response(await workerJs(join("earth3d", "tiles.worker.ts")), { headers: { "content-type": "text/javascript; charset=utf-8" } });
		if (path === "/gotham/assets/satellites-worker.js")
			return new Response(await workerJs("satellites.worker.ts"), { headers: { "content-type": "text/javascript; charset=utf-8" } });
		if (path === "/gotham/assets/maplibre-worker.js")
			return new Response(Bun.file(join(MAPLIBRE, "maplibre-gl-worker.mjs")), { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=3600" } });
		if (path === "/gotham/assets/app.css") {
			const { css } = await assets();
			return new Response(css, { headers: { "content-type": "text/css; charset=utf-8" } });
		}
		if (path === "/gotham/assets/emoji.json") return new Response(Bun.file(join(WEB, "emoji.json")), { headers: { "content-type": "application/json", "cache-control": "public, max-age=86400" } });
		const icon = path.match(/^\/gotham\/assets\/icons\/([a-z]+)\.svg$/);
		if (icon) {
			const svg = gothamIcon(icon[1]);
			return svg ? new Response(svg, { headers: { "content-type": "image/svg+xml", "cache-control": "public, max-age=3600" } }) : undefined;
		}
		if (path.startsWith("/gotham/api/public-links/")) {
			const links = await publicLinksApi(currentUser(), path, method, body);
			if (links) return links;
		}
		const api = await gothamApi(path, method, url, body, req);
		if (api) return api;
		if (path === "/gotham/api/settings") {
			const admin = currentUser().isAdmin;
			if (method === "GET") return json({ ...gothamSettings(), admin });
			if (method !== "PUT") return json({ errorCode: "INVALID_ARGUMENT", errorName: "Gotham:MethodNotAllowed" }, 405);
			if (!admin) return json({ errorCode: "PERMISSION_DENIED", errorName: "Gotham:AdminOnly" }, 403);
			const input = ((await body()) ?? {}) as Record<string, unknown>;
			return json({ ...(await saveGothamSettings(input)), admin });
		}
		return undefined;
	},
};

export default svc;
