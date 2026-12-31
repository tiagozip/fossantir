import { beforeAll, expect, test } from "bun:test";
import { migrate, pg } from "../db";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { matrixCompanionAiFde as matrix } from "../services/matrix-companion";

const base = "/ai-fde/api";
const suffix = crypto.randomUUID().slice(0, 8);

const as = (user: { id: string; username: string }, isAdmin = false): CurrentUser => ({
	id: user.id,
	username: user.username,
	displayName: user.username,
	email: "",
	isAdmin,
});

let owner: CurrentUser;
let outsider: CurrentUser;

const call = async (user: CurrentUser, path: string, method = "PUT", data: unknown = {}) => {
	const url = new URL(base + path, "http://localhost");
	const response = await userContext.run(user, () =>
		matrix.handle({
			path: url.pathname,
			url,
			method,
			req: new Request(url, { method }),
			body: async () => data,
		}),
	);
	expect(response).toBeDefined();
	return { status: response?.status ?? 0, body: await response?.json() };
};

beforeAll(async () => {
	await migrate();
	const a = await createUser({ username: `mx-owner-${suffix}`, isAdmin: false });
	const b = await createUser({ username: `mx-outsider-${suffix}`, isAdmin: false });
	owner = as(a);
	outsider = as(b);
});

test("another user cannot read or mutate a channel they are not a member of", async () => {
	const created = await call(owner, "/gotham-matrix-service/create-channel", "POST", {
		name: `Ops ${suffix}`,
		namespaceRid: `ns-${suffix}`,
	});
	const key = { channelGid: created.body.channelGid };
	expect(created.body.members).toEqual([owner.id]);

	for (const path of [
		"/gotham-matrix-service/archive-channel",
		"/gotham-matrix-service/enable-bot",
		"/gotham-matrix-service/setup-aip-for-channel",
		"/gotham-matrix-service/invite-many",
		"/gotham-matrix-service/kick-many",
		"/gotham-matrix-service/audio-thread-active",
	]) {
		const attack = await call(outsider, path, "PUT", { ...key, userIds: [outsider.id, owner.id] });
		expect(attack.status).toBe(404);
	}

	const stored = await pg`select data from matrix_channels where channel_gid = ${key.channelGid}`;
	expect(stored[0].data.members).toEqual([owner.id]);
	expect(stored[0].data.archived).toBe(false);
	expect(stored[0].data.botEnabled).toBe(false);
	expect(stored[0].data.aipEnabled).toBe(false);
});

test("a direct message cannot be read or joined by an uninvited user", async () => {
	const dm = await call(owner, "/gotham-matrix-service/create-dm", "POST", { userIds: [`peer-${suffix}`] });
	const key = { channelGid: dm.body.channelGid };
	expect((await call(outsider, `/gotham-matrix-service/aip-integration-status/${key.channelGid}`, "GET")).status).toBe(404);
	expect((await call(outsider, "/gotham-matrix-service/bot-members", "PUT", key)).status).toBe(404);
	expect((await call(outsider, "/gotham-matrix-service/lookup-room-id", "PUT", key)).status).toBe(404);
	expect((await call(outsider, "/gotham-matrix-service/lookup-channel-gid", "PUT", { roomId: dm.body.roomId })).status).toBe(404);
	expect((await call(outsider, "/gotham-matrix-service/lookup-room-ids", "PUT", { channelGids: [key.channelGid] })).body.roomIds).toEqual([null]);
	expect((await call({ ...outsider, id: `peer-${suffix}` }, "/gotham-matrix-service/lookup-room-id", "PUT", key)).body.roomId).toBe(dm.body.roomId);
	const joined = await call(outsider, "/gotham-matrix-service/join-channel", "PUT", {
		channelGid: dm.body.channelGid,
	});
	expect(joined.status).toBe(404);
	const stored = await pg`select data from matrix_channels where channel_gid = ${dm.body.channelGid}`;
	expect(stored[0].data.members).not.toContain(outsider.id);
});

test("a member keeps full access and open channels stay joinable", async () => {
	const created = await call(owner, "/gotham-matrix-service/create-channel", "POST", {
		name: `Open ${suffix}`,
		namespaceRid: `ns-open-${suffix}`,
	});
	const key = { channelGid: created.body.channelGid };
	const joined = await call(outsider, "/gotham-matrix-service/join-channel", "PUT", key);
	expect(joined.status).toBe(200);
	expect(joined.body.members).toContain(outsider.id);
	expect((await call(outsider, "/gotham-matrix-service/lookup-room-id", "PUT", key)).body.roomId).toBe(created.body.roomId);
	const invited = await call(owner, "/gotham-matrix-service/invite-many", "PUT", { ...key, userIds: [`guest-${suffix}`] });
	expect(invited.body.members).toContain(`guest-${suffix}`);
	expect((await call(owner, "/gotham-matrix-service/archive-channel", "PUT", key)).status).toBe(200);
});

test("one user cannot probe which channels another user has joined", async () => {
	const probe = await call(outsider, "/gotham-matrix-service/suggested-channels-v2", "PUT", {
		userId: owner.id,
		excludeJoined: true,
	});
	expect(probe.status).toBe(403);
	expect((await call(owner, "/gotham-matrix-service/suggested-channels-v2", "PUT", { userId: owner.id })).status).toBe(200);
});
