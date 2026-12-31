import { expect, test } from "bun:test";
import { me, resources } from "../lib/store";
import people from "../services/people";

const call = async (path: string, payload: unknown) => {
	const url = new URL(`http://localhost/people/api${path}`);
	const response = await people.handle({
		req: new Request(url, { method: "POST" }),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => payload,
	});
	expect(response?.status).toBeGreaterThanOrEqual(200);
	expect(response?.status).toBeLessThan(300);
	return response?.status === 204 ? undefined : response?.json();
};

test("delete-favorite removes only the selected user's favorite and is idempotent", async () => {
	const [first, second] = resources.filter((r) => r.type === "dataset");
	const userId = me.id;
	await call("/personal/insert-favorite", { userId, resourceRid: first.rid });
	await call("/personal/insert-favorite", { userId, resourceRid: second.rid });
	await call("/personal/insert-favorite", { userId: "other-favorite-user", resourceRid: first.rid });
	await call("/personal/delete-favorite", { userId, resourceRid: first.rid });
	await call("/personal/delete-favorite", { userId, resourceRid: first.rid });
	const result = await call("/personal/get-favorites-by-resources", { userId, resourceRids: [first.rid, second.rid] });
	expect(result.favorites).toEqual({ [first.rid]: false, [second.rid]: true });
	const other = await call("/personal/get-favorites-by-resources", { userId: "other-favorite-user", resourceRids: [first.rid] });
	expect(other.favorites[first.rid]).toBe(true);
});
