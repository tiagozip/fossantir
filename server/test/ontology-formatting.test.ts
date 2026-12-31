import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (path: string, value: unknown, base = "/ontology-metadata/api") => {
	const url = new URL(`http://localhost${base}${path}`);
	const response = await dispatch(new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(value) }), url, url.pathname);
	if (!response) throw new Error(`unhandled ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("ontology modifications persist formatting rule sets for both loaders", async () => {
	const rid = `ri.ontology.main.rule-set.${crypto.randomUUID()}`;
	await call("/ontology/v2/modify", { ruleSetsToCreate: { [rid]: { displayName: "Priority colors", rules: { urgent: { color: "red" } } } }, ontologyBranchRid: "" });
	await call("/ontology/v2/modify", { ruleSetsToUpdate: { [rid]: { displayName: "Priority palette" } } });
	const stored = await kvGet<{ displayName: string; rules: { urgent: { color: string } } }>("ontology-formatting-rule-sets", `master:${rid}`);
	expect(stored).toMatchObject({ displayName: "Priority palette", rules: { urgent: { color: "red" } } });
	const all = await call("/formatting/rulesets/loadAllRuleSets", { ontologyRid: "ri.ontology.main.ontology.fossantir" });
	expect(all.ruleSets[rid].displayName).toBe("Priority palette");
	expect(all.ruleSets[rid].rules.urgent.color).toBe("red");
	const other = await call("/formatting/rulesets/loadAllRuleSets", { ontologyRid: "ri.ontology.main.ontology.fossantir", ontologyBranchRid: "ri.ontology.main.branch.somewhere-else" });
	expect(other.ruleSets[rid]).toBeUndefined();
	expect((await call("/formatting/rulesets/loadAllRuleSets", { ontologyRid: "ri.ontology.main.ontology.other" })).ruleSets).toEqual({});
	const request = { ruleSets: { [rid]: { type: "ontologyBranch", ontologyBranch: "ri.ontology.main.branch.fossantir-master" }, "ri.ontology.main.rule-set.missing": null } };
	for (const base of ["/ontology-metadata/api", "/ai-fde/api"]) {
		const selected = await call("/formatting/rulesets/loadRuleSetsV2", request, base);
		expect(Object.keys(selected.ruleSets)).toEqual([rid]);
		expect((await call("/formatting/rulesets/loadRuleSetsV2", { ruleSets: { [rid]: null } }, base)).ruleSets).toEqual(selected.ruleSets);
		expect((await call("/formatting/rulesets/loadRuleSetsV2", { ruleSets: { "ri.ontology.main.rule-set.missing": null } }, base)).ruleSets).toEqual({});
		expect((await call("/formatting/rulesets/loadAllRuleSets", {}, base)).ruleSets[rid]).toEqual(selected.ruleSets[rid]);
		expect((await call("/formatting/rulesets/loadRuleSetsV2", { ruleSets: {} }, base)).ruleSets).toEqual({});
		expect((await call("/formatting/rulesets/loadRuleSetsV2", { ruleSets: { [rid]: { type: "ontologyBranch", ontologyBranch: "ri.ontology.main.branch.other" } } }, base)).ruleSets).toEqual({});
	}
	const versioned = await call("/formatting/rulesets/loadRuleSets", { ruleSets: { [rid]: null, "ri.ontology.main.rule-set.missing": null }, ruleSetsByBranch: {} });
	expect(Object.keys(versioned.ruleSets)).toEqual([rid]);
	expect(versioned.ruleSets[rid].displayName).toBe("Priority palette");
	expect((await call("/formatting/rulesets/loadRuleSets", { ruleSets: {}, ruleSetsByBranch: { [rid]: "ri.ontology.main.branch.fossantir-master" } })).ruleSets).toEqual(versioned.ruleSets);
	expect((await call("/formatting/rulesets/loadRuleSets", { ruleSets: {}, ruleSetsByBranch: { [rid]: "ri.ontology.main.branch.other" } })).ruleSets).toEqual({});
	await call("/ontology/v2/modify", { ruleSetsToDelete: [rid] });
	const after = await call("/formatting/rulesets/loadAllRuleSets", {});
	expect(after.ruleSets[rid]).toBeUndefined();
	expect(await kvGet("ontology-formatting-rule-sets", `master:${rid}`)).toBeUndefined();
});
