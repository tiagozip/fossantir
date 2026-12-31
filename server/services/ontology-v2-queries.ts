import { json, type Service } from "../router";
import executor from "./function-executor";
import { listPublishedFunctions } from "./function-registry";
import { queryApiNameOf } from "./ontology-v2-metadata";

const prefix = "/api/v2/ontologies";
const executorPrefix = "/function-executor/api";
const queryPath = /^\/[^/]+\/queries\/([^/]+)\/execute$/;
const isoDate = /^\d{4}-\d{2}-\d{2}$/;
const primitiveKinds: Record<string, "string" | "number" | "boolean"> = {
	string: "string",
	boolean: "boolean",
	integer: "number",
	long: "number",
	float: "number",
	double: "number",
};

type DataType = { type?: string; [key: string]: unknown };
type StructField = { name: string; dataType?: DataType };
type RawInput = { name: string; required: boolean; dataType?: DataType };
type Reference = { __apiName: string; __primaryKey: string | number };
type Tagged = { kind: "date" | "timestamp"; value: string };
type ExecutionResult =
	| { type: "success"; success: { returnValue: unknown } }
	| {
			type: "failed";
			failed: {
				type: string;
				invalidInputs?: { parameterId: string }[];
				runtimeError?: { message: string };
			};
	  };

export class ValueError extends Error {}

const nested = (dataType: DataType | undefined, key: string) =>
	dataType?.[key] as Record<string, unknown> | undefined;

const isReference = (value: unknown): value is Reference => {
	const ref = value as Partial<Reference> | null | undefined;
	return (
		typeof ref?.__apiName === "string" &&
		(typeof ref.__primaryKey === "string" || typeof ref.__primaryKey === "number")
	);
};

const toReference = (value: Reference): Reference => ({
	__apiName: value.__apiName,
	__primaryKey: value.__primaryKey,
});

const isTagged = (value: unknown): value is Tagged => {
	const tagged = value as Partial<Tagged> | null | undefined;
	return (
		(tagged?.kind === "date" || tagged?.kind === "timestamp") &&
		typeof tagged.value === "string"
	);
};

const decodeDate = (value: unknown): Tagged => {
	if (typeof value !== "string" || !isoDate.test(value))
		throw new ValueError("expected a date as YYYY-MM-DD");
	const parsed = Date.parse(value);
	if (Number.isNaN(parsed) || new Date(parsed).toISOString().slice(0, 10) !== value)
		throw new ValueError("expected a real calendar date as YYYY-MM-DD");
	return { kind: "date", value };
};

const decodeTimestamp = (value: unknown): Tagged => {
	const parsed = typeof value === "string" ? Date.parse(value) : Number.NaN;
	if (Number.isNaN(parsed)) throw new ValueError("expected an ISO 8601 timestamp");
	return { kind: "timestamp", value: new Date(parsed).toISOString() };
};

const uniqueItems = (items: unknown[]) => {
	const seen = new Set<string>();
	return items.filter((item) => {
		const key = JSON.stringify(item);
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
};

export const decodeValue = (value: unknown, dataType?: DataType): unknown => {
	if (value === null || value === undefined) return null;
	const type = dataType?.type ?? "";
	if (type === "date") return decodeDate(value);
	if (type === "timestamp") return decodeTimestamp(value);
	if (type === "list" || type === "set") {
		if (!Array.isArray(value)) throw new ValueError(`expected a ${type}`);
		const elementType = nested(dataType, type)?.elementsType as DataType | undefined;
		const items = value.map((item) => decodeValue(item, elementType));
		return type === "list" ? items : uniqueItems(items);
	}
	if (type === "objectSet") {
		if (!Array.isArray(value) || !value.every(isReference))
			throw new ValueError("expected an object set of object references");
		return value.map(toReference);
	}
	if (type === "object") {
		if (!isReference(value)) throw new ValueError("expected an object reference");
		return toReference(value);
	}
	if (Object.hasOwn(primitiveKinds, type)) {
		const expected = primitiveKinds[type];
		if (typeof value !== expected)
			throw new ValueError(`expected a ${expected} for ${type}`);
		if ((type === "integer" || type === "long") && !Number.isInteger(value))
			throw new ValueError(`expected a whole number for ${type}`);
		return value;
	}
	if (type === "struct" && (typeof value !== "object" || Array.isArray(value)))
		throw new ValueError("expected a struct");
	if (Array.isArray(value)) return value.map((item) => decodeValue(item));
	if (isReference(value)) return toReference(value);
	if (typeof value !== "object") return value;
	const fields = (nested(dataType, "struct")?.fields ?? []) as StructField[];
	return Object.fromEntries(
		Object.entries(value).map(([key, field]) => [
			key,
			decodeValue(field, fields.find((item) => item.name === key)?.dataType),
		]),
	);
};

export const encodeValue = (value: unknown): unknown => {
	if (value === null || value === undefined) return null;
	if (value instanceof Date) return value.toISOString();
	if (value instanceof Set) return encodeValue([...value]);
	if (Array.isArray(value)) return value.map((item) => encodeValue(item));
	if (typeof value !== "object") return value;
	if (isTagged(value)) return value.value;
	if (isReference(value)) return toReference(value);
	return Object.fromEntries(
		Object.entries(value).map(([key, field]) => [key, encodeValue(field)]),
	);
};

const problem = (
	status: number,
	errorCode: string,
	errorName: string,
	parameters: Record<string, unknown>,
) =>
	json(
		{ errorCode, errorName, errorInstanceId: crypto.randomUUID(), parameters },
		{ status },
	);

const invalidParameter = (parameterId: string, message: string) =>
	problem(400, "INVALID_ARGUMENT", "Ontologies:InvalidParameterValue", {
		parameterId,
		message,
	});

const findQuery = (queryApiName: string) =>
	listPublishedFunctions().find(
		(fn) =>
			fn.apiName === queryApiName ||
			queryApiNameOf(fn) === queryApiName ||
			fn.rid === queryApiName,
	);

const runFunction = async (
	functionRid: string,
	version: string,
	parameters: Record<string, unknown>,
) => {
	const url = new URL(
		`http://localhost${executorPrefix}/functions/${encodeURIComponent(functionRid)}/versions/${encodeURIComponent(version)}/execute`,
	);
	const response = await executor.handle({
		path: url.pathname,
		url,
		method: "POST",
		req: new Request(url, { method: "POST" }),
		body: async () => ({ parameters }),
	});
	if (!response) return undefined;
	const payload = (await response.json()) as
		| { executionResult?: ExecutionResult }
		| undefined;
	return payload?.executionResult;
};

const svc: Service = {
	name: "ontologyV2Queries",
	prefix,
	handle: async ({ path, method, url, body }) => {
		const match = path.slice(prefix.length).match(queryPath);
		if (method !== "POST" || !match) return undefined;
		const queryApiName = decodeURIComponent(match[1]);
		const requestedVersion = url.searchParams.get("version");

		const fn = findQuery(queryApiName);
		if (!fn)
			return problem(404, "NOT_FOUND", "Ontologies:QueryNotFound", {
				query: queryApiName,
			});
		const version = requestedVersion ?? fn.versions[0]?.version;
		const spec = fn.versions.find((entry) => entry.version === version);
		if (!spec)
			return problem(404, "NOT_FOUND", "Ontologies:QueryNotFound", {
				query: queryApiName,
				version,
			});

		const request = (await body()) ?? {};
		const parameters = (request.parameters ?? {}) as Record<string, unknown>;
		const inputs = spec.rawInputs as RawInput[];
		const declared = new Set(inputs.map((input) => input.name));
		const unknown = Object.keys(parameters).find((name) => !declared.has(name));
		if (unknown !== undefined) return invalidParameter(unknown, "unknown parameter");

		const prepared: Record<string, unknown> = {};
		for (const input of inputs) {
			const raw = parameters[input.name];
			if (raw === undefined) {
				if (input.required)
					return invalidParameter(input.name, "required parameter is missing");
				continue;
			}
			try {
				prepared[input.name] = decodeValue(raw, input.dataType);
			} catch (error) {
				if (error instanceof ValueError)
					return invalidParameter(input.name, error.message);
				throw error;
			}
		}

		const result = await runFunction(fn.rid, spec.version, prepared);
		if (result?.type === "success")
			return json({ value: encodeValue(result.success.returnValue) });
		if (result?.type === "failed" && result.failed.type === "invalidInputs") {
			const parameterId = result.failed.invalidInputs?.[0]?.parameterId ?? "";
			return invalidParameter(parameterId, "the query rejected this parameter");
		}
		return problem(409, "CONFLICT", "Ontologies:QueryEncounteredUserFacingError", {
			functionRid: fn.rid,
			functionVersion: spec.version,
			message:
				result?.type === "failed"
					? (result.failed.runtimeError?.message ?? result.failed.type)
					: "the query did not return a value",
		});
	},
};

export default svc;
