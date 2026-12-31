import { beforeAll, expect, test } from "bun:test";
import { loadServices } from "../router";
import { admin, person, sendAs } from "./_as-user";

beforeAll(loadServices);

const api = "/actions/api/scenarios";
const airports = "ri.ontology.main.object-type.airports";
const jfk = "ri.phonograph2-objects.main.object.airports.JFK";

test("scenario summaries return the unions the workshop and function previews visit", async () => {
	const { scenarioRid } = (await sendAs(admin, "POST", `${api}/create-scenario`, {})).data;
	for (const city of ["First city", "Second city"])
		await sendAs(admin, "POST", "/actions/api/actions/async", {
			actionTypeRid: "ri.actions.main.action-type.modify-airports",
			parameters: { "ri.actions.main.parameter.modify-airports.objectRid": jfk, "ri.actions.main.parameter.modify-airports.city": city },
			scenarioRid,
		});
	const types = await sendAs(admin, "POST", `${api}/get-scenario-edited-entity-types`, { scenarioRid });
	expect(types.data.entityTypeRids).toEqual([{ type: "objectTypeRid", objectTypeRid: airports }]);
	const entities = (entityTypeRid: unknown) => sendAs(admin, "POST", `${api}/get-scenario-edited-entities`, { scenarioRid, entityTypeRid, pageSize: 1000 });
	expect((await entities(types.data.entityTypeRids[0])).data).toEqual({ data: { type: "objectRids", objectRids: [jfk] }, nextPageToken: null });
	expect((await entities({ type: "objectTypeRid", objectTypeRid: "ri.ontology.main.object-type.other" })).data.data.objectRids).toEqual([]);
	expect((await entities({ type: "linkTypeRid", linkTypeRid: "ri.ontology.main.relation.other" })).data.data).toEqual({ type: "linkedObjectPairs", linkedObjectPairs: [] });
	const { edits } = (await sendAs(admin, "POST", `${api}/get-scenario-edits`, { scenarioRid })).data;
	expect(edits).toHaveLength(2);
	expect(edits[1]).toEqual({
		type: "modifyObject",
		modifyObject: {
			objectLocator: { objectTypeId: "airports", primaryKey: { code: { type: "string", string: "JFK" } } },
			properties: { city: { type: "string", string: "Second city" } },
		},
	});
	expect((await sendAs(person("outsider"), "POST", `${api}/get-scenario-edits`, { scenarioRid })).status).toBe(404);
});
