import { expect, test } from "bun:test";
import type { Ctx } from "../router";
import subscriptions from "../services/subscriptions";

const call = async (method: string, path: string, body?: unknown) => {
	const url = new URL(`http://localhost${path.startsWith("/notifications/api/") ? path : `/notifications/api${path}`}`);
	const response = await subscriptions.handle({
		url,
		path: url.pathname,
		method,
		req: new Request(url, { method }),
		body: async () => body ?? {},
	} satisfies Ctx);
	return { status: response?.status, data: response?.status === 204 ? null : await response?.json() };
};

test("subscriptions service persists and queries channel subscriptions", async () => {
	const channelA = `ri.compass.main.dataset.sub-a-${crypto.randomUUID()}`;
	const channelB = `ri.compass.main.dataset.sub-b-${crypto.randomUUID()}`;

	expect((await call("GET", `/subscribed/channel/${channelA}`)).data).toBe(false);
	expect((await call("GET", `/subscribed/channel/${channelA}/details`)).data).toBeNull();

	expect(
		(
			await call("POST", "/notifications/api/subscribed", {
				all: false,
				channels: [channelA, channelB],
				groups: [],
				reason: "watch updates",
				users: [],
			})
		).status,
	).toBe(204);
	expect(
		(
			await call("POST", "/subscribed", {
				all: false,
				channels: [channelA],
				groups: ["group-ops"],
				users: [],
			})
		).status,
	).toBe(204);

	expect((await call("GET", `/subscribed/channel/${channelA}`)).data).toBe(true);
	const details = (await call("GET", `/subscribed/channel/${channelA}/details`)).data;
	expect(details.channel).toBe(channelA);
	expect(details.reason).toBe("watch updates");

	const members = (await call("POST", "/subscribed/members", [channelA, channelB])).data;
	expect(members[channelA]).toEqual(
		expect.arrayContaining([
			expect.objectContaining({ type: "USER" }),
			{ id: "group-ops", type: "GROUP" },
		]),
	);

	const userList = (await call("POST", "/subscribed/list", { channels: [channelA] })).data;
	expect(userList).toHaveLength(1);

	const userMap = (await call("POST", "/subscribed/map", { channels: [channelA, channelB] })).data;
	expect(userMap[channelA]).toEqual(userList);
	expect(userMap[channelB]).toEqual(userList);

	const subscribedChannels = (await call("POST", "/subscriptions/list", {})).data;
	expect(subscribedChannels).toEqual(expect.arrayContaining([channelA, channelB]));

	const outsiderChannel = `ri.compass.main.dataset.sub-outsider-${crypto.randomUUID()}`;
	expect((await call("POST", "/subscribed", { channels: [outsiderChannel], users: ["other-user"] })).status).toBe(204);
	expect((await call("POST", "/subscriptions/list", {})).data).not.toContain(outsiderChannel);
	const allChannels = (await call("POST", "/subscriptions/list/all", {})).data;
	expect(allChannels).toEqual(expect.arrayContaining([channelA, channelB, outsiderChannel]));
	expect((await call("POST", "/subscriptions/list/all", { users: ["other-user"] })).data).toEqual([outsiderChannel]);

	expect(
		(
			await call("POST", "/notifications/api/unsubscribed", {
				all: false,
				channels: [channelA],
				groups: [],
				users: [],
			})
		).status,
	).toBe(204);

	expect((await call("GET", `/subscribed/channel/${channelA}`)).data).toBe(false);
	expect((await call("GET", `/subscribed/channel/${channelB}`)).data).toBe(true);

	expect((await call("POST", "/unsubscribed", { all: true, channels: [], groups: [], users: [] })).status).toBe(204);
	expect((await call("GET", `/subscribed/channel/${channelB}`)).data).toBe(false);
	expect((await call("POST", "/subscribed/members", [channelA])).data[channelA]).toEqual([{ id: "group-ops", type: "GROUP" }]);
});
