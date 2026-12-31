import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
const project = `ri.compass.main.folder.tpl-${suffix}`;
const dataset = `ri.foundry.main.dataset.tpl-${suffix}`;
let author: CurrentUser;
let outsider: CurrentUser;

const user = async (name: string): Promise<CurrentUser> => {
	const { id, username } = await createUser({ username: `${name}-${suffix}`, isAdmin: false });
	return { id, username, displayName: username, email: "", isAdmin: false };
};

const call = async (as: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const response = await userContext.run(as, () => dispatch(req, url, url.pathname));
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

const read = async (as: CurrentUser, method: string, path: string, data?: unknown) => {
	const response = await call(as, method, path, data);
	expect(response.status).toBe(200);
	return response.json();
};

const template = (codeTemplate: string, extra: Record<string, unknown> = {}) => ({
	title: `template ${suffix}`,
	contents: { type: "code", code: { codeTemplate, codeLanguage: "PYTHON", shouldPersist: false } },
	columns: [],
	inputDatasets: [],
	parameters: [],
	parentFolderRid: project,
	status: "UNRELEASED",
	isDefault: true,
	...extra,
});

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	author = await user("tpl-author");
	outsider = await user("tpl-outsider");
	const time = new Date().toISOString();
	const common = { createdBy: author.id, createdAt: time, updatedAt: time };
	resources.push({ rid: project, name: `tpl-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", ...common });
	resources.push({ rid: dataset, name: `tpl-${suffix}`, type: "dataset", parent: project, ...common });
	await loadServices();
});

afterAll(() => {
	for (const rid of [project, dataset]) {
		const index = resources.findIndex((resource) => resource.rid === rid);
		if (index >= 0) resources.splice(index, 1);
	}
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("saving a version that is not the default leaves the default in place", async () => {
	const { rid } = await read(author, "POST", "/vector/api/templates", template("one", { commitMessage: "first" }));
	const second = await read(author, "POST", `/vector/api/templates/${rid}`, template("two", { isDefault: false, commitMessage: "second" }));
	expect(second.version).toBe(2);
	expect((await read(author, "GET", `/vector/api/templates/${rid}`)).version).toBe(1);
	expect((await read(author, "GET", `/vector/api/templates/${rid}/versions/2`)).contents.code.codeTemplate).toBe("two");
	const listed = await read(author, "GET", `/vector/api/template/${rid}/status`);
	expect(listed.defaultVersion).toBe(1);
	const messages = listed.statuses.map((entry: { version: number; commitMessage: string; createdBy: string }) => [entry.version, entry.commitMessage, entry.createdBy]);
	expect(messages.sort()).toEqual([[1, "first", author.id], [2, "second", author.id]]);
	expect((await read(author, "POST", `/vector/api/template/${rid}/2/default`)).version).toBe(2);
	expect((await read(author, "GET", `/vector/api/templates/${rid}/versions/1`)).isDefault).toBe(false);
	const third = await read(author, "POST", `/vector/api/templates/${rid}`, template("three"));
	expect(third.version).toBe(3);
	expect((await read(author, "GET", `/vector/api/templates/${rid}/versions/2`)).isDefault).toBe(false);
	expect((await read(author, "GET", `/vector/api/templates/${rid}`)).version).toBe(3);
	expect((await call(author, "POST", `/vector/api/template/${rid}/3/status`, { status: "NOPE" })).status).toBe(400);
	expect((await read(author, "POST", `/vector/api/template/${rid}/3/status`, { status: "RELEASED" })).status).toBe("RELEASED");
	expect((await read(author, "GET", `/vector/api/templates/${rid}`)).status).toBe("RELEASED");
});

test("rendering resolves template, workbook and group parameters", async () => {
	const { rid } = await read(
		author,
		"POST",
		"/vector/api/templates",
		template(
			"def unnamed({{source}}):\n    return {{source}}.limit({{rows}}){{#sorted}}.orderBy({{key}}){{/sorted}}{{#steps}}.drop('{{name}}'){{/steps}}  # {{note}} {{missing}}",
			{
				parameters: [
					{ key: "sorted", paramType: "IF", condition: { type: "AND", conditions: [{ type: "EQUALS", key: "mode", value: "yes" }] } },
					{ key: "note", paramType: "TEXT", defaultValue: "fallback" },
				],
			},
		),
	);
	const request = {
		alias: "weather",
		paramMap: { source: "raw_weather", mode: "yes", steps: [{ name: "a" }, { name: "{{rows}}" }] },
		workbookParamMap: { rows: "global_rows" },
		parameterSet: { parameters: { global_rows: "10" } },
		templateGroupParamMap: { key: "groupKey" },
		templateGroup: { paramMap: { groupKey: "'day'" }, workbookParamMap: {} },
	};
	const { code } = await read(author, "POST", `/vector/api/template/${rid}/1/render`, request);
	expect(code).toBe("def weather(raw_weather):\n    return raw_weather.limit(10).orderBy('day').drop('a').drop('{{rows}}')  # fallback {{missing}}");
	const unsorted = await read(author, "POST", `/vector/api/template/${rid}/1/render`, { ...request, paramMap: { ...request.paramMap, mode: "no", steps: [] } });
	expect(unsorted.code).toBe("def weather(raw_weather):\n    return raw_weather.limit(10)  # fallback {{missing}}");
	const nodes = await read(author, "POST", "/vector/api/templates", template("", { contents: { type: "nodes", nodes: [] } }));
	expect((await call(author, "POST", `/vector/api/template/${nodes.rid}/1/render`, {})).status).toBe(400);
});

test("an exported template file imports as a usable template and reimports as a new version", async () => {
	const file = {
		codeTemplate: "select * from {{source}}",
		vectorLanguage: "SPARK_SQL",
		codeLanguage: "SQL",
		columns: [],
		parameters: [],
		inputDatasets: [{ key: "source", displayName: "Source", anchorDataset: true, anchorDatasetRid: dataset }],
		externalId: `external-${suffix}`,
		title: "exported",
		templateApiVersion: "0.1.0",
	};
	const importPath = "/vector/api/templatev2/import/from-file/json";
	const created = await read(author, "POST", `${importPath}?parent=${project}`, file);
	const stored = await read(author, "GET", `/vector/api/templates/${created.rid}`);
	expect(stored.contents).toEqual({ type: "code", code: { codeTemplate: file.codeTemplate, codeLanguage: "SQL", shouldPersist: false } });
	expect(stored.inputDatasets).toEqual([{ key: "source", displayName: "Source", anchorDataset: dataset }]);
	const again = await read(author, "POST", importPath, { ...file, codeTemplate: "select 1" });
	expect(again.rid).toBe(created.rid);
	expect(again.version).toBe(2);
	expect(again.parentFolderRid).toBe(project);
	const matching = (await read(author, "GET", "/vector/api/templates")).filter((entry: { externalId?: string }) => entry.externalId === file.externalId);
	expect(matching.length).toBe(1);
});

test("templates in a folder are hidden from users who cannot read it", async () => {
	const { rid } = await read(author, "POST", "/vector/api/templates", template("secret"));
	const listed = await read(outsider, "GET", "/vector/api/templates");
	expect(listed.some((entry: { rid: string }) => entry.rid === rid)).toBe(false);
	for (const path of [`/templates/${rid}`, `/templates/${rid}/versions/1`, `/template/${rid}/1`, `/template/${rid}/status`])
		expect((await call(outsider, "GET", `/vector/api${path}`)).status).toBe(404);
	expect((await call(outsider, "POST", `/vector/api/template/${rid}/1/render`, {})).status).toBe(404);
	expect((await call(outsider, "DELETE", `/vector/api/templates/${rid}`)).status).toBe(404);
	const batch = await read(outsider, "POST", "/vector/api/templates-batchGetVersions", { templateVersions: { [rid]: [1] } });
	expect(batch.templates[rid]).toEqual({});
	expect((await call(outsider, "POST", "/vector/api/templates", template("intruder"))).status).toBe(403);
	expect((await read(author, "GET", `/vector/api/templates/${rid}`)).contents.code.codeTemplate).toBe("secret");
});

test("codex templates follow access to their object type", async () => {
	const objectTypeRid = `ri.ontology.main.object-type.tpl-${suffix}`;
	const codexTemplate = { parameterizedNode: { identifier: { id: "property-type", namespace: "x" }, children: [], parameterizedConfig: {} }, outputType: "NUMERIC" };
	const { templateRid } = await read(author, "POST", "/codex-hub/api/templates/createAndRegister", { objectTypeRid, codexTemplate });
	expect(await read(author, "POST", "/codex-hub/api/templates/definition/permissions", { templateRid })).toEqual({ canRead: true, canEdit: true, canDelete: true });
	expect((await read(author, "POST", "/codex-hub/api/templates/definition/v2", { templateRid })).versionedCodexTemplate.codexTemplate).toEqual(codexTemplate);
	for (const path of ["definition", "definition/v2", "definition/permissions"])
		expect((await call(outsider, "POST", `/codex-hub/api/templates/${path}`, { templateRid })).status).toBe(404);
	const compiled = await read(outsider, "POST", "/codex-hub/api/templates/compile/unresolved", {
		compileRequest: { templateDefinition: { type: "registered", registered: { rid: templateRid, version: "0.0.0" } }, objectSet: { type: "objectInstances", objectInstances: [{ typeId: "x", primaryKey: {} }] } },
	});
	expect(compiled.compiledTemplates[0].compiledTemplate.error.errorName).toBe("TemplateService:TemplateNotFound");
	expect((await call(outsider, "DELETE", `/codex-hub/api/templates/delete/${templateRid}`)).status).toBe(404);
	expect((await call(author, "DELETE", `/codex-hub/api/templates/delete/${templateRid}`)).status).toBe(204);
});
