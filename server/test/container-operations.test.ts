import { expect, test } from "bun:test";
import { migrate, pg } from "../db";
import { me, resources } from "../lib/store";
import type { Ctx, Service } from "../router";
import containers from "../services/code-workspaces";

await migrate();
const call = async (service: Service, path: string, method: string, value?: unknown, raw?: Uint8Array) => {
	const url = new URL(path, "http://localhost");
	const response = await service.handle({ path: url.pathname, method, url, req: raw ? { arrayBuffer: async () => raw.buffer } : new Request(url, { method }), body: async () => value ?? {} } as Ctx);
	expect(response).toBeDefined();
	expect(response.status).toBeLessThan(300);
	return response.status === 204 ? null : await response.json();
};

test("container reads reflect created versions, deployments, license and profiles", async () => {
	const projectRid = `ri.compass.main.project.${crypto.randomUUID()}`;
	resources.push({ rid: projectRid, name: "container project", type: "project", parent: null, createdBy: me.id, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
	const repositoryRid = `repository-${crypto.randomUUID()}`;
	const container = await call(containers, `/foundry-container-service/api/containers`, "POST", { name: "image", projectRid, repositoryRid, imageType: "CODE" });
	const rid = container.rid;
	const version = await call(containers, `/foundry-container-service/api/containers/${rid}/versions`, "POST", { branch: "main", image: "v1" });
	expect((await call(containers, `/foundry-container-service/api/containers/${rid}/versions?branch=main`, "GET")).values[0].versionId).toBe(version.versionId);
	expect((await call(containers, `/foundry-container-service/api/containers/${rid}/versions/${version.versionId}`, "GET")).spec.image).toBe("v1");
	await call(containers, `/foundry-container-service/api/containers/${rid}/license`, "PUT", { licenseRid: "ri.foundry-container-service.main.license.mit" });
	expect((await call(containers, `/foundry-container-service/api/containers/${rid}`, "GET")).container.license.rid).toBe("ri.foundry-container-service.main.license.mit");
	const deployment = await call(containers, `/foundry-container-service/api/containers/${rid}/deployments?branch=main&versionId=${version.versionId}&externalId=${repositoryRid}`, "POST", {});
	const external = await call(containers, `/foundry-container-service/api/containers/external-deployments?externalAttributionId=${repositoryRid}`, "GET");
	expect(external.deploymentRids).toEqual([deployment.deploymentRid]);
	expect((await call(containers, `/foundry-container-service/api/containers/external-deployments?externalAttributionId=missing`, "GET")).deploymentRids).toEqual([]);
	const byRepository = await call(containers, `/foundry-container-service/api/containers/repository/${repositoryRid}`, "GET");
	expect(byRepository.containers.map((entry: { rid: string }) => entry.rid)).toEqual([rid]);
	expect(byRepository.containers[0].imageType).toBe("CODE");
	expect((await call(containers, `/foundry-container-service/api/containers/repository/missing`, "GET")).containers).toEqual([]);
	expect((await call(containers, `/foundry-container-service/api/containers/${rid}/deployments?branch=main`, "GET")).values).toHaveLength(1);
	expect((await call(containers, `/foundry-container-service/api/containers/${rid}/external-deployments?externalId=${repositoryRid}`, "GET")).values).toHaveLength(1);
	await call(containers, `/foundry-container-service/api/containers/importResourceProfile`, "POST", { projectRid, containerProfileName: "SMALL" });
	const constraints = await call(containers, `/foundry-container-service/api/containers/projects/${projectRid}/recommended-resource-constraints`, "GET");
	expect(constraints.cpu).toBe(2);
	const record = { checkpointRid: `ri.checkpoints.main.checkpoint.${crypto.randomUUID()}`, checkpointType: "publish", checkpointedItemIds: [rid] };
	await pg`insert into checkpoint_records (rid, record) values (${record.checkpointRid}, ${record})`;
	const checkpoints = await call(containers, `/foundry-container-service/api/containers/${rid}/checkpoints/publish`, "GET");
	expect(checkpoints.values.map((value: { checkpointRid: string }) => value.checkpointRid)).toEqual([record.checkpointRid]);
	expect((await call(containers, `/foundry-container-service/api/containers/${rid}/checkpoints/export`, "GET")).values).toEqual([]);
});

