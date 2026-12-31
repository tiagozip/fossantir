import { expect, test } from "bun:test";
import { customActionTypes } from "../lib/ontology-changes";
import {
	branches,
	byRid,
	objectTypeDefs,
	resources,
	schemaOf,
	schemas,
	transactions,
} from "../lib/store";
import {
	type BlockSetVersion,
	installationByRid,
	installBlockSet,
	previewUninstall,
	registerBlockSetVersion,
	uninstallInstallation,
	upgradeInstallation,
} from "../services/marketplace-install";

const ordersSource = "ri.foundry.main.dataset.src-orders";
const lookupSource = "ri.foundry.main.dataset.src-lookup";
const scratchSource = "ri.foundry.main.dataset.src-scratch";
const reportsSource = "ri.compass.main.folder.src-reports";

const field = (name: string, type = "STRING") => ({
	name,
	type,
	nullable: true,
});

const v1: BlockSetVersion = {
	versionId: "engine-demo-1",
	inputs: { lookup: { kind: "dataset", sourceRid: lookupSource } },
	blocks: [
		{
			id: "orderType",
			spec: {
				kind: "objectType",
				apiName: "EngineOrder",
				dataset: ordersSource,
				primaryKey: "order_id",
				displayName: "Order",
			},
		},
		{
			id: "orders",
			sourceRid: ordersSource,
			spec: {
				kind: "dataset",
				name: "orders",
				schema: [field("order_id"), field("total", "DOUBLE")],
			},
		},
		{
			id: "lookupType",
			spec: {
				kind: "objectType",
				apiName: "EngineLookup",
				dataset: lookupSource,
				primaryKey: "code",
			},
		},
		{
			id: "scratch",
			sourceRid: scratchSource,
			spec: { kind: "dataset", name: "scratch", schema: [field("id")] },
		},
	],
};

const v2: BlockSetVersion = {
	versionId: "engine-demo-2",
	inputs: v1.inputs,
	blocks: [
		{
			id: "orderType",
			spec: {
				kind: "objectType",
				apiName: "EngineOrder",
				dataset: ordersSource,
				primaryKey: "order_id",
				displayName: "Customer order",
			},
		},
		{
			id: "orders",
			sourceRid: ordersSource,
			spec: {
				kind: "dataset",
				name: "orders",
				schema: [field("order_id"), field("total", "DOUBLE"), field("status")],
			},
		},
		{
			id: "reports",
			sourceRid: reportsSource,
			dependsOn: ["placeOrder"],
			spec: { kind: "folder", name: "reports" },
		},
		{
			id: "placeOrder",
			spec: {
				kind: "action",
				apiName: "engine-place-order",
				displayName: "Place order",
				objectType: ordersSource,
			},
		},
	],
};

registerBlockSetVersion("engine-demo", v1);
registerBlockSetVersion("engine-demo", v2);

const stamp = () => new Date().toISOString();

const project = (name: string) => {
	const rid = `ri.compass.main.folder.engine-${name}-${crypto.randomUUID()}`;
	resources.push({
		rid,
		name,
		type: "compass-project",
		parent: "ri.compass.main.folder.home",
		createdBy: "me",
		createdAt: stamp(),
		updatedAt: stamp(),
	});
	return rid;
};

const lookupDataset = () => {
	const rid = `ri.foundry.main.dataset.engine-lookup-${crypto.randomUUID()}`;
	resources.push({
		rid,
		name: "lookup",
		type: "dataset",
		parent: "ri.compass.main.folder.home",
		createdBy: "me",
		createdAt: stamp(),
		updatedAt: stamp(),
	});
	branches.push({
		id: "master",
		rid: `ri.foundry-catalog.main.branch.${crypto.randomUUID()}`,
		datasetRid: rid,
		parentBranchId: null,
		createdAt: stamp(),
	});
	schemas.push({ datasetRid: rid, branchId: "master", fields: [field("code")] });
	return rid;
};

const childrenNamed = (parent: string) =>
	resources.filter((item) => item.parent === parent).map((item) => item.name);

test("installing without a mapped input fails before creating anything", async () => {
	const target = project("missing-input");
	const result = await installBlockSet("engine-demo", v1.versionId, target, {});
	expect(result.ok).toBe(false);
	expect(result.error?.name).toBe("InputNotProvided");
	expect(childrenNamed(target)).toEqual([]);
});

test("a dependency cycle is rejected", async () => {
	registerBlockSetVersion("engine-cycle", {
		versionId: "engine-cycle-1",
		inputs: {},
		blocks: [
			{ id: "a", dependsOn: ["b"], spec: { kind: "folder", name: "a" } },
			{ id: "b", dependsOn: ["a"], spec: { kind: "folder", name: "b" } },
		],
	});
	const target = project("cycle");
	const result = await installBlockSet("engine-cycle", "engine-cycle-1", target);
	expect(result.error?.name).toBe("DependencyCycle");
	expect(childrenNamed(target)).toEqual([]);
});

test("install orders blocks topologically, remaps rids and maps inputs", async () => {
	const target = project("install");
	const lookup = lookupDataset();
	const result = await installBlockSet("engine-demo", v1.versionId, target, {
		lookup,
	});
	expect(result.ok).toBe(true);
	expect(Object.values(result.blocks)).toEqual([
		"installed",
		"installed",
		"installed",
		"installed",
	]);
	const createdIds = result.created.map((item) => item.blockId);
	expect(createdIds.indexOf("orders")).toBeLessThan(
		createdIds.indexOf("orderType"),
	);
	const ordersRid = result.remaps[ordersSource];
	expect(ordersRid).not.toBe(ordersSource);
	expect(byRid(ordersRid)?.parent).toBe(target);
	expect(schemaOf(ordersRid)?.fields.map((item) => item.name)).toEqual([
		"order_id",
		"total",
	]);
	expect(result.remaps[lookupSource]).toBe(lookup);
	expect(
		objectTypeDefs.find((item) => item.id === "EngineOrder")?.datasetRid,
	).toBe(ordersRid);
	expect(
		objectTypeDefs.find((item) => item.id === "EngineLookup")?.datasetRid,
	).toBe(lookup);
	expect(childrenNamed(target).sort()).toEqual(["orders", "scratch"]);
	expect(
		installationByRid(result.installationRid as string)?.engine?.versionId,
	).toBe(v1.versionId);
	await uninstallInstallation(result.installationRid as string);
	expect(objectTypeDefs.some((item) => item.id === "EngineLookup")).toBe(false);
	expect(byRid(lookup)).toBeDefined();
});

test("an injected failure rolls back every created resource", async () => {
	const target = project("rollback");
	const lookup = lookupDataset();
	const resourceCount = resources.length;
	const typeCount = objectTypeDefs.length;
	const actionCount = customActionTypes().length;
	const first = await installBlockSet(
		"engine-demo",
		v1.versionId,
		target,
		{ lookup },
		{
			inject: (block) => {
				if (block.id === "lookupType") throw new Error("boom");
			},
		},
	);
	expect(first.ok).toBe(false);
	expect(first.error).toMatchObject({ message: "boom", blockId: "lookupType" });
	expect(first.blocks.lookupType).toBe("failed");
	expect(first.blocks.orders).toBe("rolledBack");
	expect(first.blocks.orderType).toBe("rolledBack");
	expect(first.installationRid).toBeUndefined();
	expect(resources.length).toBe(resourceCount);
	expect(objectTypeDefs.length).toBe(typeCount);

	const second = await installBlockSet(
		"engine-demo",
		v2.versionId,
		target,
		{ lookup },
		{
			inject: (block) => {
				if (block.id === "reports") throw new Error("late");
			},
		},
	);
	expect(second.ok).toBe(false);
	expect(second.blocks.placeOrder).toBe("rolledBack");
	expect(customActionTypes().length).toBe(actionCount);
	expect(resources.length).toBe(resourceCount);
	expect(objectTypeDefs.length).toBe(typeCount);
});

test("upgrade applies added, changed and removed blocks without deleting user data", async () => {
	const target = project("upgrade");
	const lookup = lookupDataset();
	const installed = await installBlockSet("engine-demo", v1.versionId, target, {
		lookup,
	});
	const rid = installed.installationRid as string;
	const ordersRid = installed.remaps[ordersSource];
	const scratchRid = installed.remaps[scratchSource];
	transactions.push({
		rid: `ri.foundry-catalog.main.transaction.${crypto.randomUUID()}`,
		datasetRid: scratchRid,
		branchId: "master",
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: stamp(),
		closedAt: stamp(),
	});
	const actionCount = customActionTypes().length;

	const failed = await upgradeInstallation(rid, v2.versionId, {
		inject: (block) => {
			if (block.id === "reports") throw new Error("late failure");
		},
	});
	expect(failed.ok).toBe(false);
	expect(failed.blocks.reports).toBe("failed");
	expect(failed.blocks.placeOrder).toBe("rolledBack");
	expect(failed.blocks.orders).toBe("rolledBack");
	expect(schemaOf(ordersRid)?.fields.map((item) => item.name)).toEqual([
		"order_id",
		"total",
	]);
	expect(
		objectTypeDefs.find((item) => item.id === "EngineOrder")?.displayName,
	).toBe("Order");
	expect(customActionTypes().length).toBe(actionCount);
	expect(installationByRid(rid)?.engine?.versionId).toBe(v1.versionId);

	const upgraded = await upgradeInstallation(rid, v2.versionId);
	expect(upgraded.ok).toBe(true);
	expect(upgraded.created.map((item) => item.blockId).sort()).toEqual([
		"placeOrder",
		"reports",
	]);
	expect(upgraded.blocks.orders).toBe("updated");
	expect(upgraded.blocks.orderType).toBe("updated");
	expect(schemaOf(ordersRid)?.fields.map((item) => item.name)).toEqual([
		"order_id",
		"total",
		"status",
	]);
	expect(
		objectTypeDefs.find((item) => item.id === "EngineOrder")?.displayName,
	).toBe("Customer order");
	expect(customActionTypes().length).toBe(actionCount + 1);
	expect(upgraded.removed).toHaveLength(1);
	expect(objectTypeDefs.some((item) => item.id === "EngineLookup")).toBe(false);
	expect(byRid(lookup)).toBeDefined();
	expect(upgraded.detached).toEqual([scratchRid]);
	expect(byRid(scratchRid)).toBeDefined();
	expect(installationByRid(rid)?.versionId).toBe(v2.versionId);

	const again = await upgradeInstallation(rid, v2.versionId);
	expect(again.created).toEqual([]);
	expect(
		Object.values(again.blocks).every((item) => item === "installed"),
	).toBe(true);
	await uninstallInstallation(rid);
	expect(objectTypeDefs.some((item) => item.id === "EngineOrder")).toBe(false);
});

test("uninstall deletes owned definitions and empty folders but detaches populated ones", async () => {
	const target = project("uninstall");
	const lookup = lookupDataset();
	const installed = await installBlockSet("engine-demo", v2.versionId, target, {
		lookup,
	});
	expect(installed.ok).toBe(true);
	const rid = installed.installationRid as string;
	const ordersRid = installed.remaps[ordersSource];
	const reportsRid = installed.remaps[reportsSource];
	const stray = `ri.foundry.main.dataset.stray-${crypto.randomUUID()}`;
	resources.push({
		rid: stray,
		name: "user-report",
		type: "dataset",
		parent: reportsRid,
		createdBy: "me",
		createdAt: stamp(),
		updatedAt: stamp(),
	});
	const actionCount = customActionTypes().length;
	const preview = previewUninstall(rid);
	expect(preview?.resourcesToDetach).toEqual([reportsRid]);
	expect(preview?.resourcesToDelete).toContain(ordersRid);
	const done = await uninstallInstallation(rid);
	expect(done?.detached).toEqual([reportsRid]);
	expect(byRid(ordersRid)).toBeUndefined();
	expect(byRid(reportsRid)).toBeDefined();
	expect(byRid(stray)).toBeDefined();
	expect(objectTypeDefs.some((item) => item.id === "EngineOrder")).toBe(false);
	expect(customActionTypes().length).toBe(actionCount - 1);
	expect(installationByRid(rid)).toBeUndefined();
	expect(byRid(lookup)).toBeDefined();
});
