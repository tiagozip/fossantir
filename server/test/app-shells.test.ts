import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { login, startServer } from "./auth-server";

const apps: Record<string, string> = {
	"agent-manager": "agent-manager-app",
	"blacksmith-app": "blacksmith-app",
	fforms: "fforms",
	"flow-capture": "flow-capture",
	"mcp-hub-app": "mcp-hub-app",
	"preview-app": "preview-app",
	report: "report",
	"symbols-management-app": "symbols-management-app",
	templates: "templates",
	vector: "vector",
	"workflow-edit": "workflow-builder-write-mode",
};

const shellsDir = join(import.meta.dir, "..", "shells");
const bundles = join(import.meta.dir, "..", "..", "bundles", "frontend");

const metaOf = (html: string, name: string) => {
	const match = html.match(new RegExp(`name="${name}" content="([^"]*)"`));
	return JSON.parse(
		(match?.[1] ?? "null")
			.replaceAll("&quot;", '"')
			.replaceAll("&#39;", "'")
			.replaceAll("&amp;", "&"),
	);
};

let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";

beforeAll(async () => {
	server = await startServer("fossantir_test_app_shells", {
		FOSSANTIR_ADMIN_USERNAME: "root",
		FOSSANTIR_ADMIN_PASSWORD: "root password 1",
	});
	cookie = (await login(server.origin, "root", "root password 1")).cookie;
}, 180_000);

afterAll(async () => {
	await server.stop();
});

for (const [slug, entrypoint] of Object.entries(apps)) {
	test(`${slug} shell is a real app shell with its own entry manifest`, async () => {
		const response = await fetch(`${server.origin}/workspace/${slug}/`, {
			headers: { cookie },
		});
		expect(response.status).toBe(200);
		const html = await response.text();
		expect(html).toContain(`<base href="/workspace/${slug}/"`);
		expect(html).not.toContain("Permission denied");
		expect(html).not.toContain("Page not found");
		expect(html).toContain(
			`name="x-workspace-current-application-name" content="${entrypoint}"`,
		);
		const manifests = metaOf(html, "x-workspace-application-entry-manifests");
		expect(manifests.app[0].entrypoint).toBe(entrypoint);
		const entry = metaOf(html, "x-workspace-entry-manifests")[0];
		expect(entry.scripts).toEqual(manifests.app[0].scripts);
		const tags = [
			...html.matchAll(/<script defer[^>]*src="([^"]+\.js)"/g),
		].map((match) => match[1]);
		const unlocalized = entry.scripts
			.filter((script: { locale: string | null }) => !script.locale)
			.map((script: { casUrl: string }) => script.casUrl);
		expect(tags).toEqual(unlocalized);
		expect(tags.length).toBeGreaterThan(5);
		if (!existsSync(bundles)) return;
		for (const url of [
			...entry.scripts.map((script: { casUrl: string }) => script.casUrl),
			...entry.styles.map((style: { casUrl: string }) => style.casUrl),
		]) {
			expect(existsSync(join(bundles, url.split("/").pop() ?? ""))).toBe(true);
		}
	});
}

test("every shell captured in har/shells-new is either served by its own app or retired", async () => {
	const served: Record<string, string> = {
		"agent-manager": "agent-manager-app",
		"agent-studio-app": "agent-studio-app",
		"blacksmith-app": "blacksmith-app",
		"flow-capture": "flow-capture",
		"map-layer-app": "map-layer-app",
		"mcp-hub-app": "mcp-hub-app",
		"preview-app": "preview-app",
		report: "report",
		"symbols-management-app": "symbols-management-app",
		vector: "vector",
		"workflow-edit": "workflow-builder-write-mode",
	};
	const retired = ["data-integration", "targetWorkbench"];
	expect(Object.keys(served).length + retired.length).toBe(13);
	for (const [slug, entrypoint] of Object.entries(served)) {
		const response = await fetch(`${server.origin}/workspace/${slug}/`, {
			headers: { cookie },
		});
		expect(response.status).toBe(200);
		const html = await response.text();
		expect(html).toContain(`<base href="/workspace/${slug}/"`);
		expect(html).toContain(
			`name="x-workspace-current-application-name" content="${entrypoint}"`,
		);
		expect(html).not.toContain("Permission denied");
		expect(existsSync(join(shellsDir, `${slug}.html`))).toBe(true);
	}
	for (const slug of retired)
		expect(existsSync(join(shellsDir, `${slug}.html`))).toBe(false);
});

test("retired shells are not shipped and fall back to the compass shell", async () => {
	for (const slug of ["data-integration", "targetWorkbench"]) {
		expect(existsSync(join(shellsDir, `${slug}.html`))).toBe(false);
		const response = await fetch(`${server.origin}/workspace/${slug}`, {
			headers: { cookie },
		});
		const html = await response.text();
		expect(html).toContain('<base href="/workspace/compass/"');
	}
	const compass = readFileSync(join(shellsDir, "compass.html"), "utf8");
	expect(compass).toContain("compass");
});

test("shells route the fforms app so compass opens forms", async () => {
	for (const slug of ["compass", "fforms"]) {
		const response = await fetch(`${server.origin}/workspace/${slug}/`, {
			headers: { cookie },
		});
		const env = metaOf(await response.text(), "x-workspace-page-environment-data");
		expect(env.applicationRoutes["fforms-app"]).toBe("/workspace/fforms");
		expect(env.disabledApplicationRoutes).not.toContain("/fforms");
	}
});
