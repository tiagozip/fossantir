import { expect, test } from "bun:test";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";
import { allObjectTypes } from "../services/ontology-metadata";

test("object types can be starred, listed by kind and unstarred per user", async () => {
	await loadServices();
	const [alice, bob] = ["fav-a", "fav-b"].map((name): CurrentUser => ({
		id: crypto.randomUUID(), username: name, displayName: name, email: "", isAdmin: false,
	}));
	const call = async (user: CurrentUser, action: string, data: Record<string, unknown>) => {
		const url = new URL(`http://localhost/people/api/personal/${action}`);
		const req = new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) });
		const response = await userContext.run(user, () => dispatch(req, url, url.pathname));
		if (!response) throw new Error(`unhandled ${action}`);
		return response;
	};
	const listed = async (user: CurrentUser) =>
		(await (await call(user, "get-favorites", { userId: user.id, resourceKinds: [{ resourceService: "ontology", resourceType: "object-type" }] })).json()).orderedFavorites;
	const [first, second] = allObjectTypes().map((type) => type.rid);
	expect((await call(alice, "insert-favorite", { userId: alice.id, resourceRid: first, desiredIndex: 0 })).status).toBe(204);
	expect((await call(alice, "insert-favorites", { userId: alice.id, resourceRids: [second], desiredIndex: 0 })).status).toBe(204);
	expect(await listed(alice)).toEqual([{ resourceRid: second }, { resourceRid: first }]);
	expect(await listed(bob)).toEqual([]);
	expect((await call(bob, "delete-favorite", { userId: alice.id, resourceRid: first })).status).toBe(403);
	expect((await call(alice, "delete-favorite", { userId: alice.id, resourceRid: first })).status).toBe(204);
	expect((await call(alice, "delete-favorites", { userId: alice.id, resourceRids: [second] })).status).toBe(204);
	expect(await listed(alice)).toEqual([]);
	expect((await call(alice, "insert-favorite", { userId: alice.id, resourceRid: "ri.ontology.main.object-type.absent", desiredIndex: 0 })).status).toBe(404);
});
