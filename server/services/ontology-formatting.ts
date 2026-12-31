import { kvGet, kvSet, migrate, pg } from "../db";
import { json, type Service } from "../router";

type Data = Record<string, unknown>;
const namespace = "ontology-formatting-rule-sets";
const ontology = "ri.ontology.main.ontology.fossantir";
const master = "ri.ontology.main.branch.fossantir-master";
const branchOf = (value: unknown) => typeof value === "string" && value && value !== master ? value : "master";
const data = (value: unknown): Data => value && typeof value === "object" && !Array.isArray(value) ? value as Data : {};

export const saveOntologyRuleSets = async (request: Data) => {
	const branch = branchOf(request.ontologyBranchRid);
	if (branch !== "master") return;
	for (const [rid, value] of [...Object.entries(data(request.ruleSetsToCreate)), ...Object.entries(data(request.ruleSetsToUpdate))]) {
		const key = `${branch}:${rid}`;
		const current = await kvGet<Data>(namespace, key);
		await kvSet(namespace, key, { ...current, ...data(value), rid, ontologyRid: ontology, ontologyBranchRid: branch });
	}
	for (const rid of Array.isArray(request.ruleSetsToDelete) ? request.ruleSetsToDelete : []) {
		if (typeof rid !== "string") continue;
		await migrate();
		await pg`delete from kv where namespace = ${namespace} and key = ${`${branch}:${rid}`}`;
	}
};

const formatting = (prefix: string): Service => ({
	name: "ontology-formatting",
	prefix: `${prefix}/formatting/rulesets`,
	handle: async ({ path, method, body }) => {
		if (method !== "POST") return undefined;
		const rest = path.slice(`${prefix}/formatting/rulesets`.length);
		if (!["/loadAllRuleSets", "/loadRuleSets", "/loadRuleSetsV2"].includes(rest)) return undefined;
		const request = data(await body());
		await migrate();
		if (rest === "/loadAllRuleSets") {
			const ontologyRid = String(request.ontologyRid ?? ontology);
			const branch = branchOf(request.ontologyBranchRid);
			const rows = await pg`select value from kv where namespace = ${namespace} and value->>'ontologyRid' = ${ontologyRid} and value->>'ontologyBranchRid' = ${branch}` as { value: Data }[];
			return json({ ruleSets: Object.fromEntries(rows.map(({ value }) => [value.rid, value])) });
		}
		const references = data(request.ruleSets);
		const keys = rest === "/loadRuleSets" ? [
			...Object.keys(references).map((rid) => `master:${rid}`),
			...Object.entries(data(request.ruleSetsByBranch)).map(([rid, branch]) => `${branchOf(branch)}:${rid}`),
		] : Object.entries(references).map(([rid, ref]) => {
			const reference = data(ref);
			return `${reference.type === "ontologyBranch" ? branchOf(reference.ontologyBranch) : "master"}:${rid}`;
		});
		const rows = keys.length ? await pg`select value from kv where namespace = ${namespace} and key = any(${keys}::text[])` as { value: Data }[] : [];
		return json({ ruleSets: Object.fromEntries(rows.map(({ value }) => [value.rid, value])) });
	},
});

export default formatting("/ontology-metadata/api");
export const aiFormatting = formatting("/ai-fde/api");
