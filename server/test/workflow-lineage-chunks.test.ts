import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
	workflowLineageBundleAliases,
	workflowLineageChunkHashes,
} from "../lib/workflow-lineage-chunks";

const patches = join(import.meta.dir, "..", "..", "patches", "workflow-lineage");
const frontend = join(import.meta.dir, "..", "..", "bundles", "frontend");
const global = "foundryWorkflowBuilderJsonpFunction";

const chunk = (id: string) => readFileSync(join(patches, `${id}.js`), "utf8");

test("each absent workflow lineage chunk has a stand-in that pushes its own id", () => {
	const aliases = workflowLineageBundleAliases();
	for (const [id, hash] of Object.entries(workflowLineageChunkHashes)) {
		expect(chunk(id)).toMatch(
			new RegExp(`^\\(self\\.${global}\\s*=\\s*self\\.${global}\\s*\\|\\|\\s*\\[\\]\\)\\.push\\(\\[\\["${id}"\\]`),
		);
		expect(aliases[`${hash}.js`].from).toBe(`../../patches/workflow-lineage/${id}.js`);
		expect(existsSync(resolve(frontend, aliases[`${hash}.js`].from))).toBe(true);
	}
});

test("the stand-ins are scoped to the workflow builder jsonp global", () => {
	for (const id of Object.keys(workflowLineageChunkHashes))
		expect(chunk(id)).not.toMatch(/foundry(?!WorkflowBuilder)\w+JsonpFunction/);
});

test("the chunk hashes match the ones the workflow builder runtime requests", () => {
	const shell = readFileSync(join(import.meta.dir, "..", "shells", "workflow-lineage.html"), "utf8");
	expect(shell).toContain("workflow-builder");
	const unfetchable = readFileSync(
		join(import.meta.dir, "..", "..", "docs", "reference", "unfetchable-chunks.json"),
		"utf8",
	);
	for (const hash of Object.values(workflowLineageChunkHashes)) expect(unfetchable).toContain(hash);
});
