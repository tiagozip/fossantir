import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { resources, schemas } from "../lib/store";
import service from "../services/monocle";

test("a signed-in user cannot inspect another organization's dataset schema via Monocle", async () => {
	const suffix = randomUUID().slice(0, 8);
	const owner = await createUser({ username: `mq-owner-${suffix}` });
	const attacker = await createUser({ username: `mq-attacker-${suffix}` });
	const orgA = createOrganization(`mq-owner-${suffix}`);
	const orgB = createOrganization(`mq-attacker-${suffix}`);
	setOrganizationMembers(orgA.rid, [owner.id]);
	setOrganizationMembers(orgB.rid, [attacker.id]);
	const rid = `ri.foundry.main.dataset.mq-${suffix}`;
	const now = new Date().toISOString();
	resources.push({ rid, name: `mq-${suffix}`, type: "dataset", parent: null, createdBy: owner.id, createdAt: now, updatedAt: now });
	schemas.push({ datasetRid: rid, branchId: "master", fields: [{ name: "private_column", type: "STRING", nullable: true }] });
	const user: CurrentUser = { id: attacker.id, username: attacker.username, displayName: attacker.username, email: "", isAdmin: false };
	const url = new URL("http://localhost/monocle/api/graphql");
	const data = { query: "query { ret: schemas(ridAndBranches: $datasets) { schema { fieldSchemaList { name } } } }", variables: { datasets: [{ rid, branch: "master" }] } };
	const response = await userContext.run(user, () => service.handle({ path: url.pathname, url, method: "POST", req: new Request(url, { method: "POST", body: JSON.stringify(data) }), body: async () => data }));
	expect(JSON.stringify(await response?.json())).not.toContain("private_column");
});
