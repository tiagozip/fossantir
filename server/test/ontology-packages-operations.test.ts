import { expect, test } from "bun:test";
import packages from "../services/ontology-packages";
import { updatePackage } from "../lib/ontology-permission-projects";

const call = async (method: string, path: string, input: unknown = {}) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await packages.handle({ path: url.pathname, method, url, req: new Request(url, { method }), body: async () => input });
	if (!response) throw new Error(`unhandled ${path}`);
	return { status: response.status, data: await response.json() };
};

test("create, list, batch load and resolve owner and member entities", async () => {
	const suffix = crypto.randomUUID();
	const ontology = `ri.ontology.main.ontology.${suffix}`;
	const other = `ri.ontology.main.ontology.other-${suffix}`;
	const owner = { type: "compassProject", compassProject: `ri.compass.main.project.${suffix}` };
	const secondOwner = { type: "compassProject", compassProject: `ri.compass.main.project.other-${suffix}` };
	const invalid = await call("PUT", `/ontology/packages/${ontology}/create`, { owningResource: { type: "compassProject" } });
	expect(invalid.status).toBe(400);
	const first = await call("PUT", `/ontology/packages/${ontology}/create`, { owningResource: owner });
	expect(first.status).toBe(200);
	const rid = first.data.packageRid as string;
	expect((await call("PUT", `/ontology/packages/${ontology}/create`, { owningResource: owner })).data.packageRid).toBe(rid);
	const second = (await call("PUT", `/ontology/packages/${ontology}/create`, { owningResource: secondOwner })).data.packageRid as string;
	const third = (await call("PUT", `/ontology/packages/${other}/create`, { owningResource: owner })).data.packageRid as string;
	expect(second).not.toBe(rid);
	const listed = await call("GET", `/ontology/packages/${ontology}/packages`);
	expect(Object.keys(listed.data.packages)).toContain(rid);
	expect(Object.keys(listed.data.packages)).toContain(second);
	expect(Object.keys(listed.data.packages)).not.toContain(third);
	const batch = await call("POST", "/ontology/packages/batchGetPackages", { packageRids: [rid, third, "missing"] });
	expect(Object.keys(batch.data.packages)).toEqual([rid, third]);
	const owners = await call("PUT", "/ontology/packages/packagesForOwningResources", { owningResources: [secondOwner] });
	expect(Object.keys(owners.data.packages)).toEqual([second]);
	const entity = `ri.ontology.main.object-type.${suffix}`;
	await updatePackage(rid, { entitiesToAdd: [entity] });
	expect((await call("GET", `/ontology/packages/${rid}/entities`)).data.entityRids).toEqual([entity]);
	expect((await call("GET", `/ontology/packages/${second}/entities`)).data.entityRids).toEqual([]);
});
