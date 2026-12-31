import { beforeAll, expect, test } from "bun:test";
import { currentUser } from "../lib/current-user";
import { loadServices } from "../router";
import { call } from "./sec-svc-21-helpers";

beforeAll(loadServices);

const base = "/ontology-metadata/api/ontology/v2";
const main = "ri.ontology.main.ontology.fossantir";
const post = async (path: string, data: unknown) => {
	const response = await call(currentUser(), "POST", `${base}${path}`, data);
	expect(response.status).toBe(200);
	return response.json();
};

test("ontology and entity histories report who changed what, newest first", async () => {
	const apiName = `history${crypto.randomUUID().slice(0, 8)}`;
	const started = Date.now();
	const created = await post("/modify", { objectTypes: { [apiName]: { type: "create", create: { objectType: { apiName } } } } });
	const rid = created.createdObjectTypes[apiName];
	const removed = await post("/modify/uninstall-product", { objectTypes: { [rid]: { type: "delete", rid } } });

	const first = await post(`/${main}/modification/history`, { limit: 1 });
	expect(first.modificationPageItems).toHaveLength(1);
	expect(first.modificationPageItems[0]).toMatchObject({
		ontologyVersion: removed.ontologyVersion,
		previousOntologyVersion: created.ontologyVersion,
		attribution: { author: currentUser().id },
		summary: { affectedObjectTypes: { [rid]: "DELETED" }, affectedLinkTypes: {}, affectedRuleSets: {} },
	});
	expect(Date.parse(first.modificationPageItems[0].attribution.date)).toBeGreaterThanOrEqual(started);
	const second = await post(`/${main}/modification/history`, { limit: 1, pageToken: first.nextPageToken });
	expect(second.modificationPageItems[0]).toMatchObject({ ontologyVersion: created.ontologyVersion, summary: { affectedObjectTypes: { [rid]: "CREATED" } } });

	const entityRid = { type: "objectTypeRid", objectTypeRid: rid };
	const entity = await post("/modification/history/entity", { entityRid, limit: 10, modificationHistoryTypes: ["ENTITY"] });
	expect(entity.entityModificationPageItems.map((item: { ontologyVersion: string }) => item.ontologyVersion)).toEqual([removed.ontologyVersion, created.ontologyVersion]);
	expect(entity.entityModificationPageItems[0].attribution.author).toBe(currentUser().id);
	expect(entity.nextPageToken).toBeNull();
	const page = await post("/modification/history/entity", { entityRid, limit: 1 });
	expect((await post("/modification/history/entity", { entityRid, limit: 1, pageToken: page.nextPageToken })).entityModificationPageItems[0].ontologyVersion).toBe(created.ontologyVersion);
	expect((await post("/modification/history/entity", { entityRid, modificationHistoryTypes: ["ENTITY_METADATA"] })).entityModificationPageItems).toEqual([]);
	expect((await post("/modification/history/entity", { entityRid: { type: "objectTypeRid", objectTypeRid: `${rid}-absent` } })).entityModificationPageItems).toEqual([]);
	expect((await post("/ri.ontology.main.ontology.other/modification/history", {})).modificationPageItems).toEqual([]);
});
