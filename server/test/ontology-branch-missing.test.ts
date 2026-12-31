import { expect, test } from "bun:test";

import { conjureRequest } from "./helpers/conjure-request";

const ontologyRid = "ri.ontology.main.ontology.fossantir";
const api = "/ontology-metadata/api/ontology/branch";

const call = (method: string, path: string, body: unknown = {}) =>
	conjureRequest(method, `${api}${path}`, body);

const branch = async () => {
	const created = await call("POST", `/${ontologyRid}/createBranch`, {
		displayName: `branch-${crypto.randomUUID()}`,
	});
	return (await created.json()).ontologyBranchRid as string;
};

const operations = (rid: string): [string, string, unknown][] => [
	["PUT", `/setLock/${rid}`, { isLocked: true }],
	[
		"PUT",
		"/setBranchOrganizationMarkings",
		{ organizationRidByOntologyBranchRid: { [rid]: "organization" } },
	],
	["POST", `/${rid}/merge/dry-run`, {}],
	["POST", `/${rid}/discardChangesV2`, {}],
	["POST", `/${ontologyRid}/${rid}/discardChanges`, {}],
	["PUT", `/service-branch/merge/${rid}`, {}],
];

test("branch writes refuse a branch that does not exist and accept one that does", async () => {
	const missing = `ri.ontology.main.branch.${crypto.randomUUID()}`;
	for (const [method, path, body] of operations(missing)) {
		const response = await call(method, path, body);
		expect([path, response.status]).toEqual([path, 404]);
		expect((await response.json()).errorName).toBe("OntologyBranch:NotFound");
	}
	for (const [method, path, body] of operations(await branch()))
		expect([path, (await call(method, path, body)).status]).toEqual([path, 200]);
});

test("organization markings change no branch when one of them is missing", async () => {
	const rid = await branch();
	const response = await call("PUT", "/setBranchOrganizationMarkings", {
		organizationRidByOntologyBranchRid: {
			[rid]: "organization",
			[`ri.ontology.main.branch.${crypto.randomUUID()}`]: "organization",
		},
	});
	expect(response.status).toBe(404);
	const markings = await (await call("POST", `/load/${rid}/markings`)).json();
	expect(markings.organizationMarkings).toEqual([]);
});

test("loading by version finds the branch the version came from", async () => {
	const rids = [await branch(), await branch()];
	const versions = new Set<string>();
	for (const rid of rids) {
		const loaded = await (await call("POST", `/load/${rid}`)).json();
		versions.add(loaded.currentOntologyVersion);
		const found = await call("POST", "/load/version", {
			ontologyVersion: loaded.currentOntologyVersion,
		});
		expect((await found.json()).rid).toBe(rid);
	}
	expect(versions.size).toBe(2);
});
