import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { legacyDataIntegrationRedirect } from "../lib/legacy-route";

const root = join(import.meta.dir, "..", "..");
const menu = readFileSync(join(root, "docs", "reference", "compass-new-menu.txt"), "utf8")
	.split("\n")
	.filter(Boolean);
const registry: {
	name: string;
	url: string;
	method: string | null;
	displayHint: { label: string };
}[] = JSON.parse(
	readFileSync(join(root, "server", "captured", "compass", "api", "registry", "actions__2387150.body"), "utf8"),
);
const creates = new Map(registry.filter((a) => a.name === "create").map((a) => [a.displayHint.label, a]));
const routes = new Set(
	Object.values(
		JSON.parse(readFileSync(join(root, "docs", "reference", "endpoints.json"), "utf8")).applicationRoutes as Record<
			string,
			string
		>,
	).map((r) => r.replace(/\/$/, "")),
);

const resolve = (url: string) => {
	const path = `/workspace${url.split("?")[0]}`;
	return legacyDataIntegrationRedirect(path) ?? path;
};

test("the tenant new menu lists 49 resource types", () => {
	expect(menu.length).toBe(49);
	expect(new Set(menu).size).toBe(menu.length);
});

test("every new menu resource type has a create action in the registry", () => {
	expect(menu.filter((label) => !creates.has(label))).toEqual([]);
});

test("every create flow lands on an app the server has a shell and route for", () => {
	const broken = menu.flatMap((label) => {
		const path = resolve(creates.get(label)?.url ?? "");
		const app = path.split("/")[2];
		const shell = existsSync(join(root, "server", "shells", `${app}.html`));
		return routes.has(`/workspace/${app}`) && shell ? [] : [`${label} ${path}`];
	});
	expect(broken).toEqual([]);
});

test("media set and view create flows leave the legacy data-integration prefix", () => {
	expect(resolve(creates.get("Media set")?.url ?? "")).toBe("/workspace/dataset/create-media");
	expect(resolve(creates.get("View")?.url ?? "")).toBe("/workspace/dataset/create-view");
});
