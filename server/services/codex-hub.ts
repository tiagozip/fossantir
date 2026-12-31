import {
	conversionsFor,
	conversionsForV2,
	describeUnit,
	findQuantity,
	findUnit,
	quantityNames,
	unitNames,
	units,
	type CodexUnit,
} from "../lib/codex-units";
import {
	ComputeError,
	assertNodeDepth,
	evaluate,
	fromInstant,
	toInstant,
	isSummarizer,
	summarize,
	type Node,
} from "../lib/codex-compute";
import { compile, type Diagnostic, type TypedInput, run } from "../lib/codex-dsl";
import {
	compileTemplateNode,
	TemplateCompileError,
	templatizeNode,
} from "../lib/codex-templates";
import { kvGet, kvSet } from "../db";
import { computeQuiverGraph, usesQuiverNodes } from "./quiver";
import { persistentMap } from "../lib/persistent-state";
import { tableFromArrays, tableToIPC } from "apache-arrow";
import { me, now } from "../lib/store";
import { authorize, visibilityFor } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { permissionDenied } from "../lib/conjure";
import { resolveIdentifier } from "./phonograph2-objects";
import { type Ctx, json, type Service } from "../router";

type StoredTemplate = {
	templateRid: string;
	objectTypeRid?: string;
	createdBy: string;
	createdAt: string;
	latestVersion?: string;
	defaultVersion?: string;
	statuses?: Record<string, string>;
	versions: Array<[string, Record<string, unknown>]>;
};
type Template = Omit<StoredTemplate, "versions"> & {
	versions: Map<string, Record<string, unknown>>;
};

const persisted = await persistentMap<string, StoredTemplate>(
	"codex-hub",
	"templates",
);
const templates = new Map<string, Template>(
	[...persisted.map].map(([rid, template]) => [
		rid,
		{ ...template, versions: new Map(template.versions) },
	]),
);
const save = () => {
	persisted.map.clear();
	for (const [rid, template] of templates) {
		persisted.map.set(rid, {
			...template,
			versions: [...template.versions.entries()],
		});
	}
	return persisted.save();
};
const prefix = "/codex-hub/api";
const linkedObjectLimit = 100;
const numberSetting = async (key: string, fallback: number) => {
	const stored = await kvGet<Record<string, unknown> | number>("codex-hub", key);
	if (typeof stored === "number") return stored;
	return typeof stored?.limit === "number" ? stored.limit : fallback;
};

const seriesLookup = async () => {
	const stored =
		(await kvGet<Record<string, { node?: Node }>>(
			"time-series-catalog",
			"series",
		)) ?? {};
	const visible = await visibilityFor();
	return (seriesId: string) => (visible(seriesId) ? stored[seriesId]?.node : undefined);
};

const conjureError = (status: number, errorName: string, message: string) =>
	json(
		{
			errorCode: status === 404 ? "NOT_FOUND" : "INVALID_ARGUMENT",
			errorName,
			errorInstanceId: crypto.randomUUID(),
			parameters: { message },
		},
		{ status },
	);

type Closure = {
	program?: string;
	typedInputs?: TypedInput[];
	returnType?: string;
	type?: string;
	unparsedProgram?: { program?: string; typedInputs?: TypedInput[]; returnType?: string };
	unparsedProgramV2?: { program?: string; typedInputs?: TypedInput[]; returnType?: string };
};

const compileClosure = (closure: Closure | undefined) => {
	const program =
		closure?.unparsedProgram ??
		closure?.unparsedProgramV2 ??
		(typeof closure?.program === "string" ? closure : undefined);
	if (!program || typeof program.program !== "string")
		return {
			diagnostics: [
				{
					span: { start: 0, end: 0 },
					message: "only unparsed programs are supported",
				},
			] as Diagnostic[],
		};
	const declared = ["NUMBER", "BOOLEAN", "STRING"].includes(program.returnType ?? "")
		? (program.returnType as TypedInput["type"])
		: undefined;
	return compile(program.program, program.typedInputs ?? [], declared);
};

const checkResult = (closure: Closure | undefined) => {
	const { diagnostics } = compileClosure(closure);
	return { isValid: diagnostics.length === 0, diagnostics };
};

const compileResult = (closure: Closure | undefined) => {
	const { compiled, diagnostics } = compileClosure(closure);
	if (!compiled) return { type: "diagnostics", diagnostics };
	return {
		type: "compiledProgram",
		compiledProgram: { returnType: compiled.returnType, node: compiled.node },
	};
};

const toInputValue = (value: unknown) =>
	value === "NaN" || value === "Infinity" || value === "-Infinity" ? Number.NaN : value;

const toOutputValue = (value: unknown) =>
	typeof value === "number" && !Number.isFinite(value)
		? Number.isNaN(value)
			? "NaN"
			: value > 0
				? "Infinity"
				: "-Infinity"
		: value;

const timeOf = (value: any) =>
	value && typeof value.epochSeconds === "number"
		? fromInstant(value)
		: Date.now();

const evaluateResult = (request: any) => {
	const { compiled, diagnostics } = compileClosure(request?.dslClosure);
	if (!compiled) return { type: "diagnostics", diagnostics };
	const evaluations: any[] = Array.isArray(request?.evaluations) ? request.evaluations : [];
	return {
		type: "results",
		results: evaluations.map((evaluation) =>
			toOutputValue(
				run(
					compiled,
					(evaluation?.arguments ?? []).map(toInputValue),
					timeOf(evaluation?.time),
				) ?? "NaN",
			),
		),
	};
};

const runFormula = (closure: Closure, args: (number | undefined)[], t: number) => {
	const { compiled } = compileClosure(closure);
	if (!compiled)
		throw new ComputeError("DslService:InvalidDsl", "formula failed to compile");
	return run(compiled, args, t);
};

const dslHandlers: Record<string, (request: any) => unknown> = {
	"/v1/dsl/check": checkResult,
	"/v1/dsl/compile": compileResult,
	"/v1/dsl/evaluate": evaluateResult,
};

export const dslRoute = async (method: string, path: string, ctx: Ctx) => {
	if (method !== "POST") return undefined;
	const single = dslHandlers[path];
	if (single) return json(single(await ctx.body()));
	const batch = path.match(/^\/v1\/dsl\/batch\/(check|compile|evaluate)$/);
	if (!batch) return undefined;
	const requests = await ctx.body();
	if (!Array.isArray(requests))
		return conjureError(400, "DslService:InvalidDsl", "batch body must be an array");
	const handler = dslHandlers[`/v1/dsl/${batch[1]}`];
	return json(requests.map(handler));
};

const mayModify = (template: Template) => currentUser().isAdmin || template.createdBy === me.id;
const mayRead = async (template: Template) => !template.objectTypeRid || (await authorize(template.objectTypeRid)).allowed;
const readable = async (rid: string) => {
	const template = templates.get(rid);
	return template && (await mayRead(template)) ? template : undefined;
};
const readableTemplates = async (rids: Iterable<string> = templates.keys()) =>
	(await Promise.all([...rids].map(readable))).filter((template) => template !== undefined);
const notEditable = () => permissionDenied("TemplateService:TemplateNotEditable");

const resolveTemplateNode = async (node: Node): Promise<Node> => {
	if (node.identifier?.id === "time-dependent-property") {
		const config = node.parameterizedConfig;
		const object = await resolveIdentifier(config?.objectLocator);
		if (!object || !(await authorize(object.t.datasetRid)).allowed) throw new TemplateCompileError("object is missing or inaccessible");
		const field = object.t.fields.find(f => config?.propertyTypeRid === f.name || config?.propertyTypeRid === `ri.ontology.main.property.${object.t.id}.${f.name}`);
		const seriesId = field && object.row[field.name];
		if (!seriesId) throw new TemplateCompileError("object property has no backing series");
		return { identifier: { id: "read-series", namespace: node.identifier.namespace }, parameterizedConfig: { seriesId }, children: [] };
	}
	return node.children ? { ...node, children: await Promise.all(node.children.map(resolveTemplateNode)) } : node;
};

const compileTemplates = async (request: any, resolved: boolean) => {
	const requests: any[] = Array.isArray(request?.compileRequests)
		? request.compileRequests
		: request?.compileRequest
			? [request.compileRequest]
			: [];
	return {
		compiledTemplates: await Promise.all(requests.flatMap(item => {
			const instances = item?.objectSet?.objectInstances;
			return (Array.isArray(instances) && instances.length ? instances : [undefined]).map(locator => ({ item, locator }));
		}).map(async ({ item, locator }) => {
			const registered = item?.templateDefinition?.registered;
			const template = await readable(registered?.rid);
			const spec = template?.versions.get(registered?.version);

			if (!spec || !locator)
				return {
					compiledTemplate: {
						type: "error",
						error: { errorName: "TemplateService:TemplateNotFound" },
					},
				};
			try {
				const node = compileTemplateNode(spec.parameterizedNode as Node, locator);
				return { compiledTemplate: resolved ? { type: "node", node: await resolveTemplateNode(node) } : { type: "unresolvedNode", unresolvedNode: node } };
			} catch (error) {
				if (!(error instanceof TemplateCompileError)) throw error;
				return {
					compiledTemplate: {
						type: "error",
						error: {
							errorName: "TemplateService:TemplateCompileFailed",
							message: error.message,
						},
					},
				};
			}
		})),
	};
};

const unitsRoute = async (method: string, path: string, ctx: Ctx) => {
	if (!path.startsWith("/v1/units/")) return undefined;
	let registry = await kvGet<CodexUnit[]>("codex-hub", "units");
	if (!registry) {
		registry = units;
		await kvSet("codex-hub", "units", registry);
	}
	if (method === "GET") {
		if (path === "/v1/units/unit") return json(unitNames(registry));
		if (path === "/v1/units/quantity") return json(quantityNames(registry));
		const named = path.match(
			/^\/v1\/units\/(unit|quantity|conversion|conversionV2)\/([^/]+)$/,
		);
		if (!named) return undefined;
		const name = decodeURIComponent(named[2]);
		if (named[1] === "conversion") return json(conversionsFor(name, registry));
		if (named[1] === "conversionV2") return json(conversionsForV2(name, registry));
		if (named[1] === "unit") {
			const unit = findUnit(name, registry);
			return unit ? json(describeUnit(unit)) : new Response(null, { status: 204 });
		}
		const quantity = findQuantity(name, registry);
		return quantity ? json(quantity) : new Response(null, { status: 204 });
	}
	if (
		method === "POST" &&
		(path === "/v1/units/batch/conversion" ||
			path === "/v1/units/batch/conversionV2")
	)
		return (async () => {
			const body = await ctx.body();
			const requested: unknown = Array.isArray(body)
				? body
				: (body?.unitNames ?? body?.units ?? []);
			if (!Array.isArray(requested))
				return json(
					{ errorCode: "INVALID_ARGUMENT", errorName: "UnitsService:InvalidRequest" },
					{ status: 400 },
				);
			const lookup = path.endsWith("V2") ? conversionsForV2 : conversionsFor;
			return json(
				Object.fromEntries(
					requested
						.filter((name): name is string => typeof name === "string")
						.map((name) => [name, lookup(name, registry)]),
				),
			);
		})();
	return undefined;
};

const storageAliases: [RegExp, string][] = [
	[/^\/template-storage\/templates\/delete\//, "/templates/delete/"],
	[/^\/template-storage\/delete\//, "/templates/delete/"],
	[/^\/template-storage\/template\/spec\/v2$/, "/templates/definition/v2"],
	[/^\/template-storage\/template\/spec$/, "/templates/definition"],
];

const templateInfo = (template: Template) => ({
	rid: template.templateRid,
	templateRid: template.templateRid,
	objectTypeRid: template.objectTypeRid,
	latestVersion: template.latestVersion,
	version: template.latestVersion,
	defaultVersion: template.defaultVersion ?? template.latestVersion,
	status: template.statuses?.[template.latestVersion ?? ""] ?? "ACTIVE",
	createdBy: template.createdBy,
	createdAt: template.createdAt,
	versions: [...template.versions.keys()],
});

const templateNotFound = () =>
	conjureError(404, "TemplateService:TemplateNotFound", "template not found");

const requestRids = (request: any) => {
	const values = Array.isArray(request)
		? request
		: request?.templateRids ?? request?.rids ?? request?.templates ?? [];
	return Array.isArray(values)
		? values.map((value) =>
				typeof value === "string" ? value : value?.templateRid ?? value?.rid,
			).filter((value): value is string => typeof value === "string")
		: [];
};

const createStoredTemplate = async (request: any) => {
	if (!request || typeof request !== "object" || Array.isArray(request))
		return conjureError(400, "TemplateService:InvalidTemplate", "template body is required");
	const templateRid = `ri.codex-hub.main.template.${crypto.randomUUID()}`;
	const version = String(request.templateVersion ?? request.version ?? "1");
	const spec = request.codexTemplate ?? request.template ?? request.spec ?? request;
	const template: Template = {
		templateRid,
		objectTypeRid: request.objectTypeRid ?? request.namespaceRid,
		createdBy: me.id,
		createdAt: now(),
		latestVersion: version,
		defaultVersion: version,
		statuses: { [version]: "ACTIVE" },
		versions: new Map([[version, spec]]),
	};
	templates.set(templateRid, template);
	await save();
	return json({ ...templateInfo(template), templateVersion: version });
};

const legacyTemplateRoute = async (method: string, path: string, ctx: Ctx) => {
	if (method === "GET" && ["/template", "/templates"].includes(path))
		return json((await readableTemplates()).map(templateInfo));
	if (method === "GET" && ["/template/recent", "/templates-getRecent"].includes(path))
		return json((await readableTemplates()).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 10).map(templateInfo));
	if (method === "GET" && path === "/template/can-export") {
		const owned = (await readableTemplates()).filter(mayModify);
		return json({ canExport: owned.length > 0, templateCount: owned.length });
	}
	if (method === "PUT" && ["/batch/templates", "/batch/templates/v2"].includes(path)) {
		const rids = requestRids(await ctx.body());
		return json((await readableTemplates(rids)).map(templateInfo));
	}
	if (method === "POST" && path === "/template/versions") {
		const rids = requestRids(await ctx.body());
		return json(Object.fromEntries((await readableTemplates(rids)).map((template) => [template.templateRid, [...template.versions.keys()]])));
	}
	if (method === "POST" && path === "/templates-batchGetVersions") {
		const rids = requestRids(await ctx.body());
		return json({ templates: (await readableTemplates(rids)).flatMap(({ templateRid, versions }) =>
			[...versions].map(([version, spec]) => ({ templateRid, version, templateVersion: version, spec }))) });
	}
	if (method === "GET" && path.startsWith("/templates/namespace/")) {
		const namespaceRid = decodeURIComponent(path.slice("/templates/namespace/".length));
		return json((await readableTemplates()).filter((template) => template.objectTypeRid === namespaceRid).map(templateInfo));
	}
	if (method === "POST" && path === "/templatev2")
		return createStoredTemplate(await ctx.body());
	if (method === "POST" && path === "/templatev2/import/from-file/json")
		return createStoredTemplate(await ctx.body());
	const status = path.match(/^\/template\/([^/]+)\/status$/);
	if (method === "GET" && status) {
		const template = await readable(decodeURIComponent(status[1]));
		if (!template) return templateNotFound();
		return json({ statuses: [...template.versions.keys()].map((version) => ({ version, status: template.statuses?.[version] ?? "ACTIVE", isDefault: (template.defaultVersion ?? template.latestVersion) === version })) });
	}
	const action = path.match(/^\/template\/([^/]+)\/([^/]+)\/(default|status|render)$/);
	if (action) {
		const template = await readable(decodeURIComponent(action[1]));
		const version = decodeURIComponent(action[2]);
		if (!template || !template.versions.has(version)) return templateNotFound();
		if (method === "POST" && action[3] === "default") {
			if (!mayModify(template)) return notEditable();
			template.defaultVersion = version;
			await save();
			return json(templateInfo(template));
		}
		if (method === "POST" && action[3] === "status") {
			if (!mayModify(template)) return notEditable();
			const body = await ctx.body();
			template.statuses = { ...template.statuses, [version]: String(body?.status ?? body?.templateStatus ?? body ?? "ACTIVE") };
			await save();
			return json({ version, status: template.statuses[version] });
		}
		if (method === "POST" && action[3] === "render") {
			const body = await ctx.body();
			const spec = template.versions.get(version);
			return json({ code: JSON.stringify({ alias: body?.alias ?? null, parameters: body?.parameterSet?.parameters ?? {}, template: spec }) });
		}
	}
	const versioned = path.match(/^\/templates?\/([^/]+)(?:\/versions)?\/([^/]+)$/);
	if (method === "GET" && versioned) {
		const template = await readable(decodeURIComponent(versioned[1]));
		const version = decodeURIComponent(versioned[2]);
		const spec = template?.versions.get(version);
		return spec && template ? json({ ...templateInfo(template), templateVersion: version, version, spec, codexTemplate: spec }) : templateNotFound();
	}
	const single = path.match(/^\/templates?\/([^/]+)$/) ?? path.match(/^\/templateV2\/([^/]+)$/);
	const delegated = new Set(["compile", "createAndRegister", "definition"]);
	if (single && !delegated.has(decodeURIComponent(single[1]))) {
		const rid = decodeURIComponent(single[1]);
		const template = await readable(rid);
		if (method === "GET") return template ? json(templateInfo(template)) : templateNotFound();
		if (method === "DELETE") {
			if (!template) return templateNotFound();
			if (!mayModify(template)) return notEditable();
			templates.delete(rid);
			await save();
			return new Response(null, { status: 204 });
		}
		if (method === "POST") {
			if (!template) return templateNotFound();
			if (!mayModify(template)) return notEditable();
			const request = await ctx.body();
			template.objectTypeRid = request?.objectTypeRid ?? template.objectTypeRid;
			if (request?.templateVersion || request?.version) {
				const version = String(request.templateVersion ?? request.version);
				template.versions.set(version, request.codexTemplate ?? request.template ?? request.spec ?? request);
				template.latestVersion = version;
			}
			await save();
			return json(templateInfo(template));
		}
	}
	return undefined;
};

const storageRoute = async (method: string, path: string, ctx: Ctx) => {
	if (!path.startsWith("/template-storage/")) return undefined;
	if (method === "POST" && path === "/template-storage/templates")
		return hub(ctx, "/templates", method);
	if (method === "POST" && path === "/template-storage/templates/batch") {
		const request = await ctx.body();
		const rids: unknown = Array.isArray(request)
			? request
			: request?.templateRids;
		if (!Array.isArray(rids) || rids.some((rid) => typeof rid !== "string"))
			return conjureError(400, "TemplateService:InvalidRequest", "templateRids must be a list of strings");
		return json(Object.fromEntries((await readableTemplates(rids)).map((template) => [template.templateRid, templateInfo(template)])));
	}
	const single = path.match(/^\/template-storage\/templates\/([^/]+)$/);
	if (method === "GET" && single) {
		const template = await readable(decodeURIComponent(single[1]));
		if (!template)
			return conjureError(404, "TemplateService:TemplateNotFound", "template not found");
		return json(templateInfo(template));
	}
	const versioned = path.match(
		/^\/template-storage\/templates\/([^/]+\/versions\/[^/]+)$/,
	);
	if (method === "POST" && versioned)
		return hub(ctx, `/templates/${versioned[1]}`, method);
	for (const [pattern, target] of storageAliases)
		if (pattern.test(path))
			return hub(ctx, path.replace(pattern, target), method);
	return undefined;
};

const computeBlobNode = async (node: Node) => {
	if (!isSummarizer(node))
		throw new ComputeError(
			"HubComputationService:UnsupportedComputation",
			"only summarizer nodes can be computed as blobs by this port",
		);
	const child = node.children?.[0];
	if (child && usesQuiverNodes(child)) {
		const config = (node.parameterizedConfig ?? {}) as Record<string, any>;
		const fromMs = config.startTimestamp ? fromInstant(config.startTimestamp) : 0;
		const toMs = config.endTimestamp ? fromInstant(config.endTimestamp) : Date.now();
		const result = await computeQuiverGraph(node, fromMs, Math.max(toMs, fromMs + 1));
		if (result.kind === "summary") return result.summary;
	}
	return summarize(node, {
		formula: runFormula,
		series: await seriesLookup(),
	});
};

const computeNode = async (node: Node) => {
	if (!node || typeof node !== "object" || !node.identifier)
		throw new ComputeError("HubComputationService:InvalidRequest", "a computation node is required");
	assertNodeDepth(node);
	if (isSummarizer(node)) return computeBlobNode(node);
	if (usesQuiverNodes(node)) {
		const result = await computeQuiverGraph(node, 0, Date.now());
		if (result.kind === "series") return { points: result.points.map((p) => ({ timestamp: toInstant(p.t), value: p.v })) };
		if (result.kind === "summary") return result.summary;
	}
	return { points: evaluate(node, { formula: runFormula, series: await seriesLookup() }).map((p) => ({ timestamp: toInstant(p.t), value: p.v })) };
};

const substitute = (node: Node, bindings: any): Node => {
	if (!node || typeof node !== "object") return node;
	if (node.identifier?.id === "parameter") {
		const name = node.parameterizedConfig?.["parameter-name"] ?? node.parameterizedConfig?.parameterName ?? node.parameterizedConfig?.name;
		const binding = typeof name === "string" && bindings && typeof bindings === "object" && name in bindings ? bindings[name] : bindings;
		if (typeof binding === "string") return { identifier: { id: "time-series", namespace: "com.palantir.codex.core" }, children: [], parameterizedConfig: { seriesId: binding } };
		if (binding?.seriesId) return { identifier: { id: "time-series", namespace: "com.palantir.codex.core" }, children: [], parameterizedConfig: { seriesId: binding.seriesId } };
		if (binding?.identifier) return binding;
	}
	const children = node.children?.map((child) => substitute(child, bindings));
	const override = bindings?.parameterizedConfig ?? (bindings && !bindings.identifier && !bindings.seriesId && typeof bindings === "object" ? bindings : undefined);
	return { ...node, ...(children ? { children } : {}), parameterizedConfig: override && !node.children?.length ? { ...node.parameterizedConfig, ...override } : node.parameterizedConfig };
};

const requestNode = (input: any): Node => input?.node ?? input?.request?.node ?? input?.parameterizedNode ?? input;
const computeRequest = async (input: any) => computeNode(requestNode(input));
const computedResults = async (nodes: Record<string, any>) => {
	const output: Record<string, unknown> = {};
	for (const [key, node] of Object.entries(nodes)) {
		try {
			output[key] = { type: "result", result: await computeRequest(node) };
		} catch (error) {
			if (!(error instanceof ComputeError)) throw error;
			output[key] = { type: "error", error: { code: 400, name: error.errorName, safeArgs: { message: error.message }, unsafeArgs: {} } };
		}
	}
	return output;
};

const hub = async (
	ctx: Ctx,
	path: string,
	method: string,
): Promise<Response | undefined> => {
	const legacyTemplate = await legacyTemplateRoute(method, path, ctx);
	if (legacyTemplate) return legacyTemplate;
	const storage = await storageRoute(method, path, ctx);
	if (storage) return storage;
	{
		const unitsResponse = await unitsRoute(method, path, ctx);
		if (unitsResponse) return unitsResponse;
		if (method === "GET" && path === "/v1/computation") {
			const limit = await numberSetting("linked-object-limit", linkedObjectLimit);
			return json({ emuConfiguration: { linkedObjectLimit: limit } });
		}
		if (method === "POST" && path === "/v1/computation/batch-limit") {
			const input = await ctx.body();
			const count = Array.isArray(input?.parameterizedNode?.children) ? input.parameterizedNode.children.length : 1;
			const limit = await numberSetting("batch-limit", 10000);
			return json({ limit: Math.max(1, Math.floor(limit / Math.max(1, count))) });
		}
		if (
			method === "POST" &&
			["/templates", "/templates/createAndRegister"].includes(path)
		) {
			const request = await ctx.body();
			if (
				!request ||
				typeof request !== "object" ||
				Array.isArray(request) ||
				(path.endsWith("createAndRegister") &&
					(!request.codexTemplate || typeof request.codexTemplate !== "object"))
			)
				return json(
					{
						errorCode: "INVALID_ARGUMENT",
						errorName: "TemplateService:InvalidTemplate",
					},
					{ status: 400 },
				);
			const templateRid = `ri.codex-hub.main.template.${crypto.randomUUID()}`;
			const template: Template = {
				templateRid,
				objectTypeRid: request.objectTypeRid,
				createdBy: me.id,
				createdAt: now(),
				versions: new Map(),
			};
			if (path.endsWith("createAndRegister")) {
				template.latestVersion = "0.0.0";
				template.versions.set("0.0.0", request.codexTemplate);
			}
			templates.set(templateRid, template);
			await save();
			return json(
				template.latestVersion
					? { templateRid, templateVersion: template.latestVersion }
					: templateRid,
			);
		}
		const version = path.match(/^\/templates\/([^/]+)\/versions\/([^/]+)$/);
		if (method === "POST" && version) {
			const template = await readable(decodeURIComponent(version[1]));
			if (!template)
				return json(
					{
						errorCode: "NOT_FOUND",
						errorName: "TemplateService:TemplateNotFound",
					},
					{ status: 404 },
				);
			if (!mayModify(template)) return notEditable();
			const spec = await ctx.body();
			if (
				!spec ||
				typeof spec !== "object" ||
				Array.isArray(spec) ||
				!spec.parameterizedNode ||
				typeof spec.outputType !== "string"
			)
				return json(
					{
						errorCode: "INVALID_ARGUMENT",
						errorName: "TemplateService:InvalidTemplate",
					},
					{ status: 400 },
				);
			const templateVersion = decodeURIComponent(version[2]);
			if (template.versions.has(templateVersion))
				return json(
					{
						errorCode: "CONFLICT",
						errorName: "TemplateService:TemplateVersionAlreadyExists",
					},
					{ status: 409 },
				);
			template.versions.set(templateVersion, spec);
			template.latestVersion = templateVersion;
			await save();
			return new Response(null, { status: 204 });
		}
		if (
			method === "POST" &&
			["/templates/definition", "/templates/definition/v2"].includes(path)
		) {
			const request = await ctx.body();
			const template = await readable(request?.templateRid);
			if (!template)
				return json(
					{
						errorCode: "NOT_FOUND",
						errorName: "TemplateService:TemplateNotFound",
					},
					{ status: 404 },
				);
			const templateVersion = request.templateVersion ?? template.latestVersion;
			const codexTemplate = template.versions.get(templateVersion);
			if (!codexTemplate)
				return json(
					{
						errorCode: "NOT_FOUND",
						errorName: "TemplateService:TemplateVersionNotFound",
					},
					{ status: 404 },
				);
			const versionedCodexTemplate = {
				templateRid: template.templateRid,
				templateVersion,
				codexTemplate,
			};
			return json(
				path.endsWith("/v2")
					? { versionedCodexTemplate, objectTypeRid: template.objectTypeRid }
					: codexTemplate,
			);
		}
		const deletion = path.match(/^\/templates\/delete\/([^/]+)$/);
		if (method === "DELETE" && deletion) {
			const rid = decodeURIComponent(deletion[1]);
			const template = await readable(rid);
			if (!template) return templateNotFound();
			if (!mayModify(template)) return notEditable();
			templates.delete(rid);
			await save();
			return new Response(null, { status: 204 });
		}
		if (method === "POST" && path === "/v1/computation/blob") {
			const node = await ctx.body();
			try {
				return json(await computeBlobNode(node));
			} catch (error) {
				if (error instanceof ComputeError)
					return conjureError(400, error.errorName, error.message);
				throw error;
			}
		}
		if (method === "POST" && path === "/v1/computation/batch/blob") {
			const nodes = await ctx.body();
			if (!Array.isArray(nodes))
				return conjureError(
					400,
					"HubComputationService:InvalidRequest",
					"the batch body must be a list of nodes",
				);
			try {
				const out = [];
				for (const node of nodes) out.push(await computeBlobNode(node));
				return json(out);
			} catch (error) {
				if (error instanceof ComputeError)
					return conjureError(400, error.errorName, error.message);
				throw error;
			}
		}
		if (method === "POST" && path.startsWith("/v1/computation/")) {
			const input = await ctx.body();
			try {
				if (path === "/v1/computation/batch/nested/blob" || path === "/v1/computation/batch/parameterized/blob") {
					const payload = input?.initial ?? input?.intermediate ?? input;
					const values = payload?.parameterValues?.parameterSubstitutions ?? payload?.parameterValues?.parameterSeriesIds ?? payload?.parameterValues;
					const nodes = path.includes("parameterized")
						? values && typeof values === "object" && !Array.isArray(values)
							? Object.fromEntries(Object.entries(values).map(([key, value]) => [key, substitute(payload?.parameterizedNode, value)]))
							: undefined
						: payload?.nodes;
					if (!nodes || typeof nodes !== "object" || Array.isArray(nodes))
						return conjureError(400, "HubComputationService:InvalidRequest", "nodes are required");
					return json({ type: "finalResult", finalResult: { computedResults: await computedResults(nodes) } });
				}
				if (path === "/v1/computation/deferrable-blob" || path === "/v1/computation/deferrable-blob-v2") {
					const result = await computeRequest(input);
					return json({ type: "result", result });
				}
				if (path === "/v1/computation/resolve/series") {
					const id = input?.seriesId ?? input?.rid ?? input?.id;
					const node = typeof id === "string" ? (await seriesLookup())(id) : undefined;
					if (!node) return conjureError(404, "HubComputationService:SeriesNotFound", "series not found");
					return json({ node, result: await computeNode(node) });
				}
				if (path === "/v1/computation/output") return json(await computeRequest(input));
				if (path === "/v1/computation/stream" || path === "/v1/computation/formatted-stream") {
					const result: any = await computeRequest(input);
					if (!Array.isArray(result.points)) return conjureError(400, "HubComputationService:InvalidRequest", "streams require series nodes");
					const limit = Number(ctx.url.searchParams.get("limit"));
					const points: any[] = limit > 0 ? result.points.slice(0, Math.floor(limit)) : result.points;
					const data = tableFromArrays({ timestamp: points.map((p) => p.timestamp.epochSeconds * 1000 + p.timestamp.offsetNanos / 1e6), value: points.map((p) => p.value) });
					return new Response(tableToIPC(data, "stream"), { headers: { "content-type": "application/octet-stream" } });
				}
			} catch (error) {
				if (error instanceof ComputeError) return conjureError(400, error.errorName, error.message);
				throw error;
			}
		}
		const dsl = await dslRoute(method, path, ctx);
		if (dsl) return dsl;
		if (method === "POST" && ["/templates/compile", "/templates/compile/v2", "/templates/compile/unresolved"].includes(path)) {
			const request = await ctx.body();
			if (!request?.compileRequest && !Array.isArray(request?.compileRequests)) return conjureError(400, "TemplateService:InvalidRequest", "compile request required");
			return json(await compileTemplates(request, !path.endsWith("/unresolved")));
		}
		if (method === "POST" && path === "/templates/definition/templatize") {
			const request = await ctx.body();
			if (!request?.unresolvedNode)
				return conjureError(400, "TemplateService:InvalidTemplate", "unresolvedNode is required");
			return json({
				templatizedNode: templatizeNode(
					request.unresolvedNode,
					request.parameterizeFrom,
					request.options,
				),
			});
		}
		if (method === "POST" && path === "/templates/definition/permissions") {
			const template = await readable((await ctx.body())?.templateRid);
			if (!template) return conjureError(404, "TemplateService:TemplateNotFound", "template not found");
			return json({ canRead: true, canEdit: mayModify(template), canDelete: mayModify(template) });
		}
	}
	return undefined;
};

export default {
	name: "codex-hub",
	prefix,
	handle: (ctx: Ctx) =>
		hub(ctx, ctx.path.slice(prefix.length), ctx.method),
} satisfies Service;

const proxyPrefix = "/opus-server/api/proxy/codex-hub";

export const codexHubProxy = {
	name: "codex-hub-proxy",
	prefix: proxyPrefix,
	handle: (ctx: Ctx) =>
		hub(ctx, ctx.path.slice(proxyPrefix.length), ctx.method),
} satisfies Service;
