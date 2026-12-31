import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (method: string, path: string, body?: unknown, query = "") => {
	const url = new URL(`http://localhost/codex-hub/api${path}${query}`);
	const response = await dispatch(
		new Request(url, {
			method,
			...(body === undefined
				? {}
				: {
						body: typeof body === "string" ? body : JSON.stringify(body),
						headers: { "content-type": "application/json" },
					}),
		}),
		url,
		url.pathname,
	);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

const json = async (method: string, path: string, body?: unknown, query = "") => {
	const response = await call(method, path, body, query);
	expect(response.status).toBeGreaterThanOrEqual(200);
	expect(response.status).toBeLessThan(300);
	return response.status === 204 ? undefined : response.json();
};

const spec = (property: string) => ({
	parameterizedNode: {
		identifier: { namespace: "com.fossantir.template", id: "property-type" },
		children: [],
		parameterizedConfig: { propertyTypeRid: property },
	},
	outputType: "STRING",
});

test("legacy TemplateService operations persist, query, version and render templates", async () => {
	const namespaceRid = `ri.namespace.${crypto.randomUUID()}`;
	const created = await json("POST", "/templatev2", {
		namespaceRid,
		templateVersion: "1",
		codexTemplate: spec("name"),
	});
	const rid = created.templateRid;
	expect(created.templateVersion).toBe("1");

	expect((await json("GET", "/template")).map((item: { templateRid: string }) => item.templateRid)).toContain(rid);
	expect((await json("GET", "/templates")).map((item: { templateRid: string }) => item.templateRid)).toContain(rid);
	expect((await json("GET", `/template/${rid}`)).latestVersion).toBe("1");
	expect((await json("GET", `/templates/${rid}`)).defaultVersion).toBe("1");
	expect((await json("GET", `/template/${rid}/1`)).codexTemplate.outputType).toBe("STRING");
	expect((await json("GET", `/templates/${rid}/versions/1`)).spec.parameterizedNode.parameterizedConfig.propertyTypeRid).toBe("name");

	const batch = await json("PUT", "/batch/templates", { templateRids: [rid, "missing"] });
	expect(batch.map((item: { templateRid: string }) => item.templateRid)).toEqual([rid]);
	const batchV2 = await json("PUT", "/batch/templates/v2", [rid]);
	expect(batchV2[0].latestVersion).toBe("1");
	expect((await json("POST", "/template/versions", { templateRids: [rid] }))[rid]).toEqual(["1"]);
	expect((await json("POST", "/templates-batchGetVersions", { templateRids: [rid] })).templates[0].templateVersion).toBe("1");
	expect((await json("GET", `/templates/namespace/${namespaceRid}`))[0].templateRid).toBe(rid);

	await json("POST", `/template/${rid}/1/status`, { status: "BLACKLISTED" });
	expect((await json("GET", `/template/${rid}/status`)).statuses[0].status).toBe("BLACKLISTED");
	await json("POST", `/template/${rid}/1/default`);
	expect((await json("GET", `/template/${rid}`)).defaultVersion).toBe("1");
	await userContext.run({ ...fallbackUser, id: crypto.randomUUID(), isAdmin: false }, async () => {
		expect((await call("POST", `/template/${rid}/1/default`)).status).toBe(403);
		expect((await call("POST", `/template/${rid}/1/status`, { status: "ACTIVE" })).status).toBe(403);
		expect(await json("GET", "/template/can-export")).toEqual({ canExport: false, templateCount: 0 });
	});
	const persisted = await kvGet<{ entries: Array<[string, { defaultVersion: string; statuses: Record<string, string> }]> }>("codex-hub", "templates");
	expect(persisted?.entries.find(([key]) => key === rid)?.[1]).toMatchObject({
		defaultVersion: "1",
		statuses: { "1": "BLACKLISTED" },
	});
	const rendered = await json("POST", `/template/${rid}/1/render`, {
		alias: "customer",
		parameterSet: { parameters: { region: "west" } },
	});
	expect(JSON.parse(rendered.code)).toMatchObject({ alias: "customer", parameters: { region: "west" } });
	expect((await json("GET", "/template/can-export")).templateCount).toBeGreaterThan(0);
	expect((await json("GET", "/template/recent")).some((item: { templateRid: string }) => item.templateRid === rid)).toBe(true);
	expect((await json("GET", "/templates-getRecent")).some((item: { templateRid: string }) => item.templateRid === rid)).toBe(true);

	await json("POST", `/templateV2/${rid}`, { objectTypeRid: "ri.object.updated", version: "2", spec: spec("email") });
	expect((await json("GET", `/template/${rid}/2`)).objectTypeRid).toBe("ri.object.updated");
	await json("POST", `/templates/${rid}`, { objectTypeRid: namespaceRid });
	expect((await json("GET", `/templates/${rid}`)).objectTypeRid).toBe(namespaceRid);

	const imported = await json("POST", "/templatev2/import/from-file/json", {
		namespaceRid,
		version: "7",
		template: spec("imported"),
	}, "?parent=folder&filename=template.json");
	expect((await json("GET", `/template/${imported.templateRid}/7`)).spec).toEqual(spec("imported"));

	const v3Rid = await json("POST", "/templates", { objectTypeRid: namespaceRid });
	expect(typeof v3Rid).toBe("string");
	await json("POST", `/templates/${v3Rid}/versions/3`, spec("registered"));
	expect((await json("GET", `/templates/${v3Rid}/versions/3`)).spec.outputType).toBe("STRING");

	const registered = await json("POST", "/templates/createAndRegister", { objectTypeRid: namespaceRid, codexTemplate: spec("registered") });
	const definition = await json("POST", "/templates/definition", { templateRid: registered.templateRid });
	expect(definition.outputType).toBe("STRING");
	expect((await json("POST", "/templates/definition/v2", { templateRid: registered.templateRid })).versionedCodexTemplate.templateVersion).toBe("0.0.0");
	expect((await json("POST", "/templates/definition/permissions", { templateRid: registered.templateRid })).canEdit).toBe(true);
	const unresolvedNode = { identifier: { namespace: "com.fossantir.template", id: "time-dependent-property" }, children: [], parameterizedConfig: { propertyTypeRid: "name" } };
	expect((await json("POST", "/templates/definition/templatize", { unresolvedNode, parameterizeFrom: {}, options: { type: "templateToOriginalObject" } })).templatizedNode.parameterizedConfig.propertyTypeRid).toBe("name");
	for (const path of ["/templates/compile", "/templates/compile/unresolved", "/templates/compile/v2"]) {
		const result = await json("POST", path, { compileRequest: { templateDefinition: { registered: { rid: registered.templateRid, version: "0.0.0" } }, objectSet: { objectInstances: [{ objectTypeId: "customer", primaryKey: { id: "1" } }] } } });
		expect(result.compiledTemplates).toHaveLength(1);
	}

	expect((await call("DELETE", `/templates/delete/${registered.templateRid}`)).status).toBe(204);
	expect((await call("DELETE", `/templates/${v3Rid}`)).status).toBe(204);
	expect((await call("DELETE", `/template/${imported.templateRid}`)).status).toBe(204);
	expect((await call("DELETE", `/template/${rid}`)).status).toBe(204);
});
