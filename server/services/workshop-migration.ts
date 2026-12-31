import { conjureErrorResponse } from "../lib/conjure";
import { json, type Service } from "../router";
import workshop from "./workshop";

type RecordValue = Record<string, unknown>;

const record = (value: unknown): RecordValue | undefined =>
	value && typeof value === "object" && !Array.isArray(value)
		? (value as RecordValue)
		: undefined;

const supported = new Set([
	"absolute", "add", "concat", "divide", "lengthString", "lowercase",
	"multiply", "negate", "subtract", "substring", "uppercase",
]);

const reference = (referenceId: string) => ({ type: "reference", reference: { referenceId } });

const migrateDefinition = (definition: RecordValue) => {
	const result = structuredClone(definition);
	const variables = record(result.variableDefinitions) ?? {};
	let changed = false;
	for (const variable of Object.values(variables)) {
		const value = record(record(variable)?.value);
		if (value?.type !== "transformList") continue;
		const list = record(value.transformList);
		if (!Array.isArray(list?.transforms)) continue;
		const transforms: RecordValue[] = [];
		for (const entry of list.transforms) {
			const transform = record(entry);
			const operation = record(transform?.operation);
			if (typeof operation?.type !== "string" || !supported.has(operation.type)) {
				transforms.push(entry);
				continue;
			}
			const guards: RecordValue[] = [];
			const rewrite = (value: unknown): unknown => {
				if (Array.isArray(value)) return value.map(rewrite);
				const node = record(value);
				if (!node) return value;
				const variableId = record(node.variable)?.variableId;
				if (node.type === "variable" && typeof variableId === "string" && Object.hasOwn(variables, variableId)) {
					const source = record(variables[variableId]);
					const outputType = record(source?.type);
					if (!outputType || !["number", "string"].includes(String(outputType.type)) || record(source?.value)?.type === "staticValue") return value;
					const failedId = crypto.randomUUID();
					const safeId = crypto.randomUUID();
					guards.push({
						referenceId: failedId,
						inlined: true,
						operation: { type: "isFailed", isFailed: { value } },
					}, {
						referenceId: safeId,
						inlined: true,
						operation: {
							type: "ifElse",
							ifElse: {
								outputType,
								ifClause: {
									condition: reference(failedId),
									output: { type: "undefined", undefined: {} },
								},
								elseIfClauses: [],
								elseClause: { output: value },
							},
						},
					});
					changed = true;
					return reference(safeId);
				}
				return Object.fromEntries(Object.entries(node).map(([key, item]) => [key, rewrite(item)]));
			};
			const rewritten = rewrite(operation);
			transforms.push(...guards, { ...transform, operation: rewritten });
		}
		list.transforms = transforms;
	}
	return changed ? result : null;
};

const service: Service = {
	name: "workshop-migration",
	prefix: "/carbon-server/api/migrations",
	async handle(ctx) {
		const match = ctx.path.slice(service.prefix.length).match(/^\/([^/]+)\/failed-transforms\/prepare$/);
		if (!match || ctx.method !== "POST") return;
		const moduleRid = decodeURIComponent(match[1]);
		const path = `/carbon-server/api/modules/v2/${encodeURIComponent(moduleRid)}/versions-latest`;
		const response = await workshop.handle({ ...ctx, path, body: async () => ({}) });
		if (!response) return conjureErrorResponse("NOT_FOUND", undefined, { moduleRid });
		if (!response.ok) return response;
		const { module } = await response.json();
		return json(migrateDefinition(module.definition));
	},
};

export default service;
export const aiFdeMigration: Service = {
	name: "workshop-migration-ai-fde",
	prefix: "/ai-fde/api/migrations",
	handle: (ctx) => service.handle({ ...ctx, path: ctx.path.replace("/ai-fde/api/migrations", service.prefix) }),
};
