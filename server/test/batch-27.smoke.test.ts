import { test, expect } from "bun:test";
import type { Ctx, Service } from "../router";
import highburyCoordinator from "../services/highbury-coordinator-api";
import highburySearchNodeMaster from "../services/highbury-search-node-master-api";
import hubble from "../services/hubble";
import hyperauto from "../services/hyperauto";
import iceberg from "../services/iceberg";
import inboundMessageListener from "../services/inbound-message-listener";
import ingest from "../services/ingest";
import interventions from "../services/interventions";
import issues from "../services/issues";

const cases: {
	service: Service;
	path: string;
	method: string;
	unimplemented?: boolean;
}[] = [
	{
		service: highburyCoordinator,
		path: "/hb-coordinator/api",
		method: "GET",
		unimplemented: true,
	},
	{
		service: highburySearchNodeMaster,
		path: "/hb-search-node-master/api",
		method: "GET",
		unimplemented: true,
	},
	{
		service: hubble,
		path: "/hubble-server/api/lineage/graph",
		method: "GET",
	},
	{
		service: hyperauto,
		path: "/hyperauto/api/integrations",
		method: "GET",
	},
	{ service: iceberg, path: "/iceberg/api/tables", method: "GET" },
	{
		service: inboundMessageListener,
		path: "/inbound-message-listener/api/targets",
		method: "GET",
	},
	{
		service: ingest,
		path: "/fossantir/api/ingest/datasets",
		method: "GET",
	},
	{ service: interventions, path: "/interventions/api", method: "GET" },
	{ service: issues, path: "/issues/api/batch/issues", method: "POST" },
];

for (const { service, path, method, unimplemented } of cases) {
	const smoke = unimplemented ? test.failing : test;
	const suffix = unimplemented ? " (currently returns 404)" : "";
	smoke(`${method} ${path} returns a JSON object${suffix}`, async () => {
		expect(service).toBeDefined();
		const url = new URL(`http://localhost${path}`);
		const ctx: Ctx = {
			path,
			url,
			method,
			req: new Request(url, { method }),
			body: async () => ({}),
		};
		try {
			const res = await service.handle(ctx);
			expect(res).toBeDefined();
			if (!res) return;
			const data = await res.json();
			expect(data).not.toBeNull();
			expect(typeof data).toBe("object");
			expect(res.status).toBe(200);
		} catch (error) {
			throw new Error(`${method} ${path} smoke test failed`, { cause: error });
		}
	});
}
