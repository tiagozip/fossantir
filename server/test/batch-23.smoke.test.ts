import { expect, test } from "bun:test";
import type { Ctx, Service } from "../router";
import containerVulnScanner from "../services/container-vuln-scanner";
import contour from "../services/contour";
import controlPanel from "../services/control-panel";
import dataHealth from "../services/data-health";
import deletionCoordinator from "../services/deletion-coordinator";
import deployedApps from "../services/deployed-apps";
import documentation from "../services/documentation";
import eddie from "../services/eddie";
import edits from "../services/edits";

const cases: {
	service: Service;
	path: string;
	method: string;
	expectedFailure?: string;
}[] = [
	{
		service: containerVulnScanner,
		path: "/container-vuln-scanner/api",
		method: "GET",
		expectedFailure: "the service returns 404 for every in-prefix request",
	},
	{
		service: contour,
		path: "/contour/api/search",
		method: "POST",
	},
	{
		service: controlPanel,
		path: "/control-panel/api/filesystems/default",
		method: "GET",
	},
	{
		service: dataHealth,
		path: "/data-health/api/summary",
		method: "GET",
	},
	{
		service: deletionCoordinator,
		path: "/deletion-coordinator/api/deletion-contexts/feature-flags",
		method: "GET",
	},
	{
		service: deployedApps,
		path: "/contour-backend-multiplexer/api/deployedApplications",
		method: "GET",
	},
	{
		service: documentation,
		path: "/documentation/api/v2/release-notes/pagination",
		method: "POST",
	},
	{
		service: eddie,
		path: "/eddie/api/logic/get/by-rids",
		method: "POST",
	},
	{
		service: edits,
		path: "/edits/api/edits-history/actions/getObjectEdits",
		method: "POST",
		expectedFailure: "the service returns 400 for an empty request body",
	},
];

for (const { service, path, method, expectedFailure } of cases) {
	const smoke = expectedFailure ? test.failing : test;
	smoke(
		`${method} ${path}${expectedFailure ? `: ${expectedFailure}` : ""}`,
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
			expect(res.status).toBe(200);
		},
	);
}
