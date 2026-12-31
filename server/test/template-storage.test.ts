import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";
import codexHub from "../services/codex-hub";

const call = async (method: string, path: string, body?: unknown) => {
	const url = new URL(`http://localhost${codexHub.prefix}${path}`);
	const response = await dispatch(
		new Request(url, {
			method,
			...(body === undefined ? {} : {
				body: JSON.stringify(body),
				headers: { "content-type": "application/json" },
			}),
		}),
		url,
		url.pathname,
	);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

test("template storage creates, versions, batches, reads specs and deletes", async () => {
	await loadServices();
	const created = await call("POST", "/template-storage/templates", {
		objectTypeRid: "ri.ontology.main.object-type.storage-test",
	});
	expect(created.status).toBe(200);
	const rid = await created.json();
	const spec = {
		parameterizedNode: {
			identifier: { id: "property-type", namespace: "com.palantir.codex.template" },
			children: [],
			parameterizedConfig: { propertyTypeRid: "ri.property.test" },
		},
		outputType: "NUMERIC",
	};
	const registered = await call(
		"POST",
		`/template-storage/templates/${rid}/versions/1.2.3`,
		spec,
	);
	expect(registered.status).toBe(204);
	const stored = await kvGet<{ entries: Array<[string, { versions: Array<[string, unknown]> }]> }>("codex-hub", "templates");
	expect(stored?.entries.find(([key]) => key === rid)?.[1].versions).toEqual([["1.2.3", spec]]);
	const info = await (await call("GET", `/template-storage/templates/${rid}`)).json();
	expect(info).toMatchObject({ templateRid: rid, latestVersion: "1.2.3" });
	expect(info.versions).toEqual(["1.2.3"]);
	const batch = await (
		await call("POST", "/template-storage/templates/batch", { templateRids: [rid, "missing"] })
	).json();
	expect(batch).toEqual({ [rid]: info });
	const legacy = await (
		await call("POST", "/template-storage/template/spec", {
			templateRid: rid,
			templateVersion: "1.2.3",
		})
	).json();
	expect(legacy.outputType).toBe("NUMERIC");
	const v2 = await (
		await call("POST", "/template-storage/template/spec/v2", {
			templateRid: rid,
			templateVersion: "1.2.3",
		})
	).json();
	expect(v2).toEqual({
		objectTypeRid: info.objectTypeRid,
		versionedCodexTemplate: { templateRid: rid, templateVersion: "1.2.3", codexTemplate: spec },
	});
	expect((await call("POST", `/template-storage/templates/${rid}/versions/1.2.3`, spec)).status).toBe(409);
	const newerSpec = { ...spec, outputType: "STRING" };
	expect((await call("POST", `/template-storage/templates/${rid}/versions/2.0.0`, newerSpec)).status).toBe(204);
	expect(await (await call("POST", "/template-storage/template/spec", { templateRid: rid })).json()).toEqual(newerSpec);
	expect(await (await call("POST", "/template-storage/template/spec", { templateRid: rid, templateVersion: "1.2.3" })).json()).toEqual(spec);
	expect((await call("POST", "/template-storage/template/spec/v2", { templateRid: rid, templateVersion: "missing" })).status).toBe(404);
	expect((await call("POST", "/template-storage/templates/batch", { templateRids: "invalid" })).status).toBe(400);
	expect((await call("POST", `/template-storage/templates/${rid}/versions/3.0.0`, { outputType: "BOOLEAN" })).status).toBe(400);
	const unchanged = await (await call("GET", `/template-storage/templates/${rid}`)).json();
	expect(unchanged.latestVersion).toBe("2.0.0");
	expect(unchanged.versions).toEqual(["1.2.3", "2.0.0"]);
	expect(await (await call("POST", "/template-storage/template/spec", { templateRid: rid })).json()).toEqual(newerSpec);
	const deleted = await call("DELETE", `/template-storage/delete/${rid}`);
	expect(deleted.status).toBe(204);
	expect((await call("GET", `/template-storage/templates/${rid}`)).status).toBe(404);
	expect((await call("POST", "/template-storage/template/spec", { templateRid: rid })).status).toBe(404);
	const remaining = await kvGet<{ entries: Array<[string, unknown]> }>("codex-hub", "templates");
	expect(remaining?.entries.some(([key]) => key === rid)).toBe(false);
});

test("template storage keeps template identities isolated when versions overlap", async () => {
	await loadServices();
	const rids = [];
	for (const outputType of ["STRING", "BOOLEAN"]) {
		const rid = await (await call("POST", "/template-storage/templates", { objectTypeRid: `ri.ontology.main.object-type.${outputType.toLowerCase()}` })).json();
		rids.push(rid);
		expect((await call("POST", `/template-storage/templates/${rid}/versions/1.0.0`, {
			parameterizedNode: { identifier: { id: "constant" }, children: [] },
			outputType,
		})).status).toBe(204);
	}
	expect(rids[0]).not.toBe(rids[1]);
	const batch = await (await call("POST", "/template-storage/templates/batch", { templateRids: rids })).json();
	expect(Object.keys(batch).sort()).toEqual([...rids].sort());
	for (const [index, rid] of rids.entries()) {
		expect(batch[rid].templateRid).toBe(rid);
		expect(batch[rid].objectTypeRid).toBe(`ri.ontology.main.object-type.${index === 0 ? "string" : "boolean"}`);
		expect((await (await call("POST", "/template-storage/template/spec/v2", { templateRid: rid, templateVersion: "1.0.0" })).json()).versionedCodexTemplate.codexTemplate.outputType).toBe(index === 0 ? "STRING" : "BOOLEAN");
	}
	expect((await call("DELETE", `/template-storage/delete/${rids[0]}`)).status).toBe(204);
	expect(Object.keys(await (await call("POST", "/template-storage/templates/batch", rids)).json())).toEqual([rids[1]]);
	expect((await call("GET", `/template-storage/templates/${rids[1]}`)).status).toBe(200);
	expect((await call("DELETE", `/template-storage/delete/${rids[1]}`)).status).toBe(204);
});
