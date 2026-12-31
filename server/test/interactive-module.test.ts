import { expect, test } from "bun:test";
import interactiveModule, {
	enqueueComputeModuleJob,
	getComputeModuleSchemas,
	issueModuleToken,
	resetInteractiveModuleState,
	takeComputeModuleResult,
} from "../services/interactive-module";

const prefix = "/interactive-module/api";
let moduleToken = "";

const request = async (
	method: string,
	path: string,
	body?: unknown,
	headers: Record<string, string> = {},
) => {
	const url = new URL(`http://localhost${prefix}${path}`);
	const init: RequestInit = {
		method,
		headers: { "Module-Auth-Token": moduleToken, ...headers },
	};
	if (body !== undefined) {
		init.body = typeof body === "string" ? body : JSON.stringify(body);
		init.headers = {
			"content-type": "application/json",
			...(init.headers as Record<string, string>),
		};
	}
	const req = new Request(url, init);
	const response = await interactiveModule.handle({
		req,
		url,
		path: url.pathname,
		method,
		body: async () => (body === undefined ? {} : body),
	});
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

test("compute module containers poll jobs and post results", async () => {
	resetInteractiveModuleState();
	moduleToken = issueModuleToken("");
	expect((await request("GET", "/internal-query/job")).status).toBe(204);

	const jobId = enqueueComputeModuleJob("multiply", { n: 4 });
	const jobResponse = await request("GET", "/internal-query/job");
	expect(jobResponse.status).toBe(200);
	expect(await jobResponse.json()).toEqual({
		computeModuleJobV1: {
			jobId,
			queryType: "multiply",
			query: { n: 4 },
			temporaryCredentialsAuthToken: "token-data",
			authHeader: "auth-header",
		},
	});
	expect((await request("GET", "/internal-query/job")).status).toBe(204);

	const posted = await request(
		"POST",
		`/internal-query/results/${jobId}`,
		"8",
		{ "content-type": "application/octet-stream" },
	);
	expect(posted.status).toBe(204);
	expect(takeComputeModuleResult(jobId)).toMatchObject({
		jobId,
		contentType: "application/octet-stream",
		body: 8,
		rawBody: "8",
	});
});

test("schema registration and module auth token validation", async () => {
	resetInteractiveModuleState();
	moduleToken = issueModuleToken("");
	const unauthorizedUrl = new URL(`${prefix}/internal-query/job`, "http://localhost");
	const unauthorized = await interactiveModule.handle({
		req: new Request(unauthorizedUrl),
		url: unauthorizedUrl,
		path: unauthorizedUrl.pathname,
		method: "GET",
		body: async () => ({}),
	});
	expect(unauthorized?.status).toBe(401);

	const schemas = [
		{
			functionName: "multiply",
			inputs: [{ name: "n", dataType: { type: "float" }, required: true }],
			output: { single: { dataType: { type: "float" } }, type: "single" },
		},
	];
	expect((await request("POST", "/internal-query/schemas", schemas)).status).toBe(
		204,
	);
	expect(getComputeModuleSchemas()).toEqual(schemas);

	const unknown = await request("POST", "/internal-query/results/missing", "{}", {
		"content-type": "application/octet-stream",
	});
	expect(unknown.status).toBe(404);

	moduleToken = "cm-forged";
	expect((await request("GET", "/internal-query/job")).status).toBe(401);
});
