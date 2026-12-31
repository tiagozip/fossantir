import { authorize, WRITE } from "./access";

type Json = Record<string, unknown>;

export const TEMPLATE_STATUSES = ["UNRELEASED", "RELEASED", "BLACKLISTED"];

const isRecord = (value: unknown): value is Json =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const records = (value: unknown): Json[] => (Array.isArray(value) ? value.filter(isRecord) : []);

const textMap = (value: unknown): Json => (isRecord(value) ? value : {});

const languages: Record<string, string> = { PYSPARK: "PYTHON", SPARK_SQL: "SQL", R: "R" };

export const templateFolder = (template: Json) => {
	const folder = template.parentFolderRid ?? template.parent;
	return typeof folder === "string" && folder ? folder : undefined;
};

export const canReadTemplate = async (template: Json) => {
	const folder = templateFolder(template);
	return !folder || (await authorize(folder)).allowed;
};

export const canSaveTemplateIn = async (request: Json, previous?: Json) => {
	const folder = templateFolder(request);
	if (!folder || (previous && folder === templateFolder(previous))) return true;
	return (await authorize(folder, WRITE)).allowed;
};

export const readableTemplates = async (templates: Json[]) => {
	const readable = await Promise.all(templates.map(canReadTemplate));
	return templates.filter((_, index) => readable[index]);
};

export const importedTemplate = (file: Json): Json => {
	if (isRecord(file.contents) || typeof file.codeTemplate !== "string") return file;
	const { codeTemplate, codeLanguage, vectorLanguage, templateApiVersion, inputDatasets, ...rest } = file;
	return {
		...rest,
		contents: {
			type: "code",
			code: {
				codeTemplate,
				codeLanguage: codeLanguage ?? languages[String(vectorLanguage)] ?? "PYTHON",
				shouldPersist: false,
			},
		},
		columns: file.columns ?? [],
		parameters: file.parameters ?? [],
		condaDependencies: file.condaDependencies ?? [],
		inputDatasets: records(inputDatasets).map(({ anchorDataset, anchorDatasetRid, ...input }) => ({
			...input,
			...(typeof anchorDatasetRid === "string" ? { anchorDataset: anchorDatasetRid } : {}),
		})),
	};
};

const parameterText = (value: unknown) => (isRecord(value) && "value" in value ? value.value : value);

const conditionHolds = (condition: unknown, values: Json): boolean => {
	if (!isRecord(condition)) return false;
	if (condition.type !== "AND" && condition.type !== "OR")
		return typeof condition.key === "string" && !!values[condition.key] && values[condition.key] === condition.value;
	const nested = records(condition.conditions);
	if (!nested.length) return false;
	return condition.type === "AND"
		? nested.every((item) => conditionHolds(item, values))
		: nested.some((item) => conditionHolds(item, values));
};

const nestedParameters = (parameters: Json[]): Json[] =>
	parameters.flatMap((parameter) => [
		parameter,
		...nestedParameters(records(parameter.content).flatMap((item) => (isRecord(item.parameter) ? [item.parameter] : []))),
	]);

const templateValues = (template: Json, request: Json): Json => {
	const workbook = textMap(textMap(request.parameterSet).parameters);
	const lookup = (key: string, params: Json, names: Json) => {
		const name = names[key];
		return (typeof name === "string" ? parameterText(workbook[name]) : undefined) ?? params[key];
	};
	const params = textMap(request.paramMap);
	const names = textMap(request.workbookParamMap);
	const group = textMap(request.templateGroup);
	const groupNames = textMap(request.templateGroupParamMap);
	const parameters = nestedParameters(records(template.parameters));
	const keys = new Set([
		...Object.keys(workbook),
		...Object.keys(params),
		...Object.keys(names),
		...Object.keys(groupNames),
		...parameters.map((parameter) => String(parameter.key)),
	]);
	const defaults = Object.fromEntries(parameters.map((parameter) => [parameter.key, parameter.defaultValue]));
	return Object.fromEntries(
		[...keys].map((key) => [
			key,
			lookup(key, params, names) ??
				lookup(String(groupNames[key]), textMap(group.paramMap), textMap(group.workbookParamMap)) ??
				parameterText(workbook[key]) ??
				defaults[key],
		]),
	);
};

const TAG = /\{\{([#^])\s*([^{}]+?)\s*\}\}([\s\S]*?)\{\{\/\s*\2\s*\}\}|\{\{\{?\s*([^{}#^/]+?)\s*\}?\}\}/g;

const sectionShown = (parameter: Json | undefined, value: unknown, values: Json) => {
	if (parameter?.paramType === "GROUP") return true;
	if (parameter?.paramType === "IF") return conditionHolds(parameter.condition, values);
	if (Array.isArray(value)) return value.length > 0;
	return !!value && !["false", "False", "FALSE"].includes(String(value));
};

const renderSections = (source: string, values: Json, parameters: Map<string, Json>): string =>
	source.replace(TAG, (match, marker: string | undefined, section: string, body: string, name: string) => {
		if (!marker) return String(values[name] ?? match);
		const value = values[section];
		const shown = sectionShown(parameters.get(section), value, values);
		if (marker === "^") return shown ? "" : renderSections(body, values, parameters);
		if (!shown) return "";
		const items = Array.isArray(value) ? value : [{}];
		return items.map((item) => renderSections(body, { ...values, ...textMap(item) }, parameters)).join("");
	});

const withAlias = (code: string, language: unknown, alias: unknown) => {
	if (typeof alias !== "string" || !alias) return code;
	if (language === "PYTHON") return code.replace(/^(def\s+)\w+(?=\s*\()/m, (_match, head: string) => `${head}${alias}`);
	if (language === "R") return code.replace(/^[\w.]+(?=\s*<-\s*function\s*\()/m, () => alias);
	return code;
};

export const renderTemplate = (template: Json, request: Json) => {
	const code = textMap(textMap(template.contents).code);
	if (typeof code.codeTemplate !== "string") return undefined;
	const parameters = new Map(
		nestedParameters(records(template.parameters)).map((parameter) => [String(parameter.key), parameter]),
	);
	const rendered = renderSections(code.codeTemplate, templateValues(template, request), parameters);
	return withAlias(rendered, code.codeLanguage, request.alias);
};
