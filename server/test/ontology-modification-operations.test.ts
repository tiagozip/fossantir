import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";
import { kvGet } from "../db";
import { state as compassState } from "../lib/compass-state";
import { trashedRids } from "../services/compass";
import { allObjectTypes } from "../services/ontology-metadata";

beforeAll(async () => {
	await loadServices();
});

const call = async (method: string, path: string, input: unknown = {}) => {
	const url = new URL(`http://localhost/ontology-metadata/api${path}`);
	const response = await dispatch(new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: JSON.stringify(input),
	}), url, url.pathname);
	if (!response) throw new Error(`unhandled ${path}`);
	return { status: response.status, data: await response.json() };
};

const main = "ri.ontology.main.ontology.fossantir";

test("ontology settings update and load round trip while bulk filters unknown ontologies", async () => {
	const original = (await call("POST", "/ontology/v2/load")).data;
	const updated = await call("POST", `/ontology/v2/update/${main}`, { ontologyAdminConfig: { suggestProjectsPermissionModel: true } });
	expect(updated.data.ontologyAdminConfig.suggestProjectsPermissionModel).toBe(true);
	const loaded = await call("POST", "/ontology/v2/load", { ontologyRid: main });
	expect(loaded.data.ontologyAdminConfig.suggestProjectsPermissionModel).toBe(true);
	const bulk = await call("POST", "/ontology/v2/load/bulk", { ontologyRids: [main, "missing"] });
	expect(Object.keys(bulk.data.ontologies)).toEqual([main]);
	expect((await call("POST", "/ontology/v2/load", { ontologyRid: "missing" })).status).toBe(404);
	await call("POST", `/ontology/v2/update/${main}`, { ontologyAdminConfig: original.ontologyAdminConfig });
});

test("ontology registry creates isolated metadata records and deletes only requested records", async () => {
	const apiName = `sandbox${crypto.randomUUID().slice(0, 8)}`;
	const created = await call("POST", "/ontology/v2/create", { apiName, displayName: "Sandbox" });
	expect(created.status).toBe(200);
	const rid = created.data.ontologyRid;
	expect(rid).not.toBe(main);
	const persisted = await kvGet<Record<string, { apiName: string }>>("ontology-registry", "records");
	expect(persisted?.[rid]?.apiName).toBe(apiName);
	await call("POST", `/ontology/v2/update/${rid}`, { displayName: "Updated", currentOntologyVersion: "cannot-overwrite" });
	const loaded = await call("POST", "/ontology/v2/load", { ontologyRid: rid });
	expect(loaded.data.displayName).toBe("Updated");
	expect(loaded.data.apiName).toBe(apiName);
	expect((await call("POST", `/ontology/v2/update/missing`, { displayName: "Missing" })).status).toBe(404);
	expect(loaded.data.currentOntologyVersion).not.toBe("cannot-overwrite");
	const bulk = await call("POST", "/ontology/v2/load/bulk", { ontologyRids: [rid, "missing"] });
	expect(Object.keys(bulk.data.ontologies)).toEqual([rid]);
	expect((await call("POST", `/ontology/v2/delete/${rid}`)).data.deleted).toBe(true);
	expect((await kvGet<Record<string, unknown>>("ontology-registry", "records"))?.[rid]).toBeUndefined();
	expect((await call("POST", `/ontology/v2/delete/${rid}`)).data.deleted).toBe(false);
	expect((await call("POST", "/ontology/v2/load", { ontologyRid: rid })).status).toBe(404);
	expect((await call("POST", "/ontology/v2/load", { ontologyRid: main })).status).toBe(200);
});

test("dry run validates without mutating and history records the subsequent modification", async () => {
	const suffix = crypto.randomUUID().slice(0, 8);
	const apiName = `unique${suffix}`;
	const request = { objectTypes: { [apiName]: { type: "create", create: { objectType: { apiName } } } } };
	expect((await call("POST", "/ontology/v2/modify/dry-run", { modificationRequest: request })).data.type).toBe("success");
	expect(allObjectTypes().some((entity) => entity.apiName === apiName)).toBe(false);
	const before = (await call("POST", "/ontology/v2/load")).data.currentOntologyVersion;
	const modified = await call("POST", "/ontology/v2/modify", request);
	const rid = modified.data.createdObjectTypes[apiName] as string;
	expect(modified.data.ontologyVersion).not.toBe(before);
	const duplicate = await call("POST", "/ontology/v2/modify/dry-run", { modificationRequest: request });
	expect(duplicate.data.type).toBe("error");
	const history = await call("POST", `/ontology/v2/${main}/modification/history/entity`, { entityRids: [rid] });
	expect(history.data.entityModificationPageItems[0]).toMatchObject({ entityRid: rid, changeType: "CREATED" });
	const unrelated = await call("POST", `/ontology/v2/${main}/modification/history/entity`, { entityRids: [`ri.ontology.main.object-type.missing-${suffix}`] });
	expect(unrelated.data.entityModificationPageItems).toEqual([]);
	const uniqueness = await call("POST", `/ontology/v2/${main}/modification/check-uniqueness`, { uniqueIdentifiers: [apiName, `free-${suffix}`] });
	expect(uniqueness.data.conflicts).toEqual([apiName]);
	const available = await call("POST", `/ontology/v2/${main}/modification/check-uniqueness`, { uniqueIdentifiers: [`free-${suffix}`] });
	expect(available.data.conflicts).toEqual([]);
	const uninstall = await call("POST", "/ontology/v2/modify/uninstall-product", { objectTypes: { [rid]: { type: "delete", rid } } });
	expect(uninstall.data.ontologyVersion).not.toBe(modified.data.ontologyVersion);
	expect(allObjectTypes().some((entity) => entity.rid === rid)).toBe(false);
	const deletedHistory = await call("POST", `/ontology/v2/${main}/modification/history/entity`, { entityRids: [rid] });
	expect(deletedHistory.data.entityModificationPageItems.map((item: { changeType: string }) => item.changeType)).toEqual(["DELETED", "CREATED"]);
	expect((await call("POST", "/ontology/v2/modify/uninstall-product", request)).status).toBe(400);
});

test("trash, untrash and compass tag updates change shared state", async () => {
	const rid = `ri.ontology.main.object-type.trash-${crypto.randomUUID().slice(0, 8)}`;
	await call("POST", "/ontology/v2/modify", { objectTypes: { [rid]: { type: "create", create: { objectType: { apiName: rid.split(".").at(-1) } } } } });
	expect(allObjectTypes().some((entity) => entity.rid === rid)).toBe(true);
	const tag = compassState.tags[0].rid;
	const tagged = await call("PUT", "/ontology/v2/updateEntityCompassTags", { operations: { [rid]: { [tag]: "ADD" } } });
	expect(tagged.data.results[rid].tagSet).toEqual([tag]);
	expect(compassState.tagged[rid]).toEqual([tag]);
	expect((await kvGet<{ tagged: Record<string, string[]> }>("compass", "state"))?.tagged[rid]).toEqual([tag]);
	const trash = await call("POST", "/ontology/v2/trash", { entityRids: [rid] });
	expect(trash.data.outcomes[0].nonDefaultBranchEntityTrashedInPlace.entityRids).toEqual([rid]);
	expect(allObjectTypes().some((entity) => entity.rid === rid)).toBe(false);
	expect(trashedRids.has(rid)).toBe(true);
	expect(await kvGet<string[]>("compass", "trash")).toContain(rid);
	const untrash = await call("POST", "/ontology/v2/untrash", { entityRids: [rid] });
	expect(untrash.data.outcomes[0].untrashedOnExistingBranch.entityRids).toEqual([rid]);
	expect(allObjectTypes().some((entity) => entity.rid === rid)).toBe(true);
	expect(trashedRids.has(rid)).toBe(false);
	expect(await kvGet<string[]>("compass", "trash")).not.toContain(rid);
	const removed = await call("PUT", "/ontology/v2/updateEntityCompassTags", { operations: { [rid]: { [tag]: "REMOVE" } } });
	expect(removed.data.results[rid].tagSet).toEqual([]);
	expect(compassState.tagged[rid]).toEqual([]);
	expect((await kvGet<{ tagged: Record<string, string[]> }>("compass", "state"))?.tagged[rid]).toEqual([]);
	await call("POST", "/ontology/v2/modify/uninstall-product", { objectTypes: { [rid]: { type: "delete", rid } } });
});
