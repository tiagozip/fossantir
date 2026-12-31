import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);
import codexHub from "../services/codex-hub";
import { fallbackUser, userContext } from "../lib/current-user";

const call = async (method: string, path: string, body?: unknown) => {
	const url = new URL(`http://localhost${path.startsWith(codexHub.prefix) ? path : codexHub.prefix + path}`);
	const response = await dispatch(new Request(url, {
		method,
		...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
	}), url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

test("codex templates register and compile property definitions", async () => {
	const rid = await (await call("POST", "/codex-hub/api/templates", { objectTypeRid: "ri.object-type.test" })).json();
	const spec = {
		parameterizedNode: {
			identifier: { namespace: "com.palantir.codex.template", id: "property-type" },
			children: [],
			parameterizedConfig: { propertyTypeRid: "ri.property.temperature" },
		},
		outputType: "NUMERIC",
	};
	expect((await call("POST", `/templates/${rid}/versions/1.0.0`, spec)).status).toBe(204);
	const stored = await kvGet<{ entries: Array<[string, { versions: Array<[string, unknown]> }]> }>("codex-hub", "templates");
	expect(stored?.entries.find(([key]) => key === rid)?.[1].versions).toEqual([["1.0.0", spec]]);
	expect((await call("POST", `/templates/${rid}/versions/1.0.0`, spec)).status).toBe(409);
	const definition = await (await call("POST", "/templates/definition", { templateRid: rid })).json();
	expect(definition.parameterizedNode.parameterizedConfig.propertyTypeRid).toBe("ri.property.temperature");
	const v2 = await (await call("POST", "/templates/definition/v2", { templateRid: rid })).json();
	expect(v2.versionedCodexTemplate.templateVersion).toBe("1.0.0");
	const locator = { objectTypeId: "sensor", primaryKey: { id: "42" } };
	const compiled = await (await call("POST", "/templates/compile/unresolved", {
		compileRequest: {
			templateDefinition: { type: "registered", registered: { rid, version: "1.0.0" } },
			objectSet: { type: "objectInstances", objectInstances: [locator] },
		},
	})).json();
	const node = compiled.compiledTemplates[0].compiledTemplate.unresolvedNode;
	expect(node.identifier.id).toBe("time-dependent-property");
	expect(node.parameterizedConfig.objectLocator).toEqual(locator);
	for (const type of ["templateToOriginalObject", "templateToSensorObject"]) {
		const templated = await (await call("POST", "/templates/definition/templatize", {
			options: { type },
			parameterizeFrom: { objectTypeRid: "ri.object-type.test" },
			unresolvedNode: node,
		})).json();
		expect(templated.templatizedNode.identifier.id).toBe(type === "templateToSensorObject" ? "root-object-property" : "property-type");
	}
	const permissions = () => call("POST", "/templates/definition/permissions", { templateRid: rid });
	expect((await (await permissions()).json()).canEdit).toBe(true);
	await userContext.run({ ...fallbackUser, id: crypto.randomUUID(), isAdmin: false }, async () => {
		expect((await (await permissions()).json()).canEdit).toBe(false);
		expect((await call("DELETE", `/templates/delete/${rid}`)).status).toBe(403);
	});
	const created = await (await call("POST", "/templates/createAndRegister", {
		objectTypeRid: "ri.object-type.other",
		codexTemplate: spec,
	})).json();
	expect(created.templateVersion).toBe("0.0.0");
	const registered = await (await call("POST", "/templates/definition/v2", { templateRid: created.templateRid })).json();
	expect(registered).toEqual({
		objectTypeRid: "ri.object-type.other",
		versionedCodexTemplate: { ...created, codexTemplate: spec },
	});
	const seriesSpec = { ...spec, parameterizedNode: { ...spec.parameterizedNode, parameterizedConfig: { propertyTypeRid: "ri.ontology.main.property.flights.origin" } } };
	expect((await call("POST", `/templates/${rid}/versions/2`, seriesSpec)).status).toBe(204);
	for (const path of ["/templates/compile", "/templates/compile/v2"]) {
		const result = await (await call("POST", path, { compileRequest: {
			templateDefinition: { registered: { rid, version: "2" } },
			objectSet: { objectInstances: ["1", "2", "missing"].map(pk => ({ objectTypeId: "flights", primaryKey: { flight_id: pk } })) },
		} })).json();
		const entries = result.compiledTemplates;
		expect(entries[0].compiledTemplate.node.identifier.id).toBe("read-series");
		expect(entries[0].compiledTemplate.node.parameterizedConfig.seriesId).toBe("JFK");
		expect(entries[1].compiledTemplate.node.parameterizedConfig.seriesId).toBe("SFO");
		expect(entries[2].compiledTemplate.error.errorName).toBe("TemplateService:TemplateCompileFailed");
	}
	expect((await call("DELETE", `/templates/delete/${created.templateRid}`)).status).toBe(204);
	expect((await call("DELETE", `/templates/delete/${rid}`)).status).toBe(204);
	expect((await call("POST", "/templates/definition", { templateRid: rid })).status).toBe(404);
});
