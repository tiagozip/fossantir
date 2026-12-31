import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { rewriteAlias } from "../lib/bundle-alias";
import {
	datasetAppBundle,
	datasetAppBundleAliases,
	fileMenuBuildAnchor,
} from "../lib/dataset-app-chunks";

const bundle = join(import.meta.dir, "..", "..", "bundles", "frontend", datasetAppBundle);

test("the dataset app alias forces the patched bundle", () => {
	const alias = datasetAppBundleAliases()[datasetAppBundle];
	expect(alias.force).toBe(true);
	expect(alias.from).toBe(datasetAppBundle);
	expect(alias.replaces?.length).toBe(1);
});

test("the file menu build item is added to the dataset header menu", () => {
	if (!existsSync(bundle)) return;
	const source = readFileSync(bundle, "utf8");
	expect(source.split(fileMenuBuildAnchor).length - 1).toBe(1);
	const out = rewriteAlias(source, datasetAppBundleAliases()[datasetAppBundle], "");
	expect(out).not.toBe(source);
	expect(out).toContain('category:"File",icon:e1.createElement(nd.PlayIcon,null),text:(0,aV.R1)(e21)');
	expect(out).toContain("(0,ek6.s6)({branchId:n,datasetRid:t,fallbackBranchIds:(0,ek6.HU)(n)");
	expect(out).toContain("monitorBuilds([{buildRid:e,branchId:n}])");
});
