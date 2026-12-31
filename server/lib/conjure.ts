import { json } from "../router";

export type ConjureErrorCode =
	| "UNAUTHORIZED"
	| "INVALID_ARGUMENT"
	| "PERMISSION_DENIED"
	| "NOT_FOUND"
	| "CONFLICT"
	| "REQUEST_ENTITY_TOO_LARGE"
	| "FAILED_PRECONDITION"
	| "INTERNAL"
	| "TIMEOUT"
	| "CUSTOM_CLIENT"
	| "CUSTOM_SERVER";

const STATUS_FOR_CODE: Record<ConjureErrorCode, number> = {
	UNAUTHORIZED: 401,
	INVALID_ARGUMENT: 400,
	PERMISSION_DENIED: 403,
	NOT_FOUND: 404,
	CONFLICT: 409,
	REQUEST_ENTITY_TOO_LARGE: 413,
	FAILED_PRECONDITION: 500,
	INTERNAL: 500,
	TIMEOUT: 500,
	CUSTOM_CLIENT: 400,
	CUSTOM_SERVER: 500,
};

export const DEFAULT_ERROR_NAME: Record<ConjureErrorCode, string> = {
	UNAUTHORIZED: "Default:Unauthorized",
	INVALID_ARGUMENT: "Default:InvalidArgument",
	PERMISSION_DENIED: "Default:PermissionDenied",
	NOT_FOUND: "Default:NotFound",
	CONFLICT: "Default:Conflict",
	REQUEST_ENTITY_TOO_LARGE: "Default:RequestEntityTooLarge",
	FAILED_PRECONDITION: "Default:FailedPrecondition",
	INTERNAL: "Default:Internal",
	TIMEOUT: "Default:Timeout",
	CUSTOM_CLIENT: "Default:InvalidArgument",
	CUSTOM_SERVER: "Default:Internal",
};

export const errorCodeToStatus = (code: ConjureErrorCode) =>
	STATUS_FOR_CODE[code];

export const statusToErrorCode = (status: number): ConjureErrorCode => {
	switch (status) {
		case 400:
			return "INVALID_ARGUMENT";
		case 401:
			return "UNAUTHORIZED";
		case 403:
			return "PERMISSION_DENIED";
		case 404:
			return "NOT_FOUND";
		case 409:
			return "CONFLICT";
		case 413:
			return "REQUEST_ENTITY_TOO_LARGE";
		default:
			return "INTERNAL";
	}
};

export type ConjureErrorBody = {
	errorCode: ConjureErrorCode;
	errorName: string;
	errorInstanceId: string;
	parameters: Record<string, unknown>;
};

const isConjureErrorCode = (value: unknown): value is ConjureErrorCode =>
	typeof value === "string" && Object.hasOwn(STATUS_FOR_CODE, value);

export const completeErrorEnvelope = (data: unknown, status?: number) => {
	if (typeof data !== "object" || data === null || Array.isArray(data))
		return { body: data, status };
	const record = data as Record<string, unknown>;
	if (typeof record.errorCode !== "string" || (status ?? 200) < 400)
		return { body: data, status };
	const code = isConjureErrorCode(record.errorCode)
		? record.errorCode
		: statusToErrorCode(status ?? 500);
	return {
		body: {
			...record,
			errorName:
				typeof record.errorName === "string" && record.errorName !== ""
					? record.errorName
					: DEFAULT_ERROR_NAME[code],
			errorInstanceId:
				typeof record.errorInstanceId === "string"
					? record.errorInstanceId
					: crypto.randomUUID(),
			parameters:
				typeof record.parameters === "object" && record.parameters !== null
					? record.parameters
					: {},
		},
		status,
	};
};

export const conjureError = (
	code: ConjureErrorCode,
	errorName: string = DEFAULT_ERROR_NAME[code],
	parameters: Record<string, unknown> = {},
): ConjureErrorBody => ({
	errorCode: code,
	errorName,
	errorInstanceId: crypto.randomUUID(),
	parameters,
});

export const conjureErrorResponse = (
	code: ConjureErrorCode,
	errorName: string = DEFAULT_ERROR_NAME[code],
	parameters: Record<string, unknown> = {},
	init: ResponseInit = {},
) =>
	json(conjureError(code, errorName, parameters), {
		...init,
		status: init.status ?? STATUS_FOR_CODE[code],
	});

export const invalidArgument = (
	errorName = DEFAULT_ERROR_NAME.INVALID_ARGUMENT,
	parameters: Record<string, unknown> = {},
) => conjureErrorResponse("INVALID_ARGUMENT", errorName, parameters);

export const unauthorized = (
	errorName = DEFAULT_ERROR_NAME.UNAUTHORIZED,
	parameters: Record<string, unknown> = {},
) => conjureErrorResponse("UNAUTHORIZED", errorName, parameters);

export const permissionDenied = (
	errorName = DEFAULT_ERROR_NAME.PERMISSION_DENIED,
	parameters: Record<string, unknown> = {},
) => conjureErrorResponse("PERMISSION_DENIED", errorName, parameters);

export const resourceNotFound = (
	errorName = DEFAULT_ERROR_NAME.NOT_FOUND,
	parameters: Record<string, unknown> = {},
) => conjureErrorResponse("NOT_FOUND", errorName, parameters);

export const conflict = (
	errorName = DEFAULT_ERROR_NAME.CONFLICT,
	parameters: Record<string, unknown> = {},
) => conjureErrorResponse("CONFLICT", errorName, parameters);

export const failedPrecondition = (
	errorName = DEFAULT_ERROR_NAME.FAILED_PRECONDITION,
	parameters: Record<string, unknown> = {},
) => conjureErrorResponse("FAILED_PRECONDITION", errorName, parameters);

export const internalError = (
	errorName = DEFAULT_ERROR_NAME.INTERNAL,
	parameters: Record<string, unknown> = {},
) => conjureErrorResponse("INTERNAL", errorName, parameters);

const endpointMisses = new WeakSet<Response>();

export const isEndpointMiss = (response: Response) => endpointMisses.has(response);

export const endpointNotFound = (
	service: string,
	method: string,
	path: string,
) => {
	const response = resourceNotFound("Default:NotFound", { service, method, path });
	endpointMisses.add(response);
	return response;
};
