import { json, type Service } from "../router";
import { logicTransforms } from "./_logic-contracts";

type Data = Record<string, unknown>;
const record = (value: unknown): Data =>
	value && typeof value === "object" && !Array.isArray(value)
		? (value as Data)
		: {};
const substitute = (value: unknown, args: Data): unknown => {
	if (Array.isArray(value)) return value.map((child) => substitute(child, args));
	if (!value || typeof value !== "object") return value;
	const node = record(value);
	if (node.type === "argument" || node.type === "parameter") {
		const reference = record(node[String(node.type)]);
		const id = String(reference.id ?? reference.argumentId ?? reference.parameterId ?? "");
		if (id in args) return structuredClone(args[id]);
	}
	return Object.fromEntries(
		Object.entries(node).map(([key, child]) => [key, substitute(child, args)]),
	);
};

export default {
	name: "instantiated-transform-expansion",
	prefix: "/eddie/api/instantiated-transforms",
	async handle({ path, method, body }) {
		if (method !== "POST" || path !== "/eddie/api/instantiated-transforms/expand-transform")
			return undefined;
		const input = record(await body());
		const instance = record(input.transform ?? input.instantiatedTransform ?? input);
		const definitions = Array.isArray(input.definitions)
			? input.definitions.map(record)
			: [];
		const supplied = record(input.definition ?? input.transformDefinition);
		const transformId = String(instance.transformId ?? supplied.id ?? "");
		const definition = Object.keys(supplied).length
			? supplied
			: definitions.find((item) => item.id === transformId) ??
				logicTransforms.find((item) => item.id === transformId);
		if (!definition)
			return json({
				type: "error",
				error: { errors: [{ type: "transformNotFound", transformNotFound: { transformId } }] },
			});
		const args = record(instance.arguments);
		const children = Array.isArray(definition.transforms)
			? definition.transforms
			: [instance];
		const expanded = children.map((child) => substitute(child, args));
		return json({
			type: "success",
			success: {
				transforms: expanded,
				outputs: substitute(definition.outputs ?? {}, args),
			},
		});
	},
} satisfies Service;
