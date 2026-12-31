import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { me, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

await loadServices();

const call = async (method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost/magritte-coordinator/api${path}`);
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: data === undefined || method === "GET" ? undefined : JSON.stringify(data) });
	const res = await dispatch(req, url, url.pathname);
	if (!res) throw new Error(`Unhandled ${method} ${path}`);
	return res;
};
const ok = async (method: string, path: string, data?: unknown) => {
	const res = await call(method, path, data);
	expect(res.status).toBe(200);
	return res.json();
};

test("external stacks register with one-use secret and create a real source", async () => {
	const before = await ok("GET", "/external-stack/rids/all");
	expect(await ok("GET", "/external-stack/front-end-preload-info")).toMatchObject({ canCreateExternalStacks: true, enabledAsSource: true, enabledAsDestination: true });
	const { stackRid: rid } = await ok("POST", "/external-stack/create", { stackName: "Remote warehouse", parentRid: "parent", metadata: { region: "west" } });
	expect(await ok("GET", "/external-stack/rids/all")).toEqual({ rids: [...before.rids, rid] });
	const { metadata: meta } = await ok("POST", "/external-stack/metadata/bulk-load", { rids: [rid, "missing"] });
	expect((await call("POST", "/external-stack/metadata/bulk-load", {})).status).toBe(400);
	expect(Object.keys(meta)).toEqual([rid]);
	expect(meta[rid]).toMatchObject({ name: "Remote warehouse", metadata: { region: "west" }, registeredAsSource: false, registeredAsDestination: false });
	const preload = await ok("GET", "/external-stack/front-end-preload-info");
	expect(preload.externalStacks).toContain(rid);
	const generated = await ok("POST", `/external-stack/${rid}/generate-secret-for-registration-as-destination`);
	const { secret } = generated;
	const pending = await kvGet<{ rid: string; registrationDigest?: string }[]>("magritte-coordinator", "external-stacks");
	expect(pending?.find((item) => item.rid === rid)?.registrationDigest).toBe(new Bun.CryptoHasher("sha256").update(secret).digest("hex"));
	expect(generated).toMatchObject({ stackRid: rid, sourceMagritteCoordinatorServiceConfiguration: { uris: ["http://localhost/magritte-coordinator/api"] } });
	expect(typeof secret).toBe("string");
	expect((await call("POST", `/external-stack/${rid}/register-as-destination`, { secret: "wrong" })).status).toBe(403);
	await ok("POST", `/external-stack/${rid}/register-as-destination`, { secret, url: "https://example.invalid" });
	const projectRid = `ri.compass.main.folder.${crypto.randomUUID()}`;
	const datasetRid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	const folderRid = `ri.compass.main.folder.${crypto.randomUUID()}`;
	const unrelatedRid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	const time = new Date().toISOString();
	resources.push(
		{ rid: projectRid, name: "Shared project", type: "compass-project", parent: null, createdBy: me.id, createdAt: time, updatedAt: time },
		{ rid: folderRid, name: "Nested folder", type: "compass-folder", parent: projectRid, createdBy: me.id, createdAt: time, updatedAt: time },
		{ rid: datasetRid, name: "Shared dataset", type: "dataset", parent: folderRid, createdBy: me.id, createdAt: time, updatedAt: time },
		{ rid: unrelatedRid, name: "Unshared dataset", type: "dataset", parent: null, createdBy: me.id, createdAt: time, updatedAt: time },
	);
	await ok("POST", `/external-stack-sharing/${rid}/project/${projectRid}/share`);
	expect(await ok("POST", "/external-stack-sharing/get-projects-shared-with-destination-stacks", { stackRids: [] })).toEqual({ sharedProjectsPerStack: {} });
	expect(await ok("POST", `/external-stack-sharing/${rid}/bulk-load-synchronized-datasets`, { datasetIds: [] })).toEqual({});
	const shared = await ok("POST", "/external-stack-sharing/get-projects-shared-with-destination-stacks", { stackRids: [rid] });
	expect(shared.sharedProjectsPerStack[rid].sharedProjects[projectRid].shared.time).toBeString();
	expect(await ok("GET", `/external-stack-sharing/${rid}/synchronized-dataset-ids/all`)).toEqual([datasetRid]);
	expect(await ok("POST", `/external-stack-sharing/${rid}/bulk-load-synchronized-datasets`, { datasetIds: [datasetRid, unrelatedRid, "missing"] })).toEqual({
		[datasetRid]: { datasetId: datasetRid, name: "Shared dataset", stackRid: rid },
	});
	expect((await call("POST", `/external-stack-sharing/${rid}/bulk-load-synchronized-datasets`, { datasetIds: [9] })).status).toBe(400);
	expect((await call("POST", "/external-stack-sharing/get-projects-shared-with-destination-stacks", {})).status).toBe(400);
	const persistedShare = await kvGet<{ rid: string; sharedProjects: Record<string, { projectRid: string }> }[]>("magritte-coordinator", "external-stacks");
	expect(persistedShare?.find((stack) => stack.rid === rid)?.sharedProjects[projectRid].projectRid).toBe(projectRid);
	await ok("POST", `/external-stack-sharing/${rid}/project/${projectRid}/unshare`);
	expect(await ok("GET", `/external-stack-sharing/${rid}/synchronized-dataset-ids/all`)).toEqual([]);
	const unshared = await ok("POST", "/external-stack-sharing/get-projects-shared-with-destination-stacks", { stackRids: [rid] });
	expect(unshared.sharedProjectsPerStack[rid].sharedProjects).toEqual({});
	expect(await ok("POST", `/external-stack-sharing/${rid}/bulk-load-synchronized-datasets`, { datasetIds: [datasetRid] })).toEqual({});
	expect((await call("POST", `/external-stack/${rid}/register-as-destination`, { secret })).status).toBe(403);
	await ok("POST", `/external-stack/${rid}/register-as-source`, { name: "upstream" });
	const sourceRid = await ok("POST", `/external-stack/${rid}/create-magritte-source-v2`, { name: "Imported source" });
	expect((await ok("GET", `/sources/${sourceRid}`)).name).toBe("Imported source");
	const { metadata: after } = await ok("POST", "/external-stack/metadata/bulk-load", [rid]);
	expect(after[rid]).toMatchObject({ registeredAsSource: true, registeredAsDestination: true, sourceRid, parentRid: "parent", stackName: "Remote warehouse" });
	const stored = await kvGet<{ rid: string; sourceRid?: string }[]>("magritte-coordinator", "external-stacks");
	expect(stored?.find((item) => item.rid === rid)?.sourceRid).toBe(sourceRid);
	expect(JSON.stringify(stored)).not.toContain(secret);
	await ok("DELETE", `/sources/${sourceRid}`);
});

test("client registration flow consumes a local destination secret once", async () => {
	const { stackRid: destination } = await ok("POST", "/external-stack/create", { stackName: "Destination" });
	const { stackRid: source } = await ok("POST", "/external-stack/create", { stackName: "Source" });
	await ok("POST", `/external-stack/${destination}/register-as-destination`, {});
	const registration = await ok("POST", `/external-stack/${destination}/generate-secret-for-registration-as-destination`);
	await ok("POST", `/external-stack/${destination}/register-as-destination`, {});
	await ok("POST", `/external-stack/${source}/register-as-source`, { destinationStackRidOnSourceStack: destination, secret: registration.secret, sourceMagritteCoordinatorServiceConfiguration: registration.sourceMagritteCoordinatorServiceConfiguration });
	expect((await call("POST", `/external-stack/${source}/register-as-source`, { destinationStackRidOnSourceStack: destination, secret: registration.secret })).status).toBe(403);
	const { metadata } = await ok("POST", "/external-stack/metadata/bulk-load", { rids: [source, destination] });
	expect(metadata[source].sourceMetadata.destinationStackRidOnSourceStack).toBe(destination);
	expect(metadata[destination].destinationMetadata.registrationCompleted).toBe(true);
	expect(JSON.stringify(metadata)).not.toContain(registration.secret);
});

test("regenerating a destination secret invalidates the previous registration token", async () => {
	const { stackRid } = await ok("POST", "/external-stack/create", { stackName: "Rotating registration" });
	const path = `/external-stack/${stackRid}/generate-secret-for-registration-as-destination`;
	const first = await ok("POST", path);
	const second = await ok("POST", path);
	expect(second.secret).not.toBe(first.secret);
	expect((await call("POST", `/external-stack/${stackRid}/register-as-destination`, { secret: first.secret })).status).toBe(403);
	await ok("POST", `/external-stack/${stackRid}/register-as-destination`, { secret: second.secret });
	const persisted = await kvGet<{ rid: string; registrationDigest?: string; destination?: unknown }[]>("magritte-coordinator", "external-stacks");
	const stack = persisted?.find((entry) => entry.rid === stackRid);
	expect(stack?.registrationDigest).toBeUndefined();
	expect(stack?.destination).toMatchObject({ registrationCompleted: true });
});
