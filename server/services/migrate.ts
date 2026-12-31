import { kvGet, kvSet } from "../db";
import { invalidArgument } from "../lib/conjure";
import { json, type Service } from "../router";
import { logicTransforms } from "./_logic-contracts";
import { datasetTransformDefinitions } from "./eddie";

type Value = Record<string, unknown>;
type Version = { major: number; minor?: number; patch?: number };

const isValue = (value: unknown): value is Value => typeof value === "object" && value !== null && !Array.isArray(value);
const versionOrder = (a: Version, b: Version) => a.major - b.major || (a.minor ?? 0) - (b.minor ?? 0) || (a.patch ?? 0) - (b.patch ?? 0);
const definitions = [...logicTransforms, ...datasetTransformDefinitions];
const record = async (operation: string, input: unknown, output: unknown) => {
	const history = (await kvGet<Array<{ operation: string; input: unknown; output: unknown }>>("migrate", "history")) ?? [];
	history.push({ operation, input, output });
	await kvSet("migrate", "history", history.slice(-100));
	return output;
};

const migrateFunction = (value: Value) => {
	const transform = value.type === "transform" ? value.transform : value;
	const id = isValue(transform) ? transform.transformId : undefined;
	const definition = definitions.filter((entry) => entry.id === id).sort((a, b) => versionOrder(b.version, a.version))[0];
	if (!definition || !isValue(transform)) return undefined;
	const next = { ...transform, transformVersion: definition.version };
	return value.type === "transform" ? { ...value, transform: next } : next;
};

const single = (value: Value) => {
	const next = migrateFunction(value);
	if (next) return { type: "success", success: { function: next } };
	const transform = isValue(value.transform) ? value.transform : value;
	const expression = isValue(value.columnExpression) ? value.columnExpression : value;
	const functionId = typeof transform.transformId === "string"
		? { type: "transform", transform: { transformId: transform.transformId, version: transform.transformVersion } }
		: { type: "expression", expression: { expressionId: expression.expressionId, version: expression.expressionVersion } };
	return { type: "error", error: { errors: [{ type: "functionMigrationNotSupportedError", functionMigrationNotSupportedError: { functionId } }] } };
};

const snapshot = (value: unknown): unknown => {
	if (Array.isArray(value)) return value.map(snapshot);
	if (!isValue(value)) return value;
	const migrated = Object.fromEntries(Object.entries(value).map(([key, child]) => [key, snapshot(child)]));
	return migrateFunction(migrated) ?? migrated;
};

const mount = (base: string): Service => ({
	name: "migrate",
	prefix: `${base}/migrate`,
	async handle({ path, method, body }) {
		if (method !== "PUT") return undefined;
		const operation = path.slice(`${base}/migrate`.length);
		if (operation !== "/single" && operation !== "/batch" && operation !== "/migrate-snapshot") return undefined;
		const input: unknown = await body();
		if (!isValue(input)) return invalidArgument();
		if (operation === "/single") return isValue(input.function) ? json(await record(operation, input, single(input.function))) : invalidArgument();
		if (operation === "/batch") {
			if (!Array.isArray(input.functions) || !input.functions.every(isValue)) return invalidArgument();
			return json(await record(operation, input, input.functions.map(single)));
		}
		return json(await record(operation, input, snapshot(input)));
	},
});

export default mount("/ai-fde/api");
export const eddieMigrate = mount("/eddie/api");
