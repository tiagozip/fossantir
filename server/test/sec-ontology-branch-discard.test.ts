import { beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { branchOf, createBranch, modifyOntology } from "../lib/ontology-changes";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const ontologyRid = "ri.ontology.main.ontology.fossantir";
let alice: CurrentUser;
let mallory: CurrentUser;

const as = (user: { id: string; username: string }): CurrentUser => ({ id: user.id, username: user.username, displayName: user.username, email: "", isAdmin: false });

const discard = (user: CurrentUser, branchRid: string) =>
	userContext.run(user, async () => {
		const path = `/ai-fde/api/experimental/${ontologyRid}/${branchRid}/discardChanges`;
		const url = new URL(`http://localhost${path}`);
		const response = await dispatch(new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }), url, path);
		if (!response) throw new Error("unhandled");
		return response;
	});

beforeAll(async () => {
	await loadServices();
	alice = as(await createUser({ username: `obd-alice-${suffix}`, isAdmin: false }));
	mallory = as(await createUser({ username: `obd-mallory-${suffix}`, isAdmin: false }));
});

test("only the branch creator or an admin can discard its changes", async () => {
	const branch = await userContext.run(alice, () => createBranch({ displayName: `obd-${suffix}` }));
	const group = `group_${suffix}`;
	await userContext.run(alice, () => modifyOntology({ ontologyBranchRid: branch.rid, typeGroupsToCreate: { [group]: { displayMetadata: { displayName: "Test" } } } }));
	expect(branchOf(branch.rid)?.requests.length).toBe(1);
	expect((await discard(mallory, branch.rid)).status).toBe(403);
	expect(branchOf(branch.rid)?.requests.length).toBe(1);
	expect((await discard(alice, branch.rid)).status).toBe(200);
	expect(branchOf(branch.rid)?.requests.length).toBe(0);
});
