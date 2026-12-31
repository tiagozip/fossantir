import { expect, test } from "bun:test";
import { pg } from "../db";
import { commitCsv, createDatasetAt } from "../lib/dataset-write";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const call = async (method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await dispatch(new Request(url, { method, body: data === undefined ? undefined : JSON.stringify(data) }), url, url.pathname);
	if (!response) throw new Error(`unhandled ${path}`);
	return response;
};
const ok = async (method: string, path: string, data?: unknown) => {
	const response = await call(method, path, data);
	expect(response.status).toBe(200);
	return response.json();
};
test("geotime spec info reads registrations, schemas and namespaces and updates security", async () => {
	await loadServices();
	const project = resources.find((resource) => resource.type === "compass-project");
	if (!project) throw new Error("missing seed project");
	const pipelineRid = `ri.eddie.main.pipeline.${crypto.randomUUID()}`;
	const suffix = crypto.randomUUID();
	const schemaId = `positions-${suffix}`;
	const datasetRid = createDatasetAt(`/geotime-spec-${suffix}`);
	commitCsv(datasetRid, "master", "SNAPSHOT", "trackId,latitude,longitude,timestamp\na,1,2,2026-01-01T00:00:00Z\n", [
		{ name: "trackId", type: "STRING", nullable: false },
		{ name: "latitude", type: "DOUBLE", nullable: false },
		{ name: "longitude", type: "DOUBLE", nullable: false },
		{ name: "timestamp", type: "TIMESTAMP", nullable: false },
	]);
	const datasourceRid = `ri.geotime.main.datasource.spec-${suffix}`;
	const sourceSystemSpecId = `source-${suffix}`;
	await pg`insert into geotime_datasources (datasource_rid, dataset_rid, branch, integration_rid, configuration) values (${datasourceRid}, ${datasetRid}, 'master', ${`ri.integration.${suffix}`}, ${{ pipelineRid, namespaceRid: project.rid, sourceSystemSpecId, sourceSystemSpecDisplayName: "Fleet source", shouldUseMpx: true, remoteGothamId: "gotham-a" }})`;
	await pg`insert into geotime_catalog (kind, rid, namespace, value) values ('schema', ${schemaId}, ${project.rid}, ${{ id: schemaId, schema: { type: "observationSpec", observationSpec: { displayName: "Positions", liveFields: [{ id: "lat", name: "latitude" }] } } }}) on conflict do nothing`;
	try {
		expect(await ok("GET", `/geotime-spec/${pipelineRid}/should-use-mpx`)).toBe(true);
		expect(await ok("GET", `/geotime-spec/${crypto.randomUUID()}/should-use-mpx`)).toBe(false);
		const destinations = await ok("GET", `/geotime-spec/${pipelineRid}/all-target-destinations`);
		expect(destinations.localDestination.availableNamespaces.map((n: { rid: string }) => n.rid)).toEqual([project.rid]);
		const v3 = await ok("GET", `/geotime-spec/all-target-destinations-v3?namespaceRid=${project.rid}`);
		expect(v3.localDestination.targetDestinationId).toBe("local");
		expect((await ok("GET", `/geotime-spec/all-target-destinations-v2?namespaceRid=missing`)).localDestination).toBeNull();
		expect((await ok("GET", `/geotime-spec/all-target-destinations-v3`)).remoteDestinations).toEqual([]);
		const infos = await ok("GET", `/geotime-spec/observation-spec?targetDestinationId=local&namespaceRid=${project.rid}`);
		expect(infos.observationSpecInfos[schemaId].liveFields[0].name).toBe("latitude");
		const ids = await ok("GET", `/geotime-spec/observation-spec-id?namespaceRid=${project.rid}`);
		expect(ids.ids).toContainEqual({ id: schemaId, displayName: "Positions" });
		expect((await ok("GET", `/geotime-spec/observation-spec/${schemaId}?namespaceRid=${project.rid}`)).displayName).toBe("Positions");
		expect((await call("GET", `/geotime-spec/observation-spec/missing?namespaceRid=${project.rid}`)).status).toBe(404);
		const sources = await ok("GET", `/geotime-spec/source-system-spec-id?pipelineRid=${pipelineRid}`);
		expect(sources.ids).toEqual([{ id: sourceSystemSpecId, displayName: "Fleet source", delegatedSecurityRid: null }]);
		expect((await ok("PUT", `/geotime-spec/local-namespaces-for-remote-gothams`, { remoteGothamIds: ["gotham-a", "gotham-b"] })).localNamespaceRids).toEqual({ "gotham-a": [project.rid], "gotham-b": [] });
		await ok("PUT", `/geotime-spec/source-system-spec/security`, { sourceSystemSpecId, delegatedSecurityRid: project.rid });
		expect((await ok("GET", `/geotime-spec/source-system-spec-id?pipelineRid=${pipelineRid}`)).ids[0].delegatedSecurityRid).toBe(project.rid);
		await pg`update geotime_datasources set configuration = configuration - 'delegatedSecurityRid' where datasource_rid = ${datasourceRid}`;
		await ok("PUT", `/geotime-spec/source-system-spec/security-v2`, { sourceSystemSpecId, delegatedSecurityRid: project.rid });
		expect((await ok("GET", `/geotime-spec/source-system-spec-id?pipelineRid=${pipelineRid}`)).ids[0].delegatedSecurityRid).toBe(project.rid);
		await pg`update geotime_datasources set configuration = configuration - 'delegatedSecurityRid' where datasource_rid = ${datasourceRid}`;
		const batch = await ok("PUT", `/geotime-spec/batch/security`, { updates: [{ integrationRid: `ri.integration.${suffix}`, delegatedSecurityRid: project.rid }] });
		expect(batch.updated).toEqual([datasourceRid]);
		expect((await ok("GET", `/geotime-spec/source-system-spec-id?pipelineRid=${pipelineRid}`)).ids[0].delegatedSecurityRid).toBe(project.rid);
		expect((await call("PUT", `/geotime-spec/batch/security`, { updates: [{ integrationRid: "missing", delegatedSecurityRid: project.rid }] })).status).toBe(404);
		expect((await call("PUT", `/geotime-spec/batch/security`, { updates: [] })).status).toBe(400);
		const token = await ok("PUT", "/geotime-spec/token-for-services", { destination: { namespace: project.rid }, secondsToLive: 120, services: ["tiles"] });
		expect(token.token.split(".")).toHaveLength(3);
		const claims = JSON.parse(Buffer.from(token.token.split(".")[1], "base64url").toString());
		expect(claims.exp - claims.iat).toBe(120);
		expect(Date.parse(token.expiresAt)).toBeGreaterThan(Date.now());
		expect(token.services).toEqual(["tiles"]);
		expect((await call("PUT", "/geotime-spec/token-for-services", {})).status).toBe(400);
		const url = new URL(`http://localhost/eddie/api/geotime-spec/observation-spec/${schemaId}?namespaceRid=${project.rid}`);
		const eddieResponse = await dispatch(new Request(url), url, url.pathname);
		expect(eddieResponse?.status).toBe(200);
		expect(await eddieResponse?.json()).toEqual(infos.observationSpecInfos[schemaId]);
	} finally {
		await pg`delete from geotime_datasources where datasource_rid = ${datasourceRid}`;
		await pg`delete from geotime_catalog where kind = 'schema' and rid = ${schemaId}`;
	}
});
