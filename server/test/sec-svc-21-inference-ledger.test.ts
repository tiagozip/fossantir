import { beforeAll, expect, test } from "bun:test";
import { state } from "../lib/compass-state";
import { files, resources } from "../lib/store";
import { loadServices } from "../router";
import { recordInference } from "../services/inference-ledger";
import { call, newUser } from "./sec-svc-21-helpers";

const suffix = crypto.randomUUID().slice(0, 8);
const project = `ri.compass.main.folder.sec21-led-${suffix}`;
const model = `ri.models.main.model.sec21-led-${suffix}`;
const attackerProject = `ri.compass.main.folder.sec21-led-att-${suffix}`;
const base = "/foundry-ml-live/api";
let owner: Awaited<ReturnType<typeof newUser>>;
let attacker: Awaited<ReturnType<typeof newUser>>;
let liveRid = "";

beforeAll(async () => {
	await loadServices();
	const stamp = new Date().toISOString();
	resources.push({ rid: project, name: `p-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: "seed", createdAt: stamp, updatedAt: stamp });
	resources.push({ rid: model, name: `m-${suffix}`, type: "model", parent: project, createdBy: "seed", createdAt: stamp, updatedAt: stamp });
	resources.push({ rid: attackerProject, name: `a-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: "seed", createdAt: stamp, updatedAt: stamp });
	owner = await newUser("sec21-led-owner");
	attacker = await newUser("sec21-led-attacker");
	state.roleGrants[project] = [{ role: "compass:manage", principal: { type: "USER", id: owner.id } }];
	state.roleGrants[attackerProject] = [{ role: "compass:manage", principal: { type: "USER", id: attacker.id } }];
	const created = await call(owner, "POST", `${base}/liveDeployments`, { name: "victim", modelRid: model, inputSchema: [{ name: "x", type: "DOUBLE" }] });
	expect(created.status).toBe(200);
	liveRid = (await created.json()).liveDeploymentRid;
});

test("a user without access to the model cannot attach a ledger to its live deployment", async () => {
	const response = await call(attacker, "POST", `${base}/ledger/liveDeployment/${liveRid}/createAndSet`, { ledgerName: `stolen-${suffix}`, parentFolderRid: attackerProject, securityMarkings: [] });
	expect(response.status).toBe(403);
	await recordInference(liveRid, { secret: "victim-input" }, { prediction: 1 });
	expect(files.some((file) => String(file.content).includes("victim-input"))).toBe(false);
	expect(resources.some((resource) => resource.name === `stolen-${suffix}`)).toBe(false);
});

test("the owner configures the ledger and outsiders cannot read or change it", async () => {
	const created = await call(owner, "POST", `${base}/ledger/liveDeployment/${liveRid}/createAndSet`, { ledgerName: `ledger-${suffix}`, parentFolderRid: project, securityMarkings: [] });
	expect(created.status).toBe(200);
	expect((await call(attacker, "GET", `${base}/ledger/liveDeployment/${liveRid}/details`)).status).toBe(403);
	expect((await call(attacker, "PUT", `${base}/ledger/liveDeployment/${liveRid}/disable`)).status).toBe(403);
	expect((await call(attacker, "DELETE", `${base}/ledger/liveDeployment/${liveRid}/remove`)).status).toBe(403);
	const details = await call(owner, "GET", `${base}/ledger/liveDeployment/${liveRid}/details`);
	expect((await details.json()).enabled).toBe(true);
	expect((await call(owner, "PUT", `${base}/ledger/liveDeployment/${liveRid}/disable`)).status).toBe(204);
});
