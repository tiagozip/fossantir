import { afterAll, beforeAll, expect, test } from "bun:test";
import { state } from "../lib/compass-state";
import type { CurrentUser } from "../lib/current-user";
import { linkTypeDefs, objectTypeDefs, resources, schemas } from "../lib/store";
import { loadServices } from "../router";
import { call, newUser } from "./sec-svc-21-helpers";

const suffix = crypto.randomUUID().slice(0, 8);
const hidden = `hushed${suffix}`;
const open = `shown${suffix}`;
const column = `salary${suffix}`;
const link = `tie${suffix}`;
const base = "/ontology-metadata/api";
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let owner: CurrentUser;
let stranger: CurrentUser;

const add = (id: string, readers: CurrentUser[]) => {
	const datasetRid = `ri.foundry.main.dataset.${id}`;
	const at = new Date().toISOString();
	const fields = [{ name: "id", type: "STRING", nullable: false }, { name: id === hidden ? column : "note", type: "STRING", nullable: true }];
	resources.push({ rid: datasetRid, name: id, type: "dataset", parent: "ri.compass.main.folder.0", createdBy: owner.id, createdAt: at, updatedAt: at });
	schemas.push({ datasetRid, branchId: "master", fields });
	state.roleGrants[datasetRid] = readers.map((user) => ({ role: "compass:view", principal: { type: "USER" as const, id: user.id } }));
	objectTypeDefs.push({ rid: `ri.ontology.main.object-type.${id}`, id, apiName: id, displayName: id, pluralDisplayName: id, datasetRid, primaryKey: "id", titleProperty: "id", properties: fields } as (typeof objectTypeDefs)[number]);
};

beforeAll(async () => {
	await loadServices();
	[owner, stranger] = await Promise.all(["schema-owner", "schema-stranger"].map((name) => newUser(name)));
	add(hidden, [owner]);
	add(open, [owner, stranger]);
	linkTypeDefs.push({ id: link, rid: `ri.ontology.main.link-type.${link}`, fromObjectType: open, fromKey: "id", toObjectType: hidden, toKey: "id", cardinality: "ONE_TO_MANY", metadata: {} });
});

afterAll(() => {
	for (const id of [hidden, open]) {
		const datasetRid = `ri.foundry.main.dataset.${id}`;
		delete state.roleGrants[datasetRid];
		objectTypeDefs.splice(objectTypeDefs.findIndex((item) => item.id === id), 1);
		schemas.splice(schemas.findIndex((item) => item.datasetRid === datasetRid), 1);
		resources.splice(resources.findIndex((item) => item.rid === datasetRid), 1);
	}
	linkTypeDefs.splice(linkTypeDefs.findIndex((item) => item.id === link), 1);
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

const versions = { [hidden]: "latest" };
const reads: [string, unknown, string][] = [
	["/ontology/ontology/load", {}, column],
	["/ontology/ontology/load", { objectTypes: [hidden] }, column],
	["/ontology/ontology/load/all", {}, column],
	["/ontology/ontology/load/allEntities", {}, link],
	["/ontology/ontology/loadEntities", {}, column],
	["/ontology/ontology/loadMergedRebaseState", {}, column],
	["/ontology/ontology/bulkLoadEntities", { objectTypes: [{ identifier: { objectTypeId: hidden } }] }, column],
	["/ontology/ontology/bulkLoadEntities", { linkTypes: [link] }, link],
	["/ontology/ontology/load/main/latest/loadAllObjectTypes", {}, column],
	["/ontology/ontology/load/datasources", { objectTypes: versions }, column],
	["/ontology/search/v0/objectTypes", { searchText: hidden }, column],
	["/ontology/search/v0/searchObjectTypes", { clause: { type: "objectTypeId", objectTypeId: { exact: hidden } } }, column],
	["/ontology/search/v0/searchLinkTypes", {}, link],
	["/ontology/search/v0/searchActionTypes", { includedActionTypeRids: [`ri.actions.main.action-type.create-${hidden}`] }, column],
	["/ontology/search/v0/searchTitleInCombinedEntityType", { searchText: hidden }, column],
	["/ontology/getLinkMetadataForObjectTypes", { objectTypes: [open] }, link],
	["/ontology/linkTypesForObjectTypes", { objectTypeVersions: { [open]: "latest" } }, link],
	["/ontology/relationsForObjectTypes", { partialObjectTypeVersions: { [open]: "latest" } }, link],
	["/ontology/entityDelegateDataset", { objectTypeId: hidden }, `ri.foundry.main.dataset.${hidden}`],
	["/ontology/entityQueryableSource", { objectTypeId: hidden }, `ri.foundry.main.dataset.${hidden}`],
];
const cases = ["0", "1"].flatMap((enforced) => reads.map(([path, request, secret]) => [enforced, path, request, secret] as const));

test.each(cases)("enforcing %s, %s hides object types the caller cannot read %j", async (enforced, path, request, secret) => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = enforced;
	const read = async (user: CurrentUser) => {
		const response = await call(user, "POST", `${base}${path}`, request);
		return { status: response.status, found: (await response.text()).includes(secret) };
	};
	expect(await read(owner)).toEqual({ status: 200, found: true });
	expect(await read(stranger)).toEqual({ status: 200, found: false });
});

test.each(["0", "1"])("enforcing %s, a readable object type still loads and hidden ones are not counted", async (enforced) => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = enforced;
	const post = async (user: CurrentUser, path: string, request: unknown) => (await call(user, "POST", `${base}${path}`, request)).json();
	const loaded = await post(stranger, "/ontology/ontology/bulkLoadEntities", { objectTypes: [open] });
	expect(loaded.objectTypes.map((item: { objectType: { id: string } }) => item.objectType.id)).toEqual([open]);
	const search = { clause: { type: "objectTypeId", objectTypeId: { text: suffix } } };
	expect((await post(owner, "/ontology/search/v0/searchObjectTypes", search)).totalResults).toBe(2);
	expect((await post(stranger, "/ontology/search/v0/searchObjectTypes", search)).totalResults).toBe(1);
});
