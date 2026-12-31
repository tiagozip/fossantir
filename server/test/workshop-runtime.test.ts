import { expect, test } from "bun:test";
import type { Service } from "../router";
import actions from "../services/actions";
import objectSets from "../services/object-set-service";
import workshop from "../services/workshop";

const call = async (service: Service, path: string, method = "POST", data: unknown = {}) => {
	const url = new URL(`http://localhost${path}`);
	const response = await service.handle({ url, path: url.pathname, method, req: new Request(url, { method }), body: async () => data });
	if (!response) throw new Error(`unhandled ${path}`);
	return { status: response.status, data: await response.json() };
};
const ok = async (service: Service, path: string, method = "POST", data: unknown = {}) => {
	const response = await call(service, path, method, data);
	expect(response.status).toBe(200);
	return response.data;
};
const city = (page: { results: { properties: Record<string, { string?: string }> }[] }, code: string) =>
	page.results.find((item) => item.properties["ri.ontology.main.property.airports.code"]?.string === code)?.properties["ri.ontology.main.property.airports.city"]?.string;

test("a published workshop app reads live widget objects and runs its button action", async () => {
	const objectSet = { type: "base", base: { objectTypeId: "airports" } };
	const action = {
		actionTypeRid: "ri.actions.main.action-type.modify-airports",
		parameters: {
			"ri.actions.main.parameter.modify-airports.objectRid": "ri.phonograph2-objects.main.object.airports.JFK",
			"ri.actions.main.parameter.modify-airports.city": `Queens ${crypto.randomUUID()}`,
		},
	};
	const definition = {
		widgets: {
			airports: { widgetType: "oa-object-list", config: { objectSet: { type: "variable", variable: { variableId: "airports" } } } },
			rename: { widgetType: "oa-button-group", config: { buttons: [{ action: { templateId: "rename-jfk", oneClickSubmit: true } }] } },
		},
		variableDefinitions: { airports: { type: "objectSet", objectSet: { type: "static", static: objectSet } } },
		templatedValues: { actions: { "rename-jfk": action } },
		derivedProperties: {},
		layout: { baseLayer: { id: "main", displayName: "Main", layoutDefinition: { type: "rowV1", rowV1: { rows: [] } } }, layers: [], pages: [] },
		routeDefinition: { routeParams: [] },
	};
	const created = await ok(workshop, "/carbon-server/api/modules/v2", "POST", { defaultName: "Airport operations", parentFolderRid: "ri.compass.main.folder.proj-demo", initialization: { fromDefinition: { definition, metadata: {} } } });
	const rid = created.module.rid;
	expect((await call(workshop, `/carbon-server/api/modules/v2/${rid}/versions-published`)).status).toBe(404);
	await ok(workshop, `/carbon-server/api/modules/${rid}/versions/0.0.1/publish`);
	const runtime = (await ok(workshop, `/carbon-server/api/modules/v2/${rid}/versions-published`)).module;
	expect(runtime.publishedVersion).toBe("0.0.1");
	const widgets = runtime.definition.widgets;
	const variable = runtime.definition.variableDefinitions[widgets.airports.config.noChange.config.objectSet.variable.variableId];
	const request = { objectSet: variable.objectSet.static, propertySet: {}, pageSize: 1000 };
	const before = await ok(objectSets, "/object-set-service/api/objectSets/objects/top/initial", "PUT", request);
	expect(city(before, "JFK")).toBe("New York");
	const button = widgets.rename.config.noChange.config.buttons[0].action;
	const configured = runtime.definition.templatedValues.actions[button.templateId];
	const applied = await ok(actions, "/actions/api/actions", "POST", configured);
	expect(applied.actionRid).toStartWith("ri.actions.main.action.");
	const after = await ok(objectSets, "/object-set-service/api/objectSets/objects/top/initial", "PUT", request);
	expect(city(after, "JFK")).toBe(action.parameters["ri.actions.main.parameter.modify-airports.city"]);
	await ok(actions, "/actions/api/actions", "POST", { ...configured, parameters: { ...configured.parameters, "ri.actions.main.parameter.modify-airports.city": "New York" } });
});
