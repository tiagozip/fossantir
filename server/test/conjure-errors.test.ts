import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "fs";
import { join } from "path";
import {
	conjureError,
	conjureErrorResponse,
	type ConjureErrorCode,
	DEFAULT_ERROR_NAME,
	endpointNotFound,
	errorCodeToStatus,
	statusToErrorCode,
} from "../lib/conjure";

const CLIENT_NAMES: string[] = JSON.parse(
	readFileSync(
		join(import.meta.dir, "..", "..", "docs", "reference", "client-error-names.json"),
		"utf8",
	),
);

const clientNames = new Set(CLIENT_NAMES);
const clientPrefixes = new Set(CLIENT_NAMES.map((n) => n.split(":")[0]));

test("errorCodeToStatus matches conjure-client's errorCodeToStatus", () => {
	const expected: Record<ConjureErrorCode, number> = {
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
	for (const [code, status] of Object.entries(expected)) {
		expect(errorCodeToStatus(code as ConjureErrorCode)).toBe(status);
	}
});

test("statusToErrorCode matches the client's status switch", () => {
	const expected: Record<number, ConjureErrorCode> = {
		400: "INVALID_ARGUMENT",
		401: "UNAUTHORIZED",
		403: "PERMISSION_DENIED",
		404: "NOT_FOUND",
		409: "CONFLICT",
		413: "REQUEST_ENTITY_TOO_LARGE",
	};
	for (const [status, code] of Object.entries(expected)) {
		expect(statusToErrorCode(Number(status))).toBe(code);
	}
	for (const status of [500, 501, 502, 503]) {
		expect(statusToErrorCode(status)).toBe("INTERNAL");
	}
});

test("default errorNames match conjure-client's ErrorType table", () => {
	expect(DEFAULT_ERROR_NAME.UNAUTHORIZED).toBe("Default:Unauthorized");
	expect(DEFAULT_ERROR_NAME.INVALID_ARGUMENT).toBe("Default:InvalidArgument");
	expect(DEFAULT_ERROR_NAME.PERMISSION_DENIED).toBe(
		"Default:PermissionDenied",
	);
	expect(DEFAULT_ERROR_NAME.NOT_FOUND).toBe("Default:NotFound");
	expect(DEFAULT_ERROR_NAME.CONFLICT).toBe("Default:Conflict");
	expect(DEFAULT_ERROR_NAME.REQUEST_ENTITY_TOO_LARGE).toBe(
		"Default:RequestEntityTooLarge",
	);
	expect(DEFAULT_ERROR_NAME.FAILED_PRECONDITION).toBe(
		"Default:FailedPrecondition",
	);
	expect(DEFAULT_ERROR_NAME.INTERNAL).toBe("Default:Internal");
	expect(DEFAULT_ERROR_NAME.TIMEOUT).toBe("Default:Timeout");
});

test("conjureError carries the four fields the client reads", () => {
	const body = conjureError("NOT_FOUND", "Compass:NotFound", { rid: "x" });
	expect(Object.keys(body).sort()).toEqual([
		"errorCode",
		"errorInstanceId",
		"errorName",
		"parameters",
	]);
	expect(body.errorInstanceId).toMatch(
		/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
	);
	expect(body.parameters).toEqual({ rid: "x" });
});

test("conjureErrorResponse derives the status from the errorCode", async () => {
	const cases: ConjureErrorCode[] = [
		"INVALID_ARGUMENT",
		"UNAUTHORIZED",
		"PERMISSION_DENIED",
		"NOT_FOUND",
		"CONFLICT",
		"INTERNAL",
	];
	for (const code of cases) {
		const res = conjureErrorResponse(code, "Default:NotFound");
		expect(res.status).toBe(errorCodeToStatus(code));
		expect(res.headers.get("content-type")).toContain("application/json");
		expect((await res.json()).errorCode).toBe(code);
	}
});

test("endpointNotFound is a conjure 404 with a client-known errorName", async () => {
	const res = endpointNotFound("compass", "GET", "/compass/api/nope");
	expect(res.status).toBe(404);
	const body = await res.json();
	expect(body.errorName).toBe("Default:NotFound");
	expect(clientNames.has(body.errorName)).toBe(true);
});

const serviceSources = () => {
	const dir = join(import.meta.dir, "..", "services");
	const libDir = join(import.meta.dir, "..", "lib");
	const files: string[] = [];
	for (const [base, entries] of [
		[dir, readdirSync(dir)],
		[libDir, readdirSync(libDir)],
	] as const) {
		for (const entry of entries) {
			if (!entry.endsWith(".ts") || entry.endsWith(".test.ts")) continue;
			files.push(join(base, entry));
		}
	}
	return files;
};

test("services only emit errorNames the client knows under a client prefix", () => {
	const unknown: string[] = [];
	for (const file of serviceSources()) {
		const source = readFileSync(file, "utf8");
		for (const match of source.matchAll(/"([A-Z][A-Za-z0-9]+):([A-Z][A-Za-z0-9]+)"/g)) {
			const [literal, prefix] = match as unknown as [string, string];
			const name = literal.slice(1, -1);
			if (prefix === "Default" || !clientPrefixes.has(prefix)) continue;
			if (!clientNames.has(name)) unknown.push(`${file.split("/").pop()} ${name}`);
		}
	}
	expect(unknown).toEqual([]);
});

test("every Default errorName a service emits is a conjure-client default", () => {
	const defaults = new Set(Object.values(DEFAULT_ERROR_NAME));
	const extra = new Set(["Default:ServiceUnavailable", "Default:RateLimitExceeded"]);
	const bad: string[] = [];
	for (const file of serviceSources()) {
		const source = readFileSync(file, "utf8");
		for (const match of source.matchAll(/"(Default:[A-Za-z0-9]+)"/g)) {
			const name = match[1] as string;
			if (!defaults.has(name) && !extra.has(name)) bad.push(`${file.split("/").pop()} ${name}`);
		}
	}
	expect(bad).toEqual([]);
});

const compassCall = async (path: string) => {
	const compass = (await import("../services/compass")).default;
	const url = new URL(`http://localhost${path}`);
	return compass.handle({
		req: new Request(url),
		url,
		path: url.pathname,
		method: "GET",
		body: async () => ({}),
	} as never);
};

test("unknown compass rids answer a conjure 404 instead of 200 or 204", async () => {
	const rid = "ri.compass.main.folder.doesnotexist";
	for (const suffix of ["", "/path-json", "/parent", "/ancestors"]) {
		const res = await compassCall(`/compass/api/resources/${rid}${suffix}`);
		expect(res).toBeDefined();
		expect(res?.status).toBe(404);
		expect(res?.headers.get("content-type")).toContain("application/json");
		const body = await (res as Response).json();
		expect(body.errorCode).toBe("NOT_FOUND");
		expect(body.errorName).toBe("Compass:NotFound");
		expect(body.errorInstanceId).toEqual(expect.any(String));
		expect(body.parameters.rid).toBe(rid);
	}
});

test("known compass rids still resolve", async () => {
	const res = await compassCall("/compass/api/resources/ri.compass.main.folder.0");
	expect(res?.status).toBe(200);
	expect((await (res as Response).json()).rid).toBe("ri.compass.main.folder.0");
});
