import { beforeAll, expect, test } from "bun:test";
import { loadServices } from "../router";
import { admin, sendAs } from "./_as-user";

beforeAll(loadServices);

const objectTypeRid = "ri.ontology.main.object-type.airports";
const code = "ri.ontology.main.property.airports.code";
const city = "ri.ontology.main.property.airports.city";
const primaryKey = { [code]: { type: "string", string: "JFK" } };
const api = "/actions/api/edits-history/actions";

test("object history answers property rid keys with datasource property edits", async () => {
	const rename = async (value: string) =>
		(await sendAs(admin, "POST", "/actions/api/actions/async", {
			actionTypeRid: "ri.actions.main.action-type.modify-airports",
			parameters: { "ri.actions.main.parameter.modify-airports.objectRid": "ri.phonograph2-objects.main.object.airports.JFK", "ri.actions.main.parameter.modify-airports.city": value },
		})).data.actionRid;
	await rename("Before city");
	const actionRid = await rename("After city");
	const valuesOf = (edits: { datasources: Record<string, { properties: Record<string, unknown> }> }) => Object.assign({}, ...Object.values(edits.datasources).map((source) => source.properties));
	const check = (entry: { actionRid: string; edit: { type: string; modify: { edits: never; previousValues: never } } }) => {
		expect(entry.actionRid).toBe(actionRid);
		expect(entry.edit.type).toBe("modify");
		expect(valuesOf(entry.edit.modify.edits)).toEqual({ [city]: { type: "string", string: "After city" } });
		expect(valuesOf(entry.edit.modify.previousValues)).toEqual({ [city]: { type: "string", string: "Before city" } });
	};
	const object = { objectTypeRid, primaryKey };
	check((await sendAs(admin, "POST", `${api}/getObjectEdits`, { object, pageSize: 25, sortOrder: "NEWEST_FIRST" })).data.edits[0]);
	const bulk = (await sendAs(admin, "POST", `${api}/getBulkObjectEdits`, { objectLocators: [object] })).data.edits[0];
	check(bulk.objectEdit);
	expect(bulk.objectLocator).toEqual(object);
	const typed = (await sendAs(admin, "POST", `${api}/getObjectTypeEdits`, { objectTypeRid, filter: { type: "actionRids", actionRids: { actionRids: [actionRid] } } })).data.edits[0];
	check(typed.objectEdit);
	expect(typed.primaryKey).toEqual(primaryKey);
	const other = { objectTypeRid, primaryKey: { [code]: { type: "string", string: "LAX-missing" } } };
	expect((await sendAs(admin, "POST", `${api}/getObjectEdits`, { object: other })).data.edits).toEqual([]);
});
