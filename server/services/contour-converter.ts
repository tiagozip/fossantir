import { assertAccess } from "../lib/access";
import { datasetFields } from "../lib/contour-data";
import { json, type Service } from "../router";

type RecordValue = Record<string, unknown>;
const record = (value: unknown): value is RecordValue => !!value && typeof value === "object" && !Array.isArray(value);
const identifierOf = (description: RecordValue): string | undefined => {
	const identifier = description.identifier;
	if (typeof identifier === "string") return identifier;
	const plan = record(description.plan) ? description.plan : undefined;
	const root = record(plan?.root) ? plan.root : undefined;
	if (typeof root?.rid !== "string") return undefined;
	return `${root.rid}:${typeof root.branch === "string" ? root.branch : "master"}`;
};
const splitIdentifier = (identifier: string) => {
	const separator = identifier.indexOf(":");
	return separator < 0 ? { rid: identifier, branch: "master" } : { rid: identifier.slice(0, separator), branch: identifier.slice(separator + 1) };
};
const service: Service = {
	name: "contour-converter",
	prefix: "/ai-fde/api/contour-converter/from-latitude-set-description/v2",
	async handle({ path, method, body }) {
		if (path !== service.prefix || method !== "POST") return undefined;
		const input = await body();
		const description = record(input?.latitudeSetDescription) ? input.latitudeSetDescription : undefined;
		if (!description) return json({ type: "errors", errors: [{ type: "validation", validation: {} }] });
		const projection = description.type === "selectColumns";
		const source = projection && record(description.origin ?? description.parent) ? (description.origin ?? description.parent) as RecordValue : description;
		if (source.type !== "initial" && !(source.type === "fossantirPlan" && record(source.plan) && Array.isArray(source.plan.ops) && source.plan.ops.length === 0))
			return json({ type: "errors", errors: [{ type: "noConversionAvailable", noConversionAvailable: { boardType: String(source.type ?? "unknown") } }] });
		const identifier = identifierOf(source);
		if (!identifier) return json({ type: "errors", errors: [{ type: "noConversionAvailable", noConversionAvailable: { boardType: String(description.type ?? "unknown") } }] });
		const { rid, branch } = splitIdentifier(identifier);
		await assertAccess(rid);
		const fields = await datasetFields(rid, branch);
		if (!fields) return json({ type: "errors", errors: [{ type: "invalidDatasetIdentifier", invalidDatasetIdentifier: { identifier } }] });
		const transformId = `contour-${crypto.randomUUID()}`;
		const dataset = { type: "primitive", primitive: { type: "dataset", dataset: { rid, readMode: "DEFAULT" } } };
		const selected = projection ? description.selectedColumns ?? description.columns : undefined;
		const names = Array.isArray(selected) ? selected.map((column) => typeof column === "string" ? column : record(column) ? column.identifier ?? column.name : undefined) : [];
		if (projection && (!Array.isArray(selected) || names.some((name) => typeof name !== "string" || !fields.some((field) => field.name === name))))
			return json({ type: "errors", errors: [{ type: "validation", validation: {} }] });
		const columns = { type: "composite", composite: { type: "list", list: { elements: names.map((name) => ({ type: "primitive", primitive: { type: "column", column: { columnName: name } } })) } } };
		const transform = { id: transformId, name: "Contour input", transformId: projection ? "project" : "noOpTable", transformVersion: { major: 1 }, arguments: { dataset, ...(projection ? { columns } : {}) } };
		const pipelineArguments = Array.isArray(input.parameterInfoList) ? input.parameterInfoList.map((parameter: RecordValue) => ({ id: parameter.id, name: parameter.name, type: parameter.type, defaultValue: parameter.value })) : [];
		return json({ type: "success", success: { transforms: [transform], pipelineArguments, headTransform: { type: "transformOutputParameter", transformOutputParameter: { id: transformId, parameterId: "dataset" } }, columns: (projection ? fields.filter((field) => names.includes(field.name)) : fields).map((field) => ({ name: field.name, fieldType: field.type })) } });
	},
};
export default service;
