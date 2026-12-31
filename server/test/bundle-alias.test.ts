import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { rewriteAlias } from "../lib/bundle-alias";

const patch = join(import.meta.dir, "..", "..", "patches", "aip-analyst-resource-selector.js");
const branchDialogPatch = join(
	import.meta.dir,
	"..",
	"..",
	"patches",
	"aip-analyst-create-global-branch-dialog.js",
);
const branchDialogCssPatch = join(
	import.meta.dir,
	"..",
	"..",
	"patches",
	"aip-analyst-branch-dialog.css",
);
const bundles = join(import.meta.dir, "..", "..", "bundles", "frontend");
const donor = "a5e66981d467acd454bcd55aa5c32e2076b2d3612397e0fdbe1688b302e661d5.js";

test("rewriteAlias swaps the jsonp global and appends the patch", () => {
	const out = rewriteAlias(
		"(self.a=self.a||[]).push([1]);(self.a=self.a||[]).push([2]);",
		{ from: "x.js", replace: ["self.a", "self.b"] },
		"//tail",
	);
	expect(out).not.toContain("self.a");
	expect(out.match(/self\.b/g)?.length).toBe(4);
	expect(out.endsWith("//tail")).toBe(true);
});

test("rewriteAlias without a replace rule returns the source unchanged", () => {
	expect(rewriteAlias("abc", { from: "x.js" }, "tail")).toBe("abc");
});

test("rewriteAlias applies every entry in replaces", () => {
	const out = rewriteAlias(
		"alpha beta alpha gamma",
		{
			from: "x.js",
			replaces: [
				["alpha", "ALPHA"],
				["gamma", "GAMMA"],
			],
		},
		"",
	);
	expect(out).toBe("ALPHA beta ALPHA GAMMA");
});

test("rewriteAlias combines replace and replaces without a trailing newline when nothing is appended", () => {
	const out = rewriteAlias(
		"a b c",
		{ from: "x.js", replace: ["a", "A"], replaces: [["c", "C"]] },
		"",
	);
	expect(out).toBe("A b C");
});

test("the multipass users bundle guards handleDirectlySelectRow against an empty user list", () => {
	const name = "ce36dd65d3d68f92a36c89731c3ed794a433ef7b7f1a1612bdfb98c9e8a7974a.js";
	if (!existsSync(join(bundles, name))) return;
	const source = readFileSync(join(bundles, name), "utf8");
	const out = rewriteAlias(
		source,
		{
			from: name,
			replaces: [
				[
					"fetchSelectedUser=async e=>{try{await this.props.loadUser(e),this.handleDirectlySelectRow(0),this.setState({hasMoreUsers:!1,scrollToTop:!0})}finally{this.setState({isFinishedSearching:!0})}}",
					"fetchSelectedUser=async e=>{try{await this.props.loadUser(e),this.props.history.replace(e),this.setState({hasMoreUsers:!1,scrollToTop:!0})}finally{this.setState({isFinishedSearching:!0})}}",
				],
				[
					"handleDirectlySelectRow=e=>{this.props.history.replace(this.props.users[e].id)}",
					"handleDirectlySelectRow=e=>{let t=this.props.users[e];null!=t&&this.props.history.replace(t.id)}",
				],
			],
		},
		"",
	);
	expect(source).toContain(
		"handleDirectlySelectRow=e=>{this.props.history.replace(this.props.users[e].id)}",
	);
	expect(out).not.toContain(
		"handleDirectlySelectRow=e=>{this.props.history.replace(this.props.users[e].id)}",
	);
	expect(out).toContain(
		"handleDirectlySelectRow=e=>{let t=this.props.users[e];null!=t&&this.props.history.replace(t.id)}",
	);
	expect(out).toContain("await this.props.loadUser(e),this.props.history.replace(e)");
	expect(out).not.toContain(
		"await this.props.loadUser(e),this.handleDirectlySelectRow(0)",
	);
});

test("the action wizard skips the primary key lookup for an add object rule with no object type", () => {
	const name = "1e9366f6613818bca0ac1233a3f47aff1efac3287edc7edbbf6a826da7e3e47b.js";
	if (!existsSync(join(bundles, name))) return;
	const before = "if(!IA.v.isAddObjectRule(t))return;let a=n(t.addObjectRule.objectTypeId)";
	const after =
		'if(!IA.v.isAddObjectRule(t)||""===t.addObjectRule.objectTypeId)return;let a=n(t.addObjectRule.objectTypeId)';
	const source = readFileSync(join(bundles, name), "utf8");
	const out = rewriteAlias(source, { from: name, replaces: [[before, after]] }, "");
	expect(source.split(before).length).toBe(2);
	expect(out).not.toContain(before);
	expect(out).toContain(after);
	const body = out.slice(out.indexOf(after), out.indexOf("keys:function", out.indexOf(after)));
	const errors: unknown[] = [];
	const original = console.error;
	console.error = (...args: unknown[]) => errors.push(args);
	const run = (objectTypeId: string) =>
		new Function("IA", "n", "t", `${body}keys:{}}`)(
			{ v: { isAddObjectRule: () => true } },
			() => undefined,
			{ addObjectRule: { objectTypeId } },
		);
	run("");
	expect(errors.length).toBe(0);
	run("flight");
	console.error = original;
	expect(errors.length).toBe(1);
});

test("the resource selector patch registers the about tab content module", () => {
	const text = readFileSync(patch, "utf8");
	expect(text).toContain("self.foundryAipAnalystAppJsonpFunction");
	expect(text).toContain("727781:");
	expect(text).toContain("GqlAboutTabContent");
	expect(() => new Function(text)).not.toThrow();
});

test("the donor chunk for 93671 defines the resource selector modules", () => {
	if (!existsSync(join(bundles, donor))) return;
	const text = readFileSync(join(bundles, donor), "utf8");
	expect(text).toContain('push([["93671"]');
	expect(text).toContain("451391:function");
});

test("the aip analyst global branch dialog patch registers branch dialog chunks", () => {
	const text = readFileSync(branchDialogPatch, "utf8");
	expect(text).toContain("self.foundryAipAnalystAppJsonpFunction");
	expect(text).toContain('"77048"');
	expect(text).toContain('"82959"');
	expect(text).toContain("241678: createGlobalBranchDialogModule");
	expect(text).toContain("636736: createGlobalBranchDialogModule");
	expect(text).toContain("CreateGlobalBranchDialog");
	expect(() => new Function(text)).not.toThrow();
});

test("the aip analyst global branch dialog css stand-in exists", () => {
	expect(existsSync(branchDialogCssPatch)).toBe(true);
});

const contourMovePatch = join(import.meta.dir, "..", "..", "patches", "contour-move-dialog.js");
const contourSharePatch = join(import.meta.dir, "..", "..", "patches", "contour-share-dialog.js");

test("the contour move dialog patch registers chunk 13673 with the move dialog module", () => {
	const text = readFileSync(contourMovePatch, "utf8");
	expect(text).toContain("self.foundryContourAppJsonpFunction");
	expect(text).toContain('[["13673"]');
	expect(text).toContain("256675:function");
	expect(text).toContain("MoveResourceDialogContent");
	expect(() => new Function(text)).not.toThrow();
});

test("the contour share dialog patch registers chunk 61959 with the share helper module", () => {
	const text = readFileSync(contourSharePatch, "utf8");
	expect(text).toContain("self.foundryContourAppJsonpFunction");
	expect(text).toContain('[["61959"]');
	expect(text).toContain("838598:function");
	expect(() => new Function(text)).not.toThrow();
});

test("the contour dialog patches push one chunk into the contour jsonp array", () => {
	for (const file of [contourMovePatch, contourSharePatch]) {
		const pushed: unknown[][] = [];
		const self = { foundryContourAppJsonpFunction: pushed };
		new Function("self", readFileSync(file, "utf8"))(self);
		expect(pushed.length).toBe(1);
		const chunk = pushed[0] as [string[], Record<string, unknown>];
		expect(chunk[0].length).toBe(1);
		for (const fn of Object.values(chunk[1])) expect(typeof fn).toBe("function");
	}
});

test("the contour expression board patch registers chunk 84717 with the saved board module", () => {
	const file = join(import.meta.dir, "..", "..", "patches", "contour-expression-board.js");
	const text = readFileSync(file, "utf8");
	expect(text).toContain('["84717"]');
	expect(text).toContain("414469:");
	expect(text).toContain("SavedExpressionBoard");
	const pushed: unknown[][] = [];
	new Function("self", text)({ foundryContourAppJsonpFunction: pushed });
	expect(pushed.length).toBe(1);
	const chunk = pushed[0] as [string[], Record<string, unknown>];
	expect(chunk[0]).toEqual(["84717"]);
	expect(Object.keys(chunk[1])).toEqual(["414469"]);
});
