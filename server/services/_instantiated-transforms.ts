import { compileExpression } from "../lib/pbx-expressions";
import { matchMetadataColumns } from "../lib/pbx-translate";

type Json = Record<string, any>;

const convert = (value: any): any => {
	if (!value || typeof value !== "object" || Array.isArray(value)) return value;
	const type = value.type;
	if (type === "primitive" || type === "expression") return convert(value[type]);
	if (type === "column") return { type, columnName: value.column?.columnName ?? value.columnName };
	if (type === "literal" && value.literal) {
		const literal = value.literal;
		return { type, value: literal[literal.type]?.value ?? null, dataType: literal.type };
	}
	if (type === "columnExpression" && value.columnExpression) {
		const call = value.columnExpression;
		return { type, expressionId: call.expressionId, arguments: Object.fromEntries(Object.entries(call.arguments ?? {}).map(([k, v]) => [k, convert(v)])) };
	}
	return value;
};

export const expressionOutputType = (request: Json) => {
	try {
		const columns = Object.fromEntries((request.inputSchema ?? []).map((column: Json) => [column.name, typeof column.type === "string" ? column.type : column.type?.type ?? column.types?.[0]?.physicalType?.type]));
		const result = compileExpression(convert(request.expression), columns);
		const type = result.type;
		return { type: "success", success: { outputType: { types: [{ physicalType: { type, [type]: {} } }] } } };
	} catch (error) {
		return { type: "error", error: { errors: [{ type: "generic", generic: { message: error instanceof Error ? error.message : "Invalid expression" } }] } };
	}
};

export const matchingMetadataColumns = (request: Json) => {
	try {
		const names = (request.schema ?? []).map((column: Json) => column.name);
		return { type: "success", success: { columns: matchMetadataColumns(request.metadataExpression, names) } };
	} catch (error) {
		return { type: "error", error: { errors: [{ type: "generic", generic: { message: error instanceof Error ? error.message : "Invalid metadata expression" } }] } };
	}
};
