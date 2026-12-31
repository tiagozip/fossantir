import { expect, test } from "bun:test";
import { migrate, pg } from "../db";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { fallbackUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

await migrate();
await loadServices();

const account = async (name: string) => {
	const { id, username } = await createUser({ username: `${name}-${crypto.randomUUID().slice(0, 8)}`, isAdmin: false });
	setOrganizationMembers(createOrganization(username).rid, [id]);
	return { ...fallbackUser, id, username, isAdmin: false, roles: [] };
};
const owner = await account("container-owner");
const outsider = await account("container-outsider");

const call = (user: typeof owner, method: string, path: string, input?: unknown) => {
	const url = new URL(`http://localhost/foundry-container-service/api/containers${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: input === undefined ? undefined : JSON.stringify(input),
	});
	return userContext.run(user, async () => {
		const response = await dispatch(req, url, url.pathname);
		if (!response) throw new Error(`unhandled ${method} ${path}`);
		return response;
	});
};

test("container reads use the envelopes the client destructures", async () => {
	const { rid } = await (await call(owner, "POST", "", { name: "workspace", imageType: "CODE" })).json();
	const imageRid = "ri.foundry-container-service.main.image.code";
	const created = await (await call(owner, "POST", `/${rid}/versions`, {
		branch: "master",
		fallbackBranches: ["develop"],
		runtime: { imageRid, idleTimeout: "PT1H", environmentVariables: { PREVIEW: "true" } },
	})).json();

	const { versions } = await (await call(owner, "GET", `/${rid}/versions?branch=master&limit=1`)).json();
	expect(versions).toHaveLength(1);
	expect(versions[0]).toMatchObject({ versionId: created.versionId, imageRid, fallbackBranches: ["develop"] });
	const { version } = await (await call(owner, "GET", `/${rid}/versions/${created.versionId}`)).json();
	expect(version.branch).toBe("master");
	expect(version.runtime).toMatchObject({ idleTimeout: "PT1H", environmentVariables: { PREVIEW: "true" } });
	expect((await call(owner, "GET", `/${rid}/versions/missing`)).status).toBe(404);

	const deployment = await (await call(owner, "POST", `/${rid}/deployments?branch=master&externalId=session-1`)).json();
	const { deployments } = await (await call(owner, "GET", `/${rid}/deployments`)).json();
	expect(deployments.map((entry: { deploymentRid: string }) => entry.deploymentRid)).toEqual([deployment.deploymentRid]);
	const external = await (await call(owner, "GET", `/${rid}/external-deployments?externalId=session-1&limit=1`)).json();
	expect(external.deployments[0].externalId).toBe("session-1");
	expect((await (await call(owner, "GET", `/${rid}/external-deployments?externalId=other`)).json()).deployments).toEqual([]);

	const preset = await (await call(owner, "POST", "", { name: "licensed", imageType: "RSTUDIO", licenseRid: "ri.foundry-container-service.main.license.rstudio" })).json();
	expect((await (await call(owner, "GET", `/${preset.rid}`)).json()).container.license.rid).toBe("ri.foundry-container-service.main.license.rstudio");
	expect((await call(owner, "PUT", `/${rid}/license`, {})).status).toBe(400);
	const licenseRid = "ri.foundry-container-service.main.license.code";
	const licensed = await (await call(owner, "PUT", `/${rid}/license`, { licenseRid })).json();
	expect(licensed.container).toMatchObject({ rid, imageType: "CODE", license: { rid: licenseRid } });
	expect((await (await call(owner, "GET", `/${rid}`)).json()).container.license.rid).toBe(licenseRid);

	const checkpointRid = `ri.checkpoints.main.checkpoint.${crypto.randomUUID()}`;
	await pg`insert into checkpoint_records (rid, record) values (${checkpointRid}, ${{ checkpointRid, checkpointType: "publish", checkpointedItemIds: [rid] }})`;
	expect((await (await call(owner, "GET", `/${rid}/checkpoints/publish`)).json()).checkpoints[0].checkpointRid).toBe(checkpointRid);
	expect((await (await call(owner, "GET", `/${rid}/checkpoints/export`)).json()).checkpoints).toEqual([]);
});

test("a user without access to the project cannot read or change its container", async () => {
	const timestamp = new Date().toISOString();
	const projectRid = `ri.compass.main.project.${crypto.randomUUID()}`;
	resources.push({ rid: projectRid, name: "private containers", type: "compass-project", parent: null, createdBy: owner.id, createdAt: timestamp, updatedAt: timestamp });
	const { rid } = await (await call(owner, "POST", "", { name: "private", projectRid })).json();
	expect((await call(owner, "GET", `/${rid}`)).status).toBe(200);
	for (const [method, path, input] of [
		["GET", "", undefined],
		["GET", "/versions", undefined],
		["POST", "/versions", { branch: "master", runtime: {} }],
		["PUT", "/license", { licenseRid: "ri.foundry-container-service.main.license.code" }],
	] as const)
		expect([403, 404]).toContain((await call(outsider, method, `/${rid}${path}`, input)).status);
	expect((await (await call(owner, "GET", `/${rid}/versions`)).json()).versions).toEqual([]);
});
