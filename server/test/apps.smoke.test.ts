import { expect, test } from "bun:test";
import type { Ctx, Service } from "../router";
import artifacts from "../services/artifacts";
import carbon from "../services/carbon";
import contour from "../services/contour";
import hubble from "../services/hubble";
import notepad from "../services/notepad";
import slate from "../services/slate";

const cases: {
	service: Service;
	path: string;
	method: string;
	status: number;
	keys: string[];
}[] = [
	{
		service: artifacts,
		path: "/artifacts/api/experimental-namespace-config",
		method: "GET",
		status: 200,
		keys: ["rid", "security"],
	},
	{
		service: artifacts,
		path: "/artifacts/api/ids-to-delete",
		method: "PUT",
		status: 200,
		keys: ["artifactIds", "requested"],
	},
	{
		service: artifacts,
		path: "/artifacts/api/repositories/ri.artifacts.main.repository.smoke",
		method: "GET",
		status: 404,
		keys: ["errorCode", "errorName"],
	},
	{
		service: notepad,
		path: "/notepad/api/notepad/metadata/ri.notepad.main.notepad.welcome",
		method: "GET",
		status: 200,
		keys: ["rid", "name", "isLocked", "collaborationType", "parentRid"],
	},
	{
		service: notepad,
		path: "/notepad/api/notepad/document/v2/ri.notepad.main.notepad.welcome",
		method: "GET",
		status: 200,
		keys: ["notepadRid", "contents", "version", "documentSchemaVersion"],
	},
	{
		service: notepad,
		path: "/notepad/api/notepad/getCompatibleDocumentSchemaVersions",
		method: "PUT",
		status: 200,
		keys: ["documentSchemaVersions"],
	},
	{
		service: slate,
		path: "/slate/api/v2",
		method: "GET",
		status: 200,
		keys: ["documents", "nextPageToken"],
	},
	{
		service: slate,
		path: "/slate/api/documents/search",
		method: "POST",
		status: 200,
		keys: ["documents", "nextPageToken"],
	},
	{
		service: slate,
		path: "/slate/api/documents/ri.slate.main.document.smoke-missing",
		method: "GET",
		status: 404,
		keys: ["errorCode", "errorName", "errorInstanceId", "parameters"],
	},
	{
		service: contour,
		path: "/contour/api/analyses",
		method: "POST",
		status: 200,
		keys: ["rid"],
	},
	{
		service: contour,
		path: "/contour/api/analyses/ri.contour.main.analysis.smoke-missing",
		method: "GET",
		status: 404,
		keys: ["errorCode", "errorName", "parameters"],
	},
	{
		service: carbon,
		path: "/carbon-server/api/configuration/config-for-carbon-sessionV2",
		method: "GET",
		status: 200,
		keys: ["allAvailableWorkspaces"],
	},
	{
		service: carbon,
		path: "/carbon-server/api/configuration/workspaceV2/search",
		method: "POST",
		status: 200,
		keys: ["results", "recents"],
	},
	{
		service: carbon,
		path: "/carbon-server/api/configuration/workspaceV2/ri.carbon.main.workspace.home",
		method: "GET",
		status: 200,
		keys: ["configuration", "metadata", "rid"],
	},
	{
		service: hubble,
		path: "/hubble-server/api/lineage/graph",
		method: "GET",
		status: 200,
		keys: ["nodes", "edges"],
	},
	{
		service: hubble,
		path: "/hubble-server/api/lineage/nodes/ri.foundry.main.dataset.flights",
		method: "GET",
		status: 200,
		keys: ["rid", "name", "type", "columns", "rowCount", "lastBuiltAt"],
	},
	{
		service: hubble,
		path: "/hubble-server/api/lineage/upstream/ri.foundry.main.dataset.flights",
		method: "GET",
		status: 200,
		keys: ["root", "nodes", "edges"],
	},
];

for (const { service, path, method, status, keys } of cases) {
	test(`${service.name}: ${method} ${path}`, async () => {
		const url = new URL(`http://localhost${path}`);
		const ctx: Ctx = {
			path,
			url,
			method,
			req: new Request(url, { method }),
			body: async () => ({}),
		};
		const response = await service.handle(ctx);
		expect(response).toBeInstanceOf(Response);
		if (!response) throw new Error(`unhandled route: ${method} ${path}`);
		expect(response.status).toBe(status);
		const data = await response.json();
		expect(data).not.toBeNull();
		expect(typeof data).toBe("object");
		expect(Array.isArray(data)).toBe(false);
		for (const key of keys) {
			expect(Object.hasOwn(data, key)).toBe(true);
		}
	});
}
