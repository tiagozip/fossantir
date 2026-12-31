import { expect, test } from "bun:test";
import { pg } from "../db";
import { createUser, createGroup, getUser } from "../lib/accounts";

test("createUser leaves no user behind when a later step fails", async () => {
	const username = `atomic-${crypto.randomUUID().slice(0, 8)}`;
	await expect(
		createUser({
			username,
			password: "a perfectly fine password 1",
			groups: ["group-that-does-not-exist"],
		}),
	).rejects.toThrow();
	const rows = await pg`select id from users where lower(username) = ${username}`;
	expect(rows.length).toBe(0);
	const credentials = await pg`select user_id from password_credentials where user_id not in (select id from users)`;
	expect(credentials.length).toBe(0);
});

test("createUser still commits every row when all steps succeed", async () => {
	const group = await createGroup(`atomic-group-${crypto.randomUUID().slice(0, 8)}`);
	const username = `atomic-${crypto.randomUUID().slice(0, 8)}`;
	const user = await createUser({
		username,
		password: "a perfectly fine password 1",
		groups: [group.id],
	});
	expect(await getUser(user.id)).toBeTruthy();
	const members = await pg`select user_id from group_members where group_id = ${group.id}`;
	expect(members.length).toBe(1);
});
