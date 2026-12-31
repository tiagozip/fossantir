import { expect, test } from "bun:test";
import { migrate } from "../db";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";

await migrate();
const { default: aipAgents } = await import("../services/aip-agents");

const suffix = crypto.randomUUID().slice(0, 8);
const as = (user: { id: string; username: string }, isAdmin = false): CurrentUser => ({
	id: user.id,
	username: user.username,
	displayName: user.username,
	email: "",
	isAdmin,
});

const call = (user: CurrentUser, method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	return userContext.run(user, async () => {
		const res = await aipAgents.handle({
			req: new Request(url, { method }),
			url,
			path: url.pathname,
			method,
			body: async () => payload ?? {},
		});
		if (!res) throw new Error(`unhandled ${method} ${path}`);
		return res;
	});
};

const base = "/aip-agents/api";

test("a stranger cannot read, title or delete another user's agent session", async () => {
	const owner = as(await createUser({ username: `s03-sess-owner-${suffix}` }));
	const attacker = as(await createUser({ username: `s03-sess-attacker-${suffix}` }));
	const profile = { metadata: { displayName: `private ${suffix}` }, systemPrompt: `secret ${suffix}` };
	const created = await (await call(owner, "PUT", `${base}/sessions/create/v2`, { profile })).json();
	const rid = created.sessionRid;

	const read = await call(attacker, "GET", `${base}/sessions/${rid}/metadata`);
	expect(read.status).toBe(404);

	const titled = await call(attacker, "PUT", `${base}/sessions/${rid}/title`, { title: "hijacked" });
	expect(titled.status).toBe(404);

	const deleted = await call(attacker, "DELETE", `${base}/sessions/${rid}`);
	expect(deleted.status).toBe(404);

	const stillThere = await (await call(owner, "GET", `${base}/sessions/${rid}/metadata`)).json();
	expect(stillThere.sessionMetadata.title).toBeUndefined();
});

test("session history only lists the caller's own sessions", async () => {
	const owner = as(await createUser({ username: `s03-hist-owner-${suffix}` }));
	const attacker = as(await createUser({ username: `s03-hist-attacker-${suffix}` }));
	const profile = { metadata: { displayName: `h ${suffix}` } };
	const created = await (await call(owner, "PUT", `${base}/sessions/create/v2`, { profile })).json();
	await call(owner, "PUT", `${base}/sessions/${created.sessionRid}/title`, { title: `s03 history ${suffix}` });

	const history = await (await call(attacker, "PUT", `${base}/sessions/history`, {})).json();
	expect(
		history.sessions.some((entry: { sessionRid: string }) => entry.sessionRid === created.sessionRid),
	).toBe(false);

	const mine = await (await call(owner, "PUT", `${base}/sessions/history`, {})).json();
	expect(mine.sessions.some((entry: { sessionRid: string }) => entry.sessionRid === created.sessionRid)).toBe(
		true,
	);
});
