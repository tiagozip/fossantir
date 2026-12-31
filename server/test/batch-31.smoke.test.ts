import { expect, test } from "bun:test";
import type { Ctx, Service } from "../router";
import objectSetService from "../services/object-set-service";
import objectSetWatcher from "../services/object-set-watcher";
import objectsDataFunnel from "../services/objects-data-funnel";
import objectsWriteback from "../services/objects-writeback";
import ontologyMetadata from "../services/ontology-metadata";
import opusServer from "../services/opus-server";
import orchestrator from "../services/orchestrator";
import people from "../services/people";
import pltcorpCommunications from "../services/pltcorp-communications";

const cases: {
	service: Service;
	path: string;
	method: string;
	failure?: string;
}[] = [
	{
		service: objectSetService,
		path: "/object-set-service/api/bulk/objectSets",
		method: "PUT",
	},
	{
		service: objectSetWatcher,
		path: "/object-set-watcher/api/object-set-watcher/batchEnableWatcher",
		method: "POST",
		failure: "empty body returns 400 because requests is required",
	},
	{
		service: objectsDataFunnel,
		path: "/objects-data-funnel/api/view/currentV4",
		method: "POST",
	},
	{
		service: objectsWriteback,
		path: "/actions/api/actions/features",
		method: "POST",
	},
	{
		service: ontologyMetadata,
		path: "/ontology-metadata/api/ontology/ontology/ontologies/load/all",
		method: "POST",
	},
	{
		service: opusServer,
		path: "/opus-server/api/config/map",
		method: "GET",
	},
	{
		service: orchestrator,
		path: "/orchestrator/api",
		method: "GET",
		failure: "handler returns 404 for every route",
	},
	{
		service: pltcorpCommunications,
		path: "/palantir-communications/api",
		method: "GET",
		failure: "handler returns 404 for every route",
	},
	{
		service: people,
		path: "/people/api/profile/current",
		method: "GET",
	},
];

for (const { service, path, method, failure } of cases) {
	const smoke = failure ? test.failing : test;
	smoke(`${method} ${path}${failure ? `: ${failure}` : ""}`, async () => {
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
