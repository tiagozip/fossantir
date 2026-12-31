import { expect, test } from "bun:test";
import type { Ctx, Service } from "../router";
import jemma from "../services/jemma";
import jigsaw from "../services/jigsaw";
import jobTracker from "../services/job-tracker";
import judy from "../services/judy";
import languageModelService from "../services/language-model-service";
import lime2 from "../services/lime2";
import linter from "../services/linter";
import logReceiver from "../services/log-receiver";
import machinery from "../services/machinery";

const cases: {
	service: Service;
	path: string;
	method: string;
	expectedFailure: boolean;
	expectedStatus?: number;
}[] = [
	{
		service: jemma,
		path: "/jemma/api/builds/graph",
		method: "GET",
		expectedFailure: false,
	},
	{
		service: jigsaw,
		path: "/jigsaw/api",
		method: "GET",
		expectedFailure: false,
	},
	{
		service: jobTracker,
		path: "/job-tracker/api/builds",
		method: "POST",
		expectedFailure: false,
	},
	{ service: judy, path: "/judy/api", method: "GET", expectedFailure: true },
	{
		service: languageModelService,
		path: "/language-model-service/api/model-management/models",
		method: "GET",
		expectedFailure: false,
	},
	{ service: lime2, path: "/lime2/api", method: "GET", expectedFailure: true },
	{
		service: linter,
		path: "/linter/api",
		method: "GET",
		expectedFailure: false,
		expectedStatus: 404,
	},
	{
		service: logReceiver,
		path: "/log-receiver/api/logs",
		method: "POST",
		expectedFailure: true,
	},
	{
		service: machinery,
		path: "/machinery/api/v2/process/create",
		method: "POST",
		expectedFailure: true,
	},
];

for (const { service, path, method, expectedFailure, expectedStatus = 200 } of cases) {
	const smoke = expectedFailure ? test.failing : test;
	smoke(
		`${method} ${path} returns ${expectedStatus} and a JSON object${expectedFailure ? " (known empty-body contract mismatch)" : ""}`,
		async () => {
			expect(service).toBeDefined();
			const url = new URL(`http://localhost${path}`);
			const ctx: Ctx = {
				path,
				url,
				method,
				req: new Request(url, { method }),
				body: async () => ({}),
			};
			const res = await (async () => {
				try {
					return await service.handle(ctx);
				} catch (error) {
					throw new Error(`${method} ${path} threw`, { cause: error });
				}
			})();
			expect(res).toBeDefined();
			if (!res) return;
			const data = await res.json();
			expect(data).not.toBeNull();
			expect(typeof data).toBe("object");
			expect(res.status).toBe(expectedStatus);
		},
	);
}
