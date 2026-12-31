import { expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import { byRid, resources } from "../lib/store";
import type { Service } from "../router";
import marketplace from "../services/marketplace";
import marketplaceInstall, {
	installationsOf,
} from "../services/marketplace-install";

const call = async (
	service: Service,
	method: string,
	path: string,
	payload?: unknown,
) => {
	const url = new URL(`http://localhost/marketplace/api${path}`);
	const response = await service.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
	if (!response) throw new Error(`Unhandled ${path}`);
	return { status: response.status, body: await response.json() };
};

type MapDefinition = {
	description: string;
	layers: Record<string, unknown>;
};

const childOf = (parent: string, type: string) =>
	resources.find((item) => item.parent === parent && item.type === type);

const installExample = async () => {
	const before = installationsOf("flight-tracker-starter").length;
	await call(marketplaceInstall, "POST", "/block-set-installation/install", {
		createNewInstallations: {
			one: {
				targetLocation: {
					compass: {
						newProjectOrExistingFolder: {
							type: "newProject",
							newProject: { id: "p1" },
						},
					},
				},
				targetState: {
					targetVersion: {
						marketplaceRid:
							"ri.marketplace.main.marketplace.aipnow-reference-resources",
						blockSetVersionId: "flight-tracker-starter-1",
					},
				},
			},
		},
		createProjects: {
			p1: {
				namespaceRid: "ri.compass.main.folder.home",
				projectName: `Packaging source ${crypto.randomUUID().slice(0, 6)}`,
			},
		},
	});
	const installation = installationsOf("flight-tracker-starter")[before];
	return installation.projectRid;
};

const emptyProject = (name: string) => {
	const rid = `ri.compass.main.folder.${crypto.randomUUID()}`;
	const stamp = new Date().toISOString();
	resources.push({
		rid,
		name,
		type: "compass-project",
		parent: "ri.compass.main.folder.home",
		createdBy: "me",
		createdAt: stamp,
		updatedAt: stamp,
	});
	return rid;
};

test("a project with datasets, a map and a graph packages, installs, upgrades and uninstalls", async () => {
	const source = await installExample();
	const sourceMap = childOf(source, "opus-map")?.rid as string;
	const id = `airport-network-${crypto.randomUUID().slice(0, 8)}`;
	await call(marketplace, "POST", "/packaging/products", {
		id,
		name: "Airport network",
	});

	const first = await call(
		marketplace,
		"POST",
		`/packaging/products/${id}/versions/from-project`,
		{ projectRid: source },
	);
	expect(first.status).toBe(201);
	expect(first.body.version).toBe("1.0.0");
	expect(
		first.body.manifest.blocks.map((block: { kind: string }) => block.kind).sort(),
	).toEqual(["dataset", "dataset", "graph", "map"]);

	const target = emptyProject(`Packaging target ${id}`);
	const installed = await call(
		marketplaceInstall,
		"POST",
		"/block-set-installation/engine/install",
		{ productId: id, versionId: first.body.versionId, projectRid: target },
	);
	expect(installed.status).toBe(200);
	const targetMap = childOf(target, "opus-map")?.rid as string;
	const targetGraph = childOf(target, "vertex-graph")?.rid as string;
	expect(targetMap).toBeDefined();
	expect(targetGraph).toBeDefined();
	expect(resources.filter((item) => item.parent === target && item.type === "dataset")).toHaveLength(2);
	const installedMap = await kvGet<MapDefinition>("opus-map", targetMap);
	expect(Object.keys(installedMap?.layers ?? {}).sort()).toEqual([
		"airports",
		"flights",
	]);

	const edited = (await kvGet<MapDefinition>("opus-map", sourceMap)) as MapDefinition;
	await kvSet("opus-map", sourceMap, {
		...edited,
		description: "Airports and flights, second edition.",
	});
	const second = await call(
		marketplace,
		"POST",
		`/packaging/products/${id}/versions/from-project`,
		{ projectRid: source },
	);
	expect(second.body.version).toBe("1.0.1");
	expect(second.body.change).toBe("patch");

	const installationRid = installed.body.installationRid as string;
	const upgraded = await call(
		marketplaceInstall,
		"POST",
		`/block-set-installation/${installationRid}/engine/upgrade`,
		{ versionId: second.body.versionId },
	);
	expect(upgraded.status).toBe(200);
	expect(Object.values(upgraded.body.blocks)).toContain("updated");
	expect((await kvGet<MapDefinition>("opus-map", targetMap))?.description).toBe(
		"Airports and flights, second edition.",
	);

	const userEdit = (await kvGet<MapDefinition>("opus-map", targetMap)) as MapDefinition;
	await kvSet("opus-map", targetMap, { ...userEdit, description: "my notes" });
	await kvSet("opus-map", sourceMap, {
		...edited,
		description: "Airports and flights, third edition.",
	});
	const third = await call(
		marketplace,
		"POST",
		`/packaging/products/${id}/versions/from-project`,
		{ projectRid: source },
	);
	await call(
		marketplaceInstall,
		"POST",
		`/block-set-installation/${installationRid}/engine/upgrade`,
		{ versionId: third.body.versionId },
	);
	expect((await kvGet<MapDefinition>("opus-map", targetMap))?.description).toBe(
		"my notes",
	);

	await call(
		marketplaceInstall,
		"POST",
		`/block-set-installation/${installationRid}/uninstall`,
	);
	expect(byRid(targetMap)).toBeUndefined();
	expect(byRid(targetGraph)).toBeUndefined();
});

test("packaging from a project needs a project rid", async () => {
	const id = `empty-${crypto.randomUUID().slice(0, 8)}`;
	await call(marketplace, "POST", "/packaging/products", { id, name: id });
	const missing = await call(
		marketplace,
		"POST",
		`/packaging/products/${id}/versions/from-project`,
		{},
	);
	expect(missing.status).toBe(400);
	expect(missing.body.errorName).toBe("MarketplacePackaging:ProjectRequired");
});
