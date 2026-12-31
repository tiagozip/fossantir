import moduleFragments from "../data/module-fragments.json";
import insightFragments from "../data/insight-fragments.json";
import notificationsFragments from "../data/notifications-fragments.json";
import codeQueries from "../data/code-queries.json";
import fragmentsJson from "../data/persisted-fragments.json";
import queriesJson from "../data/persisted-queries.json";
import { assignSettled } from "./lazy-fields";

const artifactFragments: Record<string, string> = {
	SearchResultPaneArtifactsPackageFragment:
		"fragment SearchResultPaneArtifactsPackageFragment on ArtifactsPackage { ... on NpmPackage { npm: artifactsV2(namespace: \"RELEASE\", pageSize: $pageSize, pageToken: $pageToken) { values { ...SearchResultPaneArtifactFragment _id } nextPageToken } } ... on CondaPackage { conda: artifactsV2(namespace: \"RELEASE\", pageSize: $pageSize, pageToken: $pageToken) { values { ...SearchResultPaneArtifactFragment _id } nextPageToken } } ... on DockerPackage { docker: artifactsV2(namespace: \"RELEASE\", pageSize: $pageSize, pageToken: $pageToken) { values { ...SearchResultPaneArtifactFragment _id } nextPageToken } } ... on FilesPackage { file: artifactsV2(namespace: \"RELEASE\", pageSize: $pageSize, pageToken: $pageToken) { values { ...SearchResultPaneArtifactFragment _id } nextPageToken } } ... on MavenPackage { maven: artifactsV2(namespace: \"RELEASE\", pageSize: $pageSize, pageToken: $pageToken) { values { ...SearchResultPaneArtifactFragment _id } nextPageToken } } ... on PypiPackage { pypi: artifactsV2 { ...SearchResultPaneArtifactFragment _id } } _id }",
	CondaPackageFragment:
		"fragment CondaPackageFragment on CondaPackage { artifactsV2(namespace: \"RELEASE\", pageSize: 25, pageToken: $pageToken) { values { ...CondaArtifactFragment _id } nextPageToken } _id }",
	DockerPackageFragement:
		"fragment DockerPackageFragement on DockerPackage { artifactsV2(namespace: \"RELEASE\", pageSize: 15, pageToken: $pageToken) { values { ...DockerArtifactFragment _id } nextPageToken } _id }",
};
const fragments: Record<string, string> = { ...artifactFragments, ...fragmentsJson, ...moduleFragments, ...insightFragments, ...codeQueries, ...notificationsFragments };
const queries = queriesJson as Record<string, string>;
const fragmentAdditions: Record<string, string> = {
	ValueTypeVersionFragment:
		"fragment ValueTypeVersionFragment on ValueTypeVersion { ...ValueTypesProvenance }",
	LastModifiedColumnResourceMetadata:
		"fragment LastModifiedColumnResourceMetadata on ResourceMetadata { ...RequestAccessResourceMetadata lastModifiedAt }",
	ResourceNameResource:
		"fragment ResourceNameResource on ResourceMetadata { permissions { canOpenLink _id } rid }",
	Marking:
		"fragment Marking on Marking { category { description name _id } description id name permissions { isMember } _id }",
	ObjectTypeVersionFragment:
		"fragment ObjectTypeVersionFragment on ObjectTypeVersion { propertiesV2 { ...PropertyItemFragment _id } }",
	LinkTypeSideFragment:
		"fragment LinkTypeSideFragment on LinkTypeSide { side metadata { apiName displayName visibility } otherSide { metadata { apiName displayName visibility } objectTypeV2 { ...LinkedObjectsSection_ObjectTypeFragment _id } _id } _id }",
};

export type Field = {
	alias: string;
	name: string;
	typeCondition?: string;
	fragmentType?: string;
	selections?: Field[];
	argumentsText?: string;
	directivesText?: string;
};

const ident = /[_A-Za-z][_0-9A-Za-z]*/y;
const ws = /[\s,]+/y;

const skipArgs = (src: string, i: number) => {
	let depth = 0;
	for (; i < src.length; i++) {
		const c = src[i];
		if (c === "(") depth++;
		else if (c === ")") {
			depth--;
			if (depth === 0) return i + 1;
		} else if (c === '"') {
			i++;
			while (i < src.length && src[i] !== '"') {
				if (src[i] === "\\") i++;
				i++;
			}
		}
	}
	return i;
};

const parseSelectionSet = (src: string, start: number): [Field[], number] => {
	const out: Field[] = [];
	let i = start + 1;
	while (i < src.length) {
		ws.lastIndex = i;
		if (ws.test(src)) i = ws.lastIndex;
		const c = src[i];
		if (c === "}") return [out, i + 1];
		if (c === undefined) return [out, i];
		if (c === "#") {
			while (i < src.length && src[i] !== "\n") i++;
			continue;
		}
		if (src.startsWith("...", i)) {
			i += 3;
			ws.lastIndex = i;
			if (ws.test(src)) i = ws.lastIndex;
			if (src.startsWith("on", i) && !/[_0-9A-Za-z]/.test(src[i + 2] ?? "")) {
				i += 2;
				ws.lastIndex = i;
				if (ws.test(src)) i = ws.lastIndex;
				ident.lastIndex = i;
				const tc = ident.exec(src);
				const typeCondition = tc?.[0];
				i = ident.lastIndex;
				ws.lastIndex = i;
				if (ws.test(src)) i = ws.lastIndex;
				while (src[i] === "@") i = skipDirective(src, i);
				ws.lastIndex = i;
				if (ws.test(src)) i = ws.lastIndex;
				if (src[i] === "{") {
					const [sel, next] = parseSelectionSet(src, i);
					i = next;
					out.push({ alias: "", name: "", typeCondition, selections: sel });
				}
			} else if (src[i] === "@" || src[i] === "{") {
				while (src[i] === "@") {
					i = skipDirective(src, i);
					ws.lastIndex = i;
					if (ws.test(src)) i = ws.lastIndex;
				}
				if (src[i] === "{") {
					const [sel, next] = parseSelectionSet(src, i);
					i = next;
					out.push({
						alias: "",
						name: "",
						typeCondition: "__inline",
						selections: sel,
					});
				}
			} else {
				ident.lastIndex = i;
				const fr = ident.exec(src);
				if (fr) {
					i = ident.lastIndex;
					out.push({ alias: "", name: "", typeCondition: `__frag:${fr[0]}` });
				} else {
					i++;
				}
			}
			continue;
		}
		ident.lastIndex = i;
		const m = ident.exec(src);
		if (!m) {
			i++;
			continue;
		}
		const alias = m[0];
		let name = m[0];
		i = ident.lastIndex;
		ws.lastIndex = i;
		if (ws.test(src)) i = ws.lastIndex;
		if (src[i] === ":") {
			i++;
			ws.lastIndex = i;
			if (ws.test(src)) i = ws.lastIndex;
			ident.lastIndex = i;
			const m2 = ident.exec(src);
			if (m2) {
				name = m2[0];
				i = ident.lastIndex;
			}
		}
		ws.lastIndex = i;
		if (ws.test(src)) i = ws.lastIndex;
		let argumentsText: string | undefined;
		if (src[i] === "(") {
			const end = skipArgs(src, i);
			argumentsText = src.slice(i + 1, end - 1);
			i = end;
		}
		ws.lastIndex = i;
		if (ws.test(src)) i = ws.lastIndex;
		const directivesStart = i;
		while (src[i] === "@") {
			i = skipDirective(src, i);
			ws.lastIndex = i;
			if (ws.test(src)) i = ws.lastIndex;
		}
		const directivesText =
			i > directivesStart ? src.slice(directivesStart, i).trim() : undefined;
		if (src[i] === "{") {
			const [sel, next] = parseSelectionSet(src, i);
			i = next;
			out.push({ alias, name, selections: sel, argumentsText, directivesText });
		} else {
			out.push({ alias, name, argumentsText, directivesText });
		}
	}
	return [out, i];
};

const skipDirective = (src: string, i: number) => {
	i++;
	ident.lastIndex = i;
	const m = ident.exec(src);
	i = m ? ident.lastIndex : i;
	ws.lastIndex = i;
	if (ws.test(src)) i = ws.lastIndex;
	if (src[i] === "(") i = skipArgs(src, i);
	return i;
};

const operationSelections = (doc: string): Field[] => {
	const firstOpen = doc.indexOf("{");
	const header = firstOpen >= 0 ? doc.slice(0, firstOpen) : "";
	let open = firstOpen;
	const operationHeader = header.match(
		/^\s*(?:query|mutation|subscription)\s+[_A-Za-z][_0-9A-Za-z]*\s*\(/,
	);
	if (operationHeader) {
		const argsStart = (operationHeader.index ?? 0) + operationHeader[0].length - 1;
		open = doc.indexOf("{", skipArgs(doc, argsStart));
	}
	if (open < 0) return [];
	const [sel] = parseSelectionSet(doc, open);
	const definitions = new Map<string, { type: string; selections: Field[] }>();
	for (const match of doc.matchAll(
		/\bfragment\s+([_A-Za-z][_0-9A-Za-z]*)\s+on\s+([_A-Za-z][_0-9A-Za-z]*)\s*\{/g,
	)) {
		const start = (match.index ?? 0) + match[0].length - 1;
		definitions.set(match[1], {
			type: match[2],
			selections: parseSelectionSet(doc, start)[0],
		});
	}
	if (!definitions.size) return sel;
	const expand = (selections: Field[], seen: Set<string>): Field[] =>
		selections.flatMap((field): Field[] => {
			const name = field.typeCondition?.startsWith("__frag:")
				? field.typeCondition.slice(7)
				: undefined;
			const definition = name ? definitions.get(name) : undefined;
			if (name && definition) {
				if (seen.has(name)) return [];
				return [
					{
						alias: "",
						name: "",
						typeCondition: "__inline",
						fragmentType: definition.type,
						selections: expand(definition.selections, new Set([...seen, name])),
					},
				];
			}
			return [
				{
					...field,
					selections: field.selections
						? expand(field.selections, seen)
						: undefined,
				},
			];
		});
	return expand(sel, new Set());
};

const parseFragment = (name: string): Field[] => {
	const def = fragments[name];
	if (!def) return [];
	const open = def.indexOf("{");
	if (open < 0) return [];
	const [sel] = parseSelectionSet(def, open);
	const extra = fragmentAdditions[name];
	if (extra) sel.push(...parseSelectionSet(extra, extra.indexOf("{"))[0]);
	return sel;
};

const parsedFragments = new Map<string, Field[]>();

const fragmentSelections = (name: string, seen: Set<string>): Field[] => {
	if (seen.has(name)) return [];
	seen.add(name);
	if (!Object.hasOwn(fragments, name)) return [];
	const parsed = parsedFragments.get(name) ?? parseFragment(name);
	parsedFragments.set(name, parsed);
	return parsed;
};

const LIST_NAMES = new Set([
	"searchHistory",
	"values",
	"results",
	"nodes",
	"edges",
	"types",
	"tags",
	"channels",
	"categories",
	"buckets",
	"members",
	"children",
	"ancestors",
	"namedAncestors",
	"dependents",
	"favorites",
	"projects",
	"resources",
	"applications",
	"supportTypes",
	"walkthroughs",
	"aipAssistWalkthroughs",
	"favoriteApplications",
	"recents",
	"items",
	"entries",
	"roles",
	"operations",
	"permissions",
	"markings",
	"organizations",
	"groups",
	"principals",
	"columns",
	"fields",
	"branches",
	"transactions",
	"versions",
	"schedules",
	"builds",
	"jobs",
	"links",
	"properties",
	"propertiesV2",
	"propertyMapping",
	"primaryKeyPropertiesV2",
	"parameters",
	"options",
	"sections",
	"widgets",
	"pages",
	"tabs",
	"notifications",
	"comments",
	"labels",
	"attachments",
	"suggestions",
	"candidates",
	"paths",
	"icons",
]);

const SINGULAR_NAMES = new Set([
	"me",
	"organization",
	"enrollment",
	"marking",
	"permissions",
	"privacySettings",
	"customerDataStatus",
	"metadata",
	"resourceMetadata",
	"page",
	"pageInfo",
	"status",
	"settings",
	"owner",
	"creator",
	"author",
	"assignee",
	"initialAssignee",
	"parent",
	"project",
	"folder",
	"dataset",
	"branch",
	"schema",
	"user",
	"group",
	"principal",
]);

const PRINCIPAL_SINGULAR =
	/^(principal|createdBy|modifiedBy|owner|creator|author|assignee|initialAssignee|sharer|requester|contact|member|user|userWho[A-Za-z]*|applicationOwner)$/;
const PRINCIPAL_PLURAL =
	/^(principals|members|users|owners|creators|authors|assignees|contacts|requesters)$/;

const isPrincipalName = (name: string) => PRINCIPAL_SINGULAR.test(name);

const PAGE_NAMES = new Set([
	"nextPageToken",
	"totalNumberOfResults",
	"values",
	"results",
]);

const isListField = (name: string, selections: Field[]) => {
	if (shapeOf(selections).paged) return false;
	if (PRINCIPAL_SINGULAR.test(name)) return false;
	if (PRINCIPAL_PLURAL.test(name)) return true;
	if (SINGULAR_NAMES.has(name)) return false;
	if (LIST_NAMES.has(name)) return true;
	if (name === "permissions") return false;
	return (
		name.length > 1 &&
		name.endsWith("s") &&
		!name.endsWith("ss") &&
		!name.endsWith("us")
	);
};

const typeNameFor = (name: string) => {
	if (!name) return "Unknown";
	return name.charAt(0).toUpperCase() + name.slice(1);
};

let idSeq = 0;
let idScope = "";
export const scopeSynthIds = (scope: string) => {
	idScope = scope;
	idSeq = 0;
};
const synthId = (sequence: number) =>
	Buffer.from(`fossantir:synth:${idScope}:${sequence}`).toString("base64");

const reserveIds = (count: number) => {
	const first = idSeq;
	idSeq += count;
	return first;
};

type Template = { tree: Record<string, unknown>; ids: number };

type Shape = {
	flat: Field[];
	paged: boolean;
	principal: boolean;
	fragmentType?: string;
	fields: Map<string, Field>;
	templates: Map<string, Template>;
};

const shapes = new WeakMap<Field[], Shape>();

const mergeFields = (flat: Field[]) => {
	const fields = new Map<string, Field>();
	for (const field of flat) {
		const key = field.alias || field.name;
		if (!key) continue;
		const previous = fields.get(key);
		fields.set(
			key,
			previous
				? {
						...field,
						selections: [
							...(previous.selections ?? []),
							...(field.selections ?? []),
						],
					}
				: field,
		);
	}
	return fields;
};

const fragmentTypeOf = (sels: Field[]) => {
	const types = new Set<string>();
	for (const selection of sels) {
		if (selection.fragmentType) {
			types.add(selection.fragmentType);
			continue;
		}
		if (!selection.typeCondition?.startsWith("__frag:")) continue;
		const type = fragments[selection.typeCondition.slice(7)]?.match(
			/\bon\s+([_A-Za-z][_0-9A-Za-z]*)/,
		)?.[1];
		if (type) types.add(type);
	}
	return types.size === 1 ? [...types][0] : undefined;
};

const shapeOf = (sels: Field[]): Shape => {
	const known = shapes.get(sels);
	if (known) return known;
	const flat = flatten(sels, new Set());
	const shape = {
		flat,
		paged: flat.some((field) => PAGE_NAMES.has(field.name)),
		principal: flatIsPrincipal(flat),
		fragmentType: fragmentTypeOf(sels),
		fields: mergeFields(flat),
		templates: new Map(),
	};
	shapes.set(sels, shape);
	return shape;
};

const flatten = (sels: Field[], seen: Set<string>): Field[] => {
	const out: Field[] = [];
	for (const s of sels) {
		if (s.typeCondition?.startsWith("__frag:")) {
			const fname = s.typeCondition.slice("__frag:".length);
			out.push(...flatten(fragmentSelections(fname, seen), seen));
		} else if (s.typeCondition && s.selections) {
			out.push(...flatten(s.selections, seen));
		} else {
			out.push(s);
		}
	}
	return out;
};

const mergeInto = (
	target: Record<string, unknown>,
	extra: Record<string, unknown>,
) => {
	for (const k of Object.keys(extra)) {
		if (k === "__typename") continue;
		const cur = target[k];
		const next = extra[k];
		if (Array.isArray(cur) && Array.isArray(next)) {
			for (let index = 0; index < next.length; index++) {
				const before = cur[index];
				const after = next[index];
				if (
					before &&
					after &&
					typeof before === "object" &&
					typeof after === "object" &&
					!Array.isArray(before) &&
					!Array.isArray(after)
				)
					mergeInto(
						before as Record<string, unknown>,
						after as Record<string, unknown>,
					);
				else if (before == null) cur[index] = after;
			}
			continue;
		}

		if (
			cur &&
			next &&
			typeof cur === "object" &&
			typeof next === "object" &&
			!Array.isArray(cur) &&
			!Array.isArray(next)
		) {
			mergeInto(
				cur as Record<string, unknown>,
				next as Record<string, unknown>,
			);
		} else if (cur === undefined || cur === null) {
			target[k] = next;
		}
	}
};

let slot = 0;

const principalShell = (): Record<string, unknown> => ({
	__typename: "User",
	permissions: {
		__typename: "UserPermissions",
		isCurrentUser: false,
		currentUserMembership: null,
		_id: slot++,
	},
});

const MAX_DEPTH = 80;

const layOut = (
	sels: Field[],
	fieldName: string,
	depth = 0,
): Record<string, unknown> => {
	const { flat, principal, fragmentType } = shapeOf(sels);
	const obj: Record<string, unknown> =
		principal || isPrincipalName(fieldName)
			? principalShell()
			: { __typename: fragmentType ?? typeNameFor(fieldName) };
	if (depth >= MAX_DEPTH) return obj;
	for (const f of flat) {
		if (!f.name || f.name === "__typename") continue;
		const key = f.alias || f.name;
		if (key === "_id") {
			obj._id = slot++;
			continue;
		}
		if (f.selections?.length) {
			const child = isListField(f.name, f.selections)
				? []
				: layOut(f.selections, f.name, depth + 1);
			const prev = obj[key];
			if (
				prev &&
				child &&
				typeof prev === "object" &&
				typeof child === "object" &&
				!Array.isArray(prev) &&
				!Array.isArray(child)
			) {
				mergeInto(
					prev as Record<string, unknown>,
					child as Record<string, unknown>,
				);
			} else if (obj[key] === undefined) {
				obj[key] = child;
			}
		} else if (obj[key] === undefined) {
			obj[key] =
				f.name === "color" && ["icon", "iconV2"].includes(fieldName)
					? "#738091"
					: null;
		}
	}
	return obj;
};

const flatIsPrincipal = (flat: Field[]): boolean => {
	let hasPermissions = false;
	let hasMarker = false;
	for (const f of flat) {
		const n = f.name;
		if (n === "permissions") hasPermissions = true;
		if (
			n === "isCurrentUser" ||
			n === "currentUserMembership" ||
			n === "username" ||
			n === "fullName" ||
			n === "initials"
		)
			hasMarker = true;
	}
	return hasPermissions && hasMarker;
};

const templateOf = (field: Field, selections: Field[]): Template => {
	const { templates } = shapeOf(selections);
	const known = templates.get(field.name);
	if (known) return known;
	slot = 0;
	const tree = layOut(selections, field.name);
	const template = { tree, ids: slot };
	templates.set(field.name, template);
	return template;
};

const stamp = (node: unknown, firstId: number): unknown => {
	if (typeof node === "number") return synthId(firstId + node);
	if (Array.isArray(node)) return [];
	if (typeof node !== "object" || node === null) return node;
	const out: Record<string, unknown> = {};
	for (const key in node)
		out[key] = stamp((node as Record<string, unknown>)[key], firstId);
	return out;
};

export const synthesizeField = (field: Field): unknown => {
	if (!field.selections?.length) return null;
	if (isListField(field.name, field.selections)) return [];
	const { tree, ids } = templateOf(field, field.selections);
	return stamp(tree, reserveIds(ids));
};

export const skipSynthesizedField = (field: Field) => {
	if (!field.selections?.length || isListField(field.name, field.selections))
		return;
	reserveIds(templateOf(field, field.selections).ids);
};

const maxParsedDocuments = 300;
const parsedDocuments = new Map<string, Field[]>();

const parseDocument = (doc: string) => {
	const parsed = parsedDocuments.get(doc) ?? operationSelections(doc);
	parsedDocuments.delete(doc);
	parsedDocuments.set(doc, parsed);
	if (parsedDocuments.size > maxParsedDocuments)
		parsedDocuments.delete(parsedDocuments.keys().next().value as string);
	return parsed;
};

export const operationTopLevel = (
	operationName: string,
	queryText?: string,
): Field[] => {
	const doc = queryText ?? queries[operationName];
	if (!doc) return [];
	return parseDocument(doc);
};

export const operationTopLevelFlat = (
	operationName: string,
	queryText?: string,
): Field[] => {
	const sels = operationTopLevel(operationName, queryText);
	return shapeOf(sels).flat.filter((f) => f.name && f.name !== "__typename");
};

export const operationFields = (query: string) =>
	[...shapeOf(parseDocument(query)).fields.values()].filter(
		(field) => field.name !== "__typename",
	);

export const fieldIncluded = (
	field: Field,
	variables: Record<string, unknown>,
) => {
	for (const [, kind, raw] of field.directivesText?.matchAll(
		/@(include|skip)\s*\(\s*if\s*:\s*(\$?[_A-Za-z][_0-9A-Za-z]*)\s*\)/g,
	) ?? []) {
		const value = raw.startsWith("$")
			? variables[raw.slice(1)]
			: raw === "true";
		if (kind === "include" && value !== true) return false;
		if (kind === "skip" && value === true) return false;
	}
	return true;
};

const argumentTokens = new WeakMap<Field, string[]>();

const tokensOf = (field: Field) => {
	const known = argumentTokens.get(field);
	if (known) return known;
	const tokens =
		field.argumentsText?.match(
			/\$[_A-Za-z][_0-9A-Za-z]*|"(?:\\.|[^"\\])*"|-?\d+(?:\.\d+)?|[_A-Za-z][_0-9A-Za-z]*|[{}[\]:]/g,
		) ?? [];
	argumentTokens.set(field, tokens);
	return tokens;
};

export const fieldArguments = (
	field: Field,
	variables: Record<string, unknown>,
): Record<string, unknown> => {
	if (!field.argumentsText) return {};
	const tokens = tokensOf(field);
	let i = 0;
	const value = (): unknown => {
		const token = tokens[i++];
		if (!token) return undefined;
		if (token.startsWith("$")) return variables[token.slice(1)];
		if (token.startsWith('"')) return JSON.parse(token);
		if (token === "[") {
			const values: unknown[] = [];
			while (i < tokens.length && tokens[i] !== "]") values.push(value());
			i++;
			return values;
		}
		if (token === "{") {
			const object: Record<string, unknown> = {};
			while (i < tokens.length && tokens[i] !== "}") {
				const key = tokens[i++];
				if (tokens[i] === ":") i++;
				object[key] = value();
			}
			i++;
			return object;
		}
		if (token === "null") return null;
		if (token === "true" || token === "false") return token === "true";
		return /^-?\d/.test(token) ? Number(token) : token;
	};
	const args: Record<string, unknown> = {};
	while (i < tokens.length) {
		const key = tokens[i++];
		if (tokens[i] === ":") i++;
		args[key] = value();
	}
	return args;
};

export const operationVariables = (
	query: string,
	variables: Record<string, unknown>,
) => {
	const start = query.indexOf("(");
	if (start < 0 || start > query.indexOf("{")) return variables;
	const header = query.slice(start + 1, skipArgs(query, start) - 1);
	const tokens =
		header.match(
			/\$[_A-Za-z][_0-9A-Za-z]*|"(?:\\.|[^"\\])*"|-?\d+(?:\.\d+)?|[_A-Za-z][_0-9A-Za-z]*|[{}[\]:!=]/g,
		) ?? [];
	const defaults: Record<string, unknown> = {};
	let index = 0;
	while (index < tokens.length) {
		const token = tokens[index++];
		if (!token.startsWith("$")) continue;
		const name = token.slice(1);
		while (
			index < tokens.length &&
			tokens[index] !== "=" &&
			!tokens[index].startsWith("$")
		)
			index++;
		if (tokens[index] !== "=") continue;
		const from = ++index;
		while (index < tokens.length && !tokens[index].startsWith("$")) index++;
		const parsed = fieldArguments(
			{
				name: "",
				alias: "",
				argumentsText: `${name}: ${tokens.slice(from, index).join(" ")}`,
			},
			{},
		);
		defaults[name] = parsed[name];
	}
	return { ...defaults, ...variables };
};

export const explicitNull = Symbol("explicitNull");

export const completeField = (
	field: Field,
	real: unknown,
	resolveChild?: (field: Field, parent: Record<string, unknown>) => unknown,
): unknown => {
	if (real === null || real === explicitNull) return null;
	if (real instanceof Promise)
		return real.then((resolved) => completeField(field, resolved, resolveChild));
	if (!field.selections?.length) return real ?? synthesizeField(field);
	if (["string", "number", "boolean"].includes(typeof real)) return real;
	if (Array.isArray(real)) {
		const mapped = real.map((item) => completeField(field, item, resolveChild));
		return mapped.some((item) => item instanceof Promise)
			? Promise.all(mapped)
			: mapped;
	}
	const source =
		typeof real === "object" && real !== null
			? (real as Record<string, unknown>)
			: {};
	const { tree, ids } = templateOf(field, field.selections);
	const firstId = reserveIds(ids);
	const { fields } = shapeOf(field.selections);
	const result: Record<string, unknown> = {};
	for (const key in tree)
		result[key] =
			fields.get(key)?.selections?.length || Object.hasOwn(source, key)
				? null
				: stamp(tree[key], firstId);
	assignSettled(result, source);
	for (const [key, child] of fields) {
		if (child.name === "__typename") continue;
		const resolved = resolveChild?.(child, source);
		const value =
			resolved !== undefined
				? resolved
				: Object.hasOwn(source, key)
					? source[key]
					: source[child.name];
		if (value instanceof Promise) {
			result[key] = value.then((resolvedValue) => {
				if (resolvedValue === explicitNull) return null;
				if (!child.selections?.length) return resolvedValue;
				return resolvedValue === undefined
					? synthesizeField(child)
					: completeField(child, resolvedValue, resolveChild);
			});
			continue;
		}
		if (value === explicitNull) {
			result[key] = null;
			continue;
		}
		if (!child.selections?.length) {
			if (value !== undefined) result[key] = value;
			continue;
		}
		result[key] =
			value === undefined
				? synthesizeField(child)
				: completeField(child, value, resolveChild);
	}
	return result;
};

export const selectionFields = (field: Field) =>
	shapeOf(field.selections ?? []).fields;
