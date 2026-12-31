import { demoData } from "../lib/demo-data";
import { kvGet, kvWriter } from "../db";
import "../lib/store";
import { authorize, deniedResponse, READ, WRITE } from "../lib/access";
import { can, enforcing } from "../lib/authz";
import { conjureErrorResponse } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import type { FunctionInput, FunctionLanguage } from "../lib/function-runtime";
import { json, type Service } from "../router";

type FunctionSpec = {
	rid: string;
	version: string;
	registeredTime: string;
	locator: Record<string, unknown> & { type: string };
	inputs?: Record<string, unknown>[];
	output?: unknown;
	customTypes?: unknown[];
	logicalTypes?: unknown[];
};

type FunctionUsage = {
	version: string;
	usedAt: string;
	usedBy?: { rid: string; title: string; type: string };
};

type FunctionRecord = {
	functionRid: string;
	displayName: string;
	description: string;
	visibility: { type: "visible" | "hidden"; [key: string]: unknown };
	externalId?: unknown;
	specs: FunctionSpec[];
	apiName?: string;
	inputsByVersion?: Record<string, { name: string; required: boolean }[]>;
	logic?: { logicRid: string; logicFunctionId: string };
	usageHistory?: FunctionUsage[];
	status?: unknown;
	ontologyRids?: string[];
	parentCompassRid?: string;
	createdBy?: string;
	pendingSpecs?: FunctionSpec[];
	sources?: Record<string, FunctionSource>;
};

export type FunctionSource = {
	sqlQuery?: string;
	source: string;
	language: FunctionLanguage;
	entry?: string;
	output?: unknown;
};

const functionRid = "ri.function-registry.main.function.sum-order-amounts";
const sumInputs = (version: string) => [
	{
		name: "amounts",
		required: true,
		dataType: { type: "list", list: { elementsType: { type: "double", double: {} } } },
	},
	...(version === "1.0.0"
		? []
		: [{ name: "discountRate", required: false, dataType: { type: "double", double: {} } }]),
];
const durableLocator = () => ({
	type: "typeScriptOsdk",
	typeScriptOsdk: {
		artifact: {
			type: "image",
			image: { image: { apis: [{ apiType: { type: "orchestratorApi" } }] } },
		},
	},
});
const functions = new Map<string, FunctionRecord>(!demoData() ? [] : [
	[
		functionRid,
		{
			functionRid,
			displayName: "Sum order amounts",
			description: "Add the numeric amounts supplied as function parameters.",
			visibility: { type: "visible", visible: {} },
			externalId: {
				type: "stemmaTypeScriptOsdk",
				stemmaTypeScriptOsdk: {
					repositoryRid: "ri.stemma.main.repository.demo-transforms",
				},
			},
			specs: ["1.1.0", "1.0.0"].map((version, index) => ({
				rid: functionRid,
				version,
				registeredTime: `2026-11-${12 - index}T12:00:00.000Z`,
				locator: durableLocator(),
				inputs: sumInputs(version),
				output: { type: "double", double: {} },
				customTypes: [],
				logicalTypes: [],
			})),
			pendingSpecs: [
				{
					rid: functionRid,
					version: "1.2.0-rc1",
					registeredTime: `2026-11-13T12:00:00.000Z`,
					locator: durableLocator(),
					inputs: sumInputs("1.2.0-rc1"),
					customTypes: [],
					logicalTypes: [],
				},
			],
		},
	],
]);

const persistedLogicFunctions =
	(await kvGet<FunctionRecord[]>("function-registry", "logic-functions")) ?? [];
for (const record of persistedLogicFunctions)
	functions.set(record.functionRid, record);

const saveLogicFunctions = kvWriter(
	"function-registry",
	"logic-functions",
	() => [...functions.values()],
);

const logicRecord = (logicRid: string, logicFunctionId: string) =>
	[...functions.values()].find(
		(record) =>
			record.logic?.logicRid === logicRid &&
			record.logic.logicFunctionId === logicFunctionId,
	);

const nextVersion = (record: FunctionRecord | undefined) => {
	const parts = record?.specs[0]?.version.split(".").map(Number);
	if (parts?.length !== 3 || parts.some(Number.isNaN)) return "1.0.0";
	return `${parts[0]}.${parts[1]}.${parts[2] + 1}`;
};

const semverOf = (version: string) => {
	const match = version.match(/^(\d+)\.(\d+)\.(\d+)(?:-(.+))?$/);
	if (!match) return undefined;
	return { parts: match.slice(1, 4).map(Number), pre: match[4] ?? "" };
};

const compareVersionsDesc = (a: string, b: string) => {
	const left = semverOf(a);
	const right = semverOf(b);
	if (!left || !right) return b.localeCompare(a);
	for (const index of [0, 1, 2])
		if (left.parts[index] !== right.parts[index])
			return right.parts[index] - left.parts[index];
	if (left.pre === right.pre) return 0;
	if (!left.pre) return -1;
	if (!right.pre) return 1;
	return right.pre.localeCompare(left.pre);
};

const apiNameFormat = /^[a-z][a-zA-Z0-9]*$/;

const apiNameVerdict = (apiName: string, owner?: FunctionRecord) => {
	const causes: Record<string, unknown>[] = [];
	if (apiName.length < 1 || apiName.length > 100)
		causes.push({ type: "invalidLength", invalidLength: {} });
	if (!apiNameFormat.test(apiName))
		causes.push({ type: "invalidFormat", invalidFormat: {} });
	if (causes.length)
		return {
			type: "invalid",
			invalid: {
				cause: { type: "malformed", malformed: { causes } },
			},
		};
	const clash = [...functions.values()].some(
		(record) => record.apiName === apiName && record !== owner,
	);
	if (clash)
		return {
			type: "invalid",
			invalid: { cause: { type: "collision", collision: {} } },
		};
	return { type: "valid", valid: {} };
};

export const listPublishedFunctions = (term?: string) => {
	const needle = term?.trim().toLowerCase();
	return [...functions.keys()]
		.map((rid) => publishedFunction(rid))
		.filter((found): found is NonNullable<typeof found> => {
			if (!found) return false;
			if (!needle) return true;
			return [found.displayName, found.apiName, found.rid].some((text) =>
				text?.toLowerCase().includes(needle),
			);
		});
};

export const publishedFunction = (rid: string) => {
	const record = functions.get(rid);
	if (!record) return undefined;
	return {
		rid: record.functionRid,
		displayName: record.displayName,
		apiName: record.apiName,
		visibility: record.visibility.type === "visible" ? "VISIBLE" : "HIDDEN",
		logicRid: record.logic?.logicRid,
		usageHistory: record.usageHistory ?? [],
		versions: record.specs.map((spec) => ({
			version: spec.version,
			registeredAt: spec.registeredTime,
			inputs: record.inputsByVersion?.[spec.version] ?? [],
			rawInputs: spec.inputs ?? [],
			output: spec.output,
		})),
		prereleaseVersions: (record.pendingSpecs ?? []).map((spec) => ({
			version: spec.version,
			registeredAt: spec.registeredTime,
			inputs: [] as { name: string; required: boolean }[],
			rawInputs: spec.inputs ?? [],
		})),
	};
};

export const publishedLogicSource = (functionRid: string) => {
	const locator = functions.get(functionRid)?.specs[0]?.locator as
		| { type?: string; logic?: { id: { logicRid: string; logicFunctionId: string }; version: string } }
		| undefined;
	return locator?.type === "logic" && locator.logic ? { ...locator.logic.id, versionId: locator.logic.version } : undefined;
};

export const publishLogicFunction = (request: {
	logicRid: string;
	logicFunctionId: string;
	logicVersion: string;
	displayName: string;
	apiName?: string;
	versionToPublish?: string;
	inputs?: { name: string; required: boolean }[];
}) => {
	const existing = logicRecord(request.logicRid, request.logicFunctionId);
	const apiName = request.apiName ?? existing?.apiName;
	if (apiName && apiNameVerdict(apiName, existing).type !== "valid")
		return { error: "api-name" as const };
	const version = request.versionToPublish ?? nextVersion(existing);
	if (existing?.specs.some((spec) => spec.version === version))
		return { error: "version" as const };
	const record: FunctionRecord = existing ?? {
		functionRid: `ri.function-registry.main.function.${crypto.randomUUID()}`,
		displayName: request.displayName,
		description: "",
		visibility: { type: "visible", visible: {} },
		specs: [],
		logic: {
			logicRid: request.logicRid,
			logicFunctionId: request.logicFunctionId,
		},
	};
	record.displayName = request.displayName;
	record.inputsByVersion = {
		...record.inputsByVersion,
		[version]: request.inputs ?? [],
	};
	if (apiName) record.apiName = apiName;
	record.specs.unshift({
		rid: record.functionRid,
		version,
		registeredTime: new Date().toISOString(),
		locator: {
			type: "logic",
			logic: {
				id: {
					logicRid: request.logicRid,
					logicFunctionId: request.logicFunctionId,
				},
				version: request.logicVersion,
			},
		},
	});
	functions.set(record.functionRid, record);
	saveLogicFunctions();
	return { functionRid: record.functionRid, functionVersion: version };
};

export const registerSourceFunction = (request: {
	sqlQuery?: string;
	functionRid?: string;
	displayName: string;
	apiName?: string;
	version?: string;
	source: string;
	locator?: FunctionSpec["locator"];
	language?: FunctionLanguage;
	entry?: string;
	inputs?: FunctionInput[];
	output?: unknown;
}) => {
	const existing = request.functionRid
		? functions.get(request.functionRid)
		: undefined;
	if (request.functionRid && !existing) return { error: "function" as const };
	if (existing && !existing.parentCompassRid && !ownsFunction(existing)) return { error: "function" as const };
	if (request.apiName && apiNameVerdict(request.apiName, existing).type !== "valid")
		return { error: "api-name" as const };
	const version = request.version ?? nextVersion(existing);
	if (!semverOf(version)) return { error: "version" as const };
	if (existing?.specs.some((spec) => spec.version === version))
		return { error: "version" as const };
	const record: FunctionRecord = existing ?? {
		functionRid: `ri.function-registry.main.function.${crypto.randomUUID()}`,
		displayName: request.displayName,
		description: "",
		visibility: { type: "visible", visible: {} },
		createdBy: currentUser().id,
		specs: [],
	};
	record.displayName = request.displayName;
	if (request.apiName) record.apiName = request.apiName;
	record.sources = {
		...record.sources,
		[version]: {
			sqlQuery: request.sqlQuery,
			source: request.source,
			language: request.language ?? "typescript",
			entry: request.entry,
			output: request.output,
		},
	};
	record.specs.push({
		rid: record.functionRid,
		version,
		registeredTime: new Date().toISOString(),
		locator: request.locator ?? { type: "source", source: { language: request.language ?? "typescript", entry: request.entry } },
		inputs: (request.inputs ?? []).map((input) => ({
			name: input.name,
			required: input.required !== false,
			dataType: input.dataType,
		})),
		output: request.output,
		customTypes: [],
		logicalTypes: [],
	});
	record.specs.sort((a, b) => compareVersionsDesc(a.version, b.version));
	functions.set(record.functionRid, record);
	saveLogicFunctions();
	return { functionRid: record.functionRid, functionVersion: version };
};

export const getFunctionSource = (rid: string, version: string) =>
	functions.get(rid)?.sources?.[version];

export const deleteFunctionRecord = (rid: string) => {
	const deleted = functions.delete(rid);
	if (deleted) saveLogicFunctions();
	return deleted;
};

export const functionVersionsOf = (rid: string) =>
	functions.get(rid)?.specs.map((spec) => spec.version);

export const getFunctionRecord = (rid: string) => functions.get(rid);

export const getFunctionSpec = (rid: string, version: string) => {
	const record = functions.get(rid);
	if (!record) return undefined;
	return (
		record.specs.find((spec) => spec.version === version) ??
		record.pendingSpecs?.find((spec) => spec.version === version)
	);
};

const ownsFunction = (fn: FunctionRecord) =>
	!enforcing() || currentUser().isAdmin || fn.createdBy === currentUser().id;

const FUNCTION_RID = /^ri\.function-registry\.main\.function\./;

const functionRidsIn = (value: unknown, into = new Set<string>(), depth = 0) => {
	if (depth > 12) return into;
	if (typeof value === "string") {
		if (FUNCTION_RID.test(value)) into.add(value);
	} else if (Array.isArray(value)) {
		for (const item of value) functionRidsIn(item, into, depth + 1);
	} else if (value && typeof value === "object") {
		for (const [key, item] of Object.entries(value)) {
			functionRidsIn(key, into, depth + 1);
			functionRidsIn(item, into, depth + 1);
		}
	}
	return into;
};

const READ_ROUTES =
	/^\/functions\/(listFunctions|unified\/specs\/batch|identifiers|batch\/apiName\/validate|search|batch\/metadata|batch\/specs|batch\/specsV2|batch\/identifiers|batch\/parent|batch\/artifacts\/functions|batch\/resolve|batch\/usageHistory)$|\/resolve$|\/usageHistory$|^\/functions\/ontology\//;

const refusedEdit = async (method: string, rest: string, body: () => Promise<unknown>) => {
	if (method === "GET" || !enforcing() || currentUser().isAdmin || READ_ROUTES.test(rest)) return undefined;
	const rids = functionRidsIn(rest.split("/"));
	functionRidsIn(await body(), rids);
	for (const rid of rids) {
		const fn = functions.get(rid);
		if (!fn || fn.createdBy === currentUser().id) continue;
		const decision = fn.parentCompassRid
			? await authorize(fn.parentCompassRid, WRITE)
			: { allowed: false, resource: rid, operation: WRITE, reason: "role" as const };
		if (!decision.allowed) return deniedResponse({ ...decision, resource: rid });
	}
	return undefined;
};

const notFound = (rid: string) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "Default:NotFound",
			errorInstanceId: crypto.randomUUID(),
			parameters: { functionRid: rid },
		},
		{ status: 404 },
	);

const containsReference = (value: unknown, reference: string): boolean => {
	if (value === reference) return true;
	if (!value || typeof value !== "object") return false;
	return Object.values(value).some((child) => containsReference(child, reference));
};

const mayAccessFunction = async (fn: FunctionRecord, operation: string) => {
	if (fn.parentCompassRid) return (await authorize(fn.parentCompassRid, operation)).allowed;
	return operation === READ || !fn.createdBy || currentUser().isAdmin || fn.createdBy === currentUser().id;
};

const readableFunctions = async (candidates: FunctionRecord[]) => {
	const readable = await Promise.all(candidates.map((fn) => mayAccessFunction(fn, READ)));
	return candidates.filter((_, index) => readable[index]);
};

const batchWritePaths = new Set(["/functions/batch/appendOntologyBinding", "/functions/batch/metadata/api-names", "/functions/batch/specs/register", "/functions/batch/usageHistory"]);

const writeTargets = async (method: string, rest: string, body: () => Promise<any>): Promise<string[]> => {
	if (method === "GET") return [];
	const direct = rest.match(/^\/functions\/(ri\.[^/]+)(?:\/(?:specs|usageHistory|metadata\/.+))?$/);
	if (direct) return [direct[1]];
	if (rest === "/functions/source") return [(await body())?.functionRid].filter((rid) => typeof rid === "string");
	if (batchWritePaths.has(rest)) return ((await body())?.requests ?? []).map((entry: { functionRid: string }) => entry.functionRid);
	if (rest === "/functions/v1/async/register/specs") return ((await body())?.specs ?? []).map((spec: { rid: string }) => spec.rid);
	return [];
};

const matchesFilter = (fn: FunctionRecord, filter?: Record<string, unknown>): boolean => {
	if (!filter) return true;
	const kind = String(filter.type ?? "stringFields");
	const value = (filter[kind] ?? {}) as {query?: string; filters?: Record<string, unknown>[]; visibility?: {type: string}; type?: unknown};
	if (kind === "and") return (value.filters ?? []).every((child) => matchesFilter(fn, child));
	if (kind === "or") return (value.filters ?? []).some((child) => matchesFilter(fn, child));
	if (kind === "visibility") return fn.visibility.type === value.visibility?.type;
	if (kind === "stringFields") return [fn.displayName, fn.description, fn.apiName ?? ""].some((text) => text.toLowerCase().includes(String(value.query ?? "").toLowerCase()));
	if (kind === "inputDataType") return (fn.specs[0]?.inputs ?? []).some((input) => JSON.stringify(input.dataType) === JSON.stringify(value.type));
	return false;
};

const metadataOf = (fn: FunctionRecord) => ({ functionRid: fn.functionRid, displayName: fn.displayName, description: fn.description, visibility: fn.visibility, externalId: fn.externalId, status: fn.status });

const usageEntries = (request: { usageHistory?: {functionVersionUsage?: Record<string, {usedAt: string; usedBy?: FunctionUsage["usedBy"]}[]>}; functionVersionUsage?: Record<string, {usedAt: string; usedBy?: FunctionUsage["usedBy"]}[]> }) =>
	Object.entries(request.usageHistory?.functionVersionUsage ?? request.functionVersionUsage ?? {}).flatMap(([version, entries]) => entries.map((entry) => ({version, ...entry})));

const resolveSpecs = (rid: string, request: {range?: string; pageSize?: number}) => {
	const range = request?.range ?? "*";
	const specs = [...(functions.get(rid)?.specs ?? [])].sort((a,b) => compareVersionsDesc(a.version, b.version));
	return specs.filter((spec) => {
		if (range === "*" || range === "latest") return true;
		if (range === spec.version) return true;
		const base = semverOf(range.slice(1));
		const value = semverOf(spec.version);
		if (!base || !value || !["^", "~"].includes(range[0])) return false;
		if (compareVersionsDesc(spec.version, range.slice(1)) > 0) return false;
		return value.parts[0] === base.parts[0] && (range[0] !== "~" && base.parts[0] !== 0 || value.parts[1] === base.parts[1]);
	}).slice(0, request?.pageSize ?? 100);
};

const svc: Service = {
	name: "functionRegistry",
	prefix: "/function-registry/api",
	handle: async ({ path, method, body, url }) => {
		const rest = path.slice("/function-registry/api".length);
		const refused = await refusedEdit(method, rest, body);
		if (refused) return refused;

		const operation = rest.endsWith("/usageHistory") ? READ : WRITE;
		for (const target of await writeTargets(method, rest, body)) {
			const fn = functions.get(target);
			if (fn && !(await mayAccessFunction(fn, operation))) return conjureErrorResponse("PERMISSION_DENIED");
		}

		if (method === "POST" && rest === "/functions/listFunctions") {
			const request = await body();
			const offset = Number(request.pageToken ?? 0);
			const pageSize = Number(request.pageSize ?? 100);
			if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 1000)
				return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
			const specs = [...functions.values()]
				.filter((fn) => matchesFilter(fn, request.filter) && (!request.functionRids || request.functionRids.includes(fn.functionRid)))
				.flatMap((fn) => fn.specs);
			return json({ specs: specs.slice(offset, offset + pageSize), ...(offset + pageSize < specs.length ? { pageToken: String(offset + pageSize) } : {}) });
		}

		if (method === "POST" && rest === "/functions/unified/specs/batch") {
			const request = await body();
			const entries: { functionRid: string; version: string }[] =
				request.entries ?? [];
			const results = [];
			for (const entry of entries) {
				const fn = functions.get(entry.functionRid);
				if (!fn) {
					results.push({
						...entry,
						result: { type: "notFound", notFound: {} },
					});
					continue;
				}
				const spec = fn.specs.find((s) => s.version === entry.version);
				if (spec) {
					results.push({
						...entry,
						result: { type: "published", published: { spec } },
					});
					continue;
				}
				const pendingSpec = (fn.pendingSpecs ?? []).find(
					(s) => s.version === entry.version,
				);
				if (pendingSpec) {
					results.push({
						...entry,
						result: {
							type: "pending",
							pending: { spec: pendingSpec, pendingReason: { type: "unspecified", unspecified: {} } },
						},
					});
					continue;
				}
				results.push({
					...entry,
					result: { type: "notFound", notFound: {} },
				});
			}
			return json({ entries: results });
		}

		const pending = rest.match(/^\/functions\/pending\/([^/]+)\/versions$/);
		if (method === "POST" && pending) {
			const fn = functions.get(pending[1]);
			if (!fn) return notFound(pending[1]);
			return json({ versions: (fn.pendingSpecs ?? []).map((s) => s.version) });
		}

		if (method === "POST" && rest === "/functions/identifiers") {
			const request = await body();
			const id = request?.externalId?.logic;
			const found = id && logicRecord(id.logicRid, id.logicFunctionId);
			return json(found ? { function: { rid: found.functionRid } } : {});
		}

		if (method === "POST" && rest === "/functions/batch/apiName/validate") {
			const request = await body();
			return json({
				responses: (request?.requests ?? []).map(
					(item: {
						apiName?: string;
						apiNameLocator?: {
							externalId?: { logic?: Record<string, string> };
						};
					}) => {
						const id = item.apiNameLocator?.externalId?.logic;
						const owner = id && logicRecord(id.logicRid, id.logicFunctionId);
						return {
							apiName: item.apiName,
							result: apiNameVerdict(item.apiName ?? "", owner || undefined),
						};
					},
				),
			});
		}

		if (method === "POST" && rest === "/functions/search") {
			const request = await body();
			const query = String(request?.filter?.stringFields?.query ?? request?.query ?? "").toLowerCase();
			const results = [...functions.values()].filter((fn) =>
				matchesFilter(fn, request.filter) && (!query || [fn.displayName, fn.description, fn.apiName ?? ""].some((value) => value.toLowerCase().includes(query))),
			).flatMap((fn) => fn.specs.slice(0, 1).map((spec) => ({ spec, metadata: metadataOf(fn) })));
			return json({ results, nextPageToken: null });
		}
		if (method === "POST" && rest === "/functions/batch/metadata") {
			const request = await body();
			return json({ responses: Object.fromEntries((request.requests ?? []).flatMap((entry: {functionRid: string}) => {
				const fn = functions.get(entry.functionRid);
				return fn ? [[entry.functionRid, metadataOf(fn)]] : [];
			})) });
		}
		if (method === "POST" && ["/functions/batch/specs", "/functions/batch/specsV2"].includes(rest)) {
			const request = await body();
			const matches = (request.requests ?? []).flatMap((entry: {functionRid: string; version: string}) => {
				const fn = functions.get(entry.functionRid);
				const spec = fn?.specs.find((item) => item.version === entry.version);
				return spec ? [spec] : [];
			});
			return rest.endsWith("specsV2")
				? json({responses: matches.reduce((out: Record<string, Record<string, FunctionSpec>>, spec: FunctionSpec) => { out[spec.rid] ??= {}; out[spec.rid][spec.version] = spec; return out; }, {})})
				: json({responses: matches});
		}
		if (method === "POST" && rest === "/functions/batch/identifiers") {
			const request = await body();
			return json({responses: (request.requests ?? []).flatMap((entry: {externalId?: unknown}) => {
				const fn = [...functions.values()].find((item) => JSON.stringify(item.externalId) === JSON.stringify(entry.externalId));
				return fn ? [{function: {rid: fn.functionRid}}] : [];
			})});
		}
		if (method === "POST" && rest === "/functions/batch/parent") {
			const request = await body();
			return json({ parentToFunctionRids: Object.fromEntries((request.parentCompassRids ?? []).map((parent: string) => [parent, [...functions.values()].filter((fn) => fn.parentCompassRid === parent).map((fn) => fn.functionRid)])) });
		}
		if (method === "POST" && rest === "/functions/batch/artifacts/functions") {
			const request = await body();
			const artifacts = request.artifactRids ?? request.artifacts ?? [];
			return json({ functions: [...functions.values()].filter((fn) => fn.specs.some((spec) => artifacts.some((artifact: string) => containsReference(spec.locator, artifact)))).map(metadataOf) });
		}
		const ontology = rest.match(/^\/functions\/ontology\/([^/]+)\/specs(?:\/([^/]+))?$/);
		if (ontology && (method === "GET" || (method === "POST" && !ontology[2]))) {
			const matches = await readableFunctions([...functions.values()].filter((fn) => fn.ontologyRids?.includes(ontology[1]) && (!ontology[2] || fn.apiName === ontology[2])));
			if (method === "GET") {
				const version = url.searchParams.get("version");
				const specs = matches[0]?.specs;
				const spec = version === null ? specs?.[0] : specs?.find((item) => item.version === version);
				return spec ? json({ spec }) : notFound(ontology[2]);
			}
			const request = await body();
			const selected = request.apiNames ? matches.filter((fn) => request.apiNames.includes(fn.apiName)) : matches;
			return json({responses: Object.fromEntries(selected.map((fn) => [fn.apiName, fn.specs]))});
		}
		if (method === "POST" && /^\/functions\/ontology\/[^/]+\/specs\/batch$/.test(rest)) {
			const request = await body();
			const matches = await readableFunctions([...functions.values()].filter((fn) => fn.apiName && request.apiNames?.includes(fn.apiName) && fn.ontologyRids?.includes(rest.split("/")[3])));
			return json({responses: Object.fromEntries(matches.map((fn) => [fn.apiName, fn.specs]))});
		}
		if (method === "GET" && /^\/functions\/global\/specs\/[^/]+$/.test(rest)) {
			const fn = [...functions.values()].find((item) => item.apiName === rest.split("/")[4]);
			return fn?.specs[0] ? json({spec: fn.specs[0]}) : notFound(rest.split("/")[4]);
		}
		if (method === "PUT" && rest === "/functions/batch/resolve") {
			const request = await body();
			return json({ results: (request?.entries ?? []).map((entry: {functionRid: string; range?: string}) => ({resolvedSpec: resolveSpecs(entry.functionRid, {...entry, pageSize: 1})[0] ?? null})) });
		}
		const resolve = rest.match(/^\/functions\/([^/]+)\/resolve$/);
		if (method === "PUT" && resolve) return json({ specs: resolveSpecs(resolve[1], await body()) });
		if (method === "GET" && /^\/functions\/[^/]+\/usageHistory$/.test(rest)) {
			const rid = rest.split("/")[2];
			const fn = functions.get(rid);
			return json({
				usageHistory: {
					functionVersionUsage: (fn?.usageHistory ?? []).reduce((out: Record<string, {usedAt:string; usedBy: FunctionUsage["usedBy"] | null}[]>, entry) => {
						out[entry.version] ??= [];
						out[entry.version].push({usedAt:entry.usedAt, usedBy:entry.usedBy ?? null});
						return out;
					}, {}),
				},
			});
		}

		const visibilityMatch = rest.match(
			/^\/functions\/([^/]+)\/metadata\/visibility$/,
		);
		if (method === "PUT" && visibilityMatch) {
			const fn = functions.get(visibilityMatch[1]);
			if (!fn) return notFound(visibilityMatch[1]);
			const request = await body();
			fn.visibility =
				request?.visiblity?.type === "hidden"
					? { type: "hidden", hidden: {} }
					: { type: "visible", visible: {} };
			saveLogicFunctions();
			return json({});
		}

		const removal = rest.match(/^\/functions\/([^/]+)$/);
		if (method === "DELETE" && removal) {
			const fn = functions.get(removal[1]);
			if (!fn) return notFound(removal[1]);
			if (!fn.logic) return notFound(removal[1]);
			functions.delete(removal[1]);
			saveLogicFunctions();
			return json({});
		}

		const register = rest.match(/^\/functions\/([^/]+)\/specs$/);
		if (method === "POST" && register) {
			const fn = functions.get(register[1]);
			if (!fn) return notFound(register[1]);
			const request = await body();
			if (typeof request?.version !== "string" || !semverOf(request.version)) {
				return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument", errorInstanceId: crypto.randomUUID(), parameters: { version: request?.version } }, 400);
			}
			const previous = fn.specs.find((item) => item.version === request.version);
			const locator = request.locator ?? previous?.locator;
			if (typeof locator?.type !== "string") {
				return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument", errorInstanceId: crypto.randomUUID(), parameters: { locator: null } }, 400);
			}
			const spec = { ...previous, ...request, locator, rid: register[1], registeredTime: request.registeredTime ?? new Date().toISOString() };
			fn.specs = [spec, ...fn.specs.filter((item) => item.version !== spec.version)];
			await saveLogicFunctions();
			return json({spec});
		}
		const usage = rest.match(/^\/functions\/([^/]+)\/usageHistory$/);
		if (method === "PUT" && usage && usage[1] !== "batch") {
			const fn = functions.get(usage[1]);
			if (!fn) return notFound(usage[1]);
			fn.usageHistory = [...(fn.usageHistory ?? []), ...usageEntries(await body())];
			await saveLogicFunctions();
			return json({});
		}
		if (method === "PUT" && rest === "/functions/batch/usageHistory") {
			const request = await body();
			for (const entry of request.requests ?? []) {
				const fn = functions.get(entry.functionRid);
				if (fn) fn.usageHistory = [...(fn.usageHistory ?? []), ...usageEntries(entry.usageHistory ?? entry)];
			}
			await saveLogicFunctions();
			return json({});
		}
		if (method === "PUT" && rest === "/functions/batch/metadata/api-names") {
			const request = await body();
			const entries: { functionRid: string; apiName: string }[] = request.requests ?? [];
			const missing = entries.find((entry) => !functions.has(entry.functionRid));
			if (missing) return notFound(missing.functionRid);
			const rejected = entries.find((entry) => typeof entry.apiName !== "string" || apiNameVerdict(entry.apiName, functions.get(entry.functionRid)).type !== "valid");
			if (rejected || new Set(entries.map((entry) => entry.apiName)).size !== entries.length) return conjureErrorResponse("INVALID_ARGUMENT");
			for (const entry of entries) {
				const fn = functions.get(entry.functionRid);
				if (fn) fn.apiName = entry.apiName;
			}
			await saveLogicFunctions();
			return json({});
		}
		if (method === "POST" && rest === "/functions/batch/appendOntologyBinding") {
			const request = await body();
			for (const ontologyRid of new Set<string>((request.requests ?? []).map((entry: { ontologyRid?: string }) => entry.ontologyRid).filter(Boolean)))
				if (!(await can(currentUser().id, ontologyRid, "ontology:edit"))) return conjureErrorResponse("PERMISSION_DENIED");
			for (const entry of request.requests ?? []) {
				const fn = functions.get(entry.functionRid);
				if (fn && entry.ontologyRid) fn.ontologyRids = [...new Set([...(fn.ontologyRids ?? []), entry.ontologyRid])];
			}
			await saveLogicFunctions();
			return json({});
		}
		if (method === "POST" && rest === "/functions/reindex") {
			if (!currentUser().isAdmin) return conjureErrorResponse("PERMISSION_DENIED");
			for (const fn of functions.values()) {
				fn.specs.sort((a, b) => compareVersionsDesc(a.version, b.version));
			}
			await saveLogicFunctions();
			return json({indexed: functions.size});
		}
		if (method === "POST" && rest === "/functions") {
			const request = await body();
			const newRid = `ri.function-registry.main.function.${crypto.randomUUID()}`;
			const fn: FunctionRecord = {
				functionRid: newRid,
				displayName: request.displayName || "New Function",
				description: request.description || "",
				visibility: request.visibility ?? { type: "visible", visible: {} },
				externalId: request.externalId,
				parentCompassRid: request.parentCompassRid,
				createdBy: currentUser().id,
				specs: [],
				pendingSpecs: [],
			};
			functions.set(newRid, fn);
			await saveLogicFunctions();
			return json({ functionRid: newRid });
		}

		if (method === "POST" && rest === "/functions/source") {
			const request = await body();
			if (typeof request?.source !== "string" || !request.source.trim())
				return json(
					{
						errorCode: "INVALID_ARGUMENT",
						errorName: "Default:InvalidArgument",
						errorInstanceId: crypto.randomUUID(),
						parameters: {},
					},
					{ status: 400 },
				);
			const result = registerSourceFunction({
				...request,
				displayName: request.displayName || "New Function",
			});
			if ("error" in result)
				return json(
					{
						errorCode: result.error === "function" ? "NOT_FOUND" : "INVALID_ARGUMENT",
						errorName: result.error === "function" ? "Default:NotFound" : "Default:InvalidArgument",
						errorInstanceId: crypto.randomUUID(),
						parameters: {},
					},
					{ status: result.error === "function" ? 404 : 400 },
				);
			await saveLogicFunctions();
			return json(result);
		}

		if (method === "POST" && rest === "/functions/batch/specs/register") {
			const request = await body();
			const responses = [];
			for (const req of request.requests || []) {
				const fn = functions.get(req.functionRid);
				if (!fn) continue;
				const spec = { ...req.spec, rid: req.functionRid, registeredTime: req.spec?.registeredTime ?? new Date().toISOString() };
				fn.specs = [spec, ...fn.specs.filter((entry) => entry.version !== spec.version)];
				responses.push({spec});
			}
			await saveLogicFunctions();
			return json({ responses });
		}

		if (method === "PUT" && rest === "/functions/v1/async/register/specs") {
			const request = await body();
			for (const spec of request.specs || []) {
				const fn = functions.get(spec.rid);
				if (fn) fn.specs = [spec, ...fn.specs.filter((entry) => entry.version !== spec.version)];
			}
			await saveLogicFunctions();
			return json({ jobRid: `ri.foundry-functions.main.async-job.${crypto.randomUUID()}` });
		}

		const displayNameMatch = rest.match(/^\/functions\/([^/]+)\/metadata\/display-name$/);
		if (method === "POST" && displayNameMatch) {
			const fn = functions.get(displayNameMatch[1]);
			if (!fn) return notFound(displayNameMatch[1]);
			const request = await body();
			fn.displayName = typeof request === "string" ? request : request.displayName;
			await saveLogicFunctions();
			return json({});
		}

		const descriptionMatch = rest.match(/^\/functions\/([^/]+)\/metadata\/description$/);
		if (method === "POST" && descriptionMatch) {
			const fn = functions.get(descriptionMatch[1]);
			if (!fn) return notFound(descriptionMatch[1]);
			const request = await body();
			fn.description = typeof request === "string" ? request : request.description;
			await saveLogicFunctions();
			return json({});
		}

		const statusMatch = rest.match(/^\/functions\/([^/]+)\/metadata\/status$/);
		if (method === "PUT" && statusMatch) {
			const fn = functions.get(statusMatch[1]);
			if (!fn) return notFound(statusMatch[1]);
			fn.status = await body();
			await saveLogicFunctions();
			return json({});
		}

		const metadata = rest.match(/^\/functions\/([^/]+)\/metadata$/);
		if (method === "GET" && metadata) {
			const fn = functions.get(metadata[1]);
			if (!fn) return notFound(metadata[1]);
			return json({
				metadata: {
					functionRid: fn.functionRid,
					displayName: fn.displayName,
					description: fn.description,
					visibility: fn.visibility,
					externalId: fn.externalId,
					status: fn.status,
				},
			});
		}

		const versions = rest.match(/^\/functions\/([^/]+)\/versions$/);
		if (method === "POST" && versions) {
			const fn = functions.get(versions[1]);
			if (!fn) return notFound(versions[1]);
			const request = await body();
			const pageSize =
				Number.isInteger(request.pageSize) && request.pageSize > 0
					? request.pageSize
					: 100;
			const offset = Number(request.pageToken ?? 0);
			if (!Number.isSafeInteger(offset) || offset < 0) {
				return json(
					{
						errorCode: "INVALID_ARGUMENT",
						errorName: "Default:InvalidArgument",
						errorInstanceId: crypto.randomUUID(),
						parameters: {},
					},
					{ status: 400 },
				);
			}
			const list = fn.specs
				.slice(offset, offset + pageSize)
				.map((spec) => spec.version);
			return json({
				versions: list,
				...(offset + pageSize < fn.specs.length
					? { pageToken: String(offset + pageSize) }
					: {}),
			});
		}

		const spec = rest.match(/^\/functions\/([^/]+)\/specs\/([^/]+)$/);
		if (method === "GET" && spec) {
			const result = functions
				.get(spec[1])
				?.specs.find((entry) => entry.version === spec[2]);
			if (!result) return notFound(spec[1]);
			return json({ spec: result });
		}

		return undefined;
	},
};

export default svc;
