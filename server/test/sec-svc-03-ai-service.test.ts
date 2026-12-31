import { expect, test } from "bun:test";
import { migrate } from "../db";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { objectTypeDefs, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

await migrate();
await loadServices();

const suffix = crypto.randomUUID().slice(0, 8);
const as = (user: { id: string; username: string }): CurrentUser => ({
	id: user.id,
	username: user.username,
	displayName: user.username,
	email: "",
	isAdmin: false,
});

test("object suggestions do not reveal object types backed by another organization's dataset", async () => {
	const owner = await createUser({ username: `s03-ot-owner-${suffix}` });
	const outsider = await createUser({ username: `s03-ot-out-${suffix}` });
	const orgA = createOrganization(`s03-ot-a-${suffix}`);
	const orgB = createOrganization(`s03-ot-b-${suffix}`);
	setOrganizationMembers(orgA.rid, [owner.id]);
	setOrganizationMembers(orgB.rid, [outsider.id]);
	const datasetRid = `ri.foundry.main.dataset.s03ot-${suffix}`;
	const stamp = new Date().toISOString();
	resources.push({ rid: datasetRid, name: `s03ot${suffix}`, type: "dataset", parent: null, createdBy: owner.id, createdAt: stamp, updatedAt: stamp });
	const id = `s03secret${suffix}`;
	objectTypeDefs.push({ id, rid: `ri.ontology.main.object-type.${id}`, datasetRid, displayName: `Secret ${suffix}`, primaryKey: "id", titleProperty: "id" } as never);
	const url = new URL("http://localhost/ai-fde/api/ai/v1/object-suggestions");
	const ask = (user: CurrentUser) =>
		userContext.run(user, async () => {
			const req = new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ query: `secret ${suffix}` }) });
			const res = await dispatch(req, url, url.pathname);
			return (await res?.text()) ?? "";
		});
	expect(await ask(as(owner))).toContain(id);
	expect(await ask(as(outsider))).not.toContain(id);
});
