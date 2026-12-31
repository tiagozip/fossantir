import { afterAll, beforeAll, expect, test } from "bun:test";
import { commitCsv, createDatasetAt, toCsv } from "../lib/dataset-write";
import { flush, linkTypeDefs, objectTypeDefs, resources } from "../lib/store";
import { loadServices } from "../router";
import { accessFixture } from "./access-fixture";

const fixture = await accessFixture("links");
const suffix = crypto.randomUUID().replaceAll("-", "");
const created: string[] = [];

const register = (id: string, fields: { name: string; type: string; nullable: boolean }[], rows: unknown[][]) => {
	const datasetRid = createDatasetAt(`/${id}`);
	created.push(datasetRid);
	objectTypeDefs.push({ id, rid: `ri.ontology.main.object-type.${id}`, datasetRid, primaryKey: "id", properties: fields });
	commitCsv(datasetRid, "master", "SNAPSHOT", toCsv(fields.map((field) => field.name), rows), fields);
};

const team = `team_${suffix}`;
const player = `player_${suffix}`;
const link = `link-${suffix}`;

beforeAll(async () => {
	await loadServices();
	register(team, [{ name: "size", type: "INTEGER", nullable: true }, { name: "id", type: "STRING", nullable: false }], [[3, "red"]]);
	register(player, [{ name: "age", type: "INTEGER", nullable: true }, { name: "id", type: "STRING", nullable: false }, { name: "team", type: "STRING", nullable: true }], [[20, "ann", "red"]]);
	linkTypeDefs.push({ id: link, rid: `ri.ontology.main.link-type.${link}`, fromObjectType: team, fromKey: "id", toObjectType: player, toKey: "team", cardinality: "ONE_TO_MANY", metadata: {} } as (typeof linkTypeDefs)[number]);
	await flush();
});

afterAll(async () => {
	linkTypeDefs.splice(linkTypeDefs.findIndex((item) => item.id === link), 1);
	for (const id of [team, player]) objectTypeDefs.splice(objectTypeDefs.findIndex((item) => item.id === id), 1);
	for (const rid of created) resources.splice(resources.findIndex((item) => item.rid === rid), 1);
	await flush();
	fixture.cleanup();
});

test("bulk link locators keep the primary key value when it is not the first property", async () => {
	const { status, data } = await fixture.call(fixture.admin, "PUT", "/object-set-service/api/bulk-links", {
		linksRequests: [{
			directedLinkTypes: [{ linkTypeRid: `ri.ontology.main.link-type.${link}`, linkSide: "SOURCE" }],
			objects: { type: "objects", objects: [{ type: "objectRid", objectRid: `ri.phonograph2-objects.main.object.${team}.red` }] },
		}],
	});
	expect(status).toBe(200);
	const [found] = data.results[0].links;
	expect(Object.values(found.link.objectSideA.objectLocatorV2.objectPrimaryKey)).toEqual([{ type: "string", string: "red" }]);
	expect(Object.values(found.link.objectSideB.objectLocatorV2.objectPrimaryKey)).toEqual([{ type: "string", string: "ann" }]);
});
