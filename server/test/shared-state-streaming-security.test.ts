import { beforeAll, expect, test } from "bun:test";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const victim: CurrentUser = {
	id: crypto.randomUUID(),
	username: "stream-victim",
	displayName: "Victim",
	email: "victim@example.com",
	isAdmin: false,
};

const attacker: CurrentUser = {
	id: crypto.randomUUID(),
	username: "stream-attacker",
	displayName: "Attacker",
	email: "attacker@example.com",
	isAdmin: false,
};

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(path, "http://localhost");
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const result = await userContext.run(user, () => dispatch(req, url, url.pathname));
	return { status: result?.status ?? 0, json: await result?.json().catch(() => undefined) };
};

const base = "/ai-fde/api/shared-state-streaming";

test("a user cannot write another user's shared streaming state", async () => {
	await call(victim, "PUT", `${base}/user-state`, { state: { note: "mine" } });
	const forged = await call(attacker, "PUT", `${base}/user-state`, { userId: victim.id, state: { note: "forged" } });
	expect(forged.status).toBe(403);
	const mine = await call(victim, "GET", `${base}/user-state/${victim.id}`);
	expect(mine.json.state.note).toBe("mine");
});

test("a user cannot steal control of another user's presentation", async () => {
	const artifactId = crypto.randomUUID();
	const started = await call(victim, "PUT", `${base}/start-presentation`, { artifactId, clientId: "victim" });
	expect(started.status).toBe(200);
	const presentationId = started.json.metadata.presentationId;

	const forced = await call(attacker, "PUT", `${base}/force-take-control-presentation`, { presentationId, clientId: "attacker" });
	expect(forced.status).toBe(403);

	const accepted = await call(attacker, "PUT", `${base}/accept-offer-control-presentation`, { presentationId, clientId: "attacker" });
	expect(accepted.status).toBe(403);

	const current = await call(victim, "GET", `${base}/presentation/${presentationId}`);
	expect(current.json.presenter.userId).toBe(victim.id);
});

test("the presenter can still offer control and the offered user can accept it", async () => {
	const artifactId = crypto.randomUUID();
	const started = await call(victim, "PUT", `${base}/start-presentation`, { artifactId, clientId: "victim" });
	const presentationId = started.json.metadata.presentationId;
	const offered = await call(victim, "PUT", `${base}/offer-control-presentation`, { presentationId, offeredUser: { userId: attacker.id } });
	expect(offered.status).toBe(200);
	const accepted = await call(attacker, "PUT", `${base}/accept-offer-control-presentation`, { presentationId, clientId: "attacker" });
	expect(accepted.status).toBe(200);
	const current = await call(attacker, "GET", `${base}/presentation/${presentationId}`);
	expect(current.json.presenter.userId).toBe(attacker.id);
});

test("a user can still write and read their own shared streaming state", async () => {
	const written = await call(attacker, "PUT", `${base}/user-state`, { userId: attacker.id, state: { note: "ok" } });
	expect(written.status).toBe(200);
	const read = await call(attacker, "GET", `${base}/user-state/${attacker.id}`);
	expect(read.json.state.note).toBe("ok");
});

test("a user cannot restart or overwrite someone else's presentation id", async () => {
	const artifactId = crypto.randomUUID();
	const started = await call(victim, "PUT", `${base}/start-presentation`, { artifactId, clientId: "victim" });
	const presentationId = started.json.metadata.presentationId;
	const hijack = await call(attacker, "PUT", `${base}/start-presentation`, { artifactId, presentationId, clientId: "attacker" });
	expect(hijack.status).toBe(403);
	const event = await call(attacker, "PUT", `${base}/apply-presentation-event`, { presentationId, eventType: "edit" });
	expect(event.status).toBe(403);
	const current = await call(victim, "GET", `${base}/presentation/${presentationId}`);
	expect(current.json.presenter.userId).toBe(victim.id);
});
