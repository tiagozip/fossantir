import { beforeAll, expect, test } from "bun:test";
import { kvSet, migrate, pg } from "../db";
import { createUser } from "../lib/accounts";
import { currentUser } from "../lib/current-user";
import { createDatasetAt } from "../lib/dataset-write";
import { matrixCompanionAiFde as matrix } from "../services/matrix-companion";

const base = "/ai-fde/api";
const call = async (path: string, method = "PUT", data: unknown = {}) => {
	const url = new URL(base + path, "http://localhost");
	const response = await matrix.handle({
		path: url.pathname,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => data,
	});
	expect(response).toBeDefined();
	expect(response?.status).toBe(200);
	return response?.json();
};

beforeAll(async () => {
	await migrate();
	await pg`truncate matrix_channels, matrix_chat_integrations`;
});

test("channel lifecycle persists rooms, membership, audio, bots and AIP", async () => {
	const c = await call("/gotham-matrix-service/create-channel", "POST", {
		name: "Operations",
		namespaceRid: "ns",
	});
	const dm = await call("/gotham-matrix-service/create-dm", "POST", {
		userIds: ["recipient"],
	});
	const discussion = await call(
		"/gotham-matrix-service/create-discussion",
		"POST",
		{ name: "Incident", parentChannelGid: c.channelGid },
	);
	expect(dm.members).toContain("recipient");
	expect(discussion.parentChannelGid).toBe(c.channelGid);
	expect(c.roomId).not.toBe(dm.roomId);
	const key = { channelGid: c.channelGid };
	expect(
		(
			await call("/gotham-matrix-service/lookup-channel-gid", "PUT", {
				roomId: c.roomId,
			})
		).channelGid,
	).toBe(c.channelGid);
	expect(
		(await call("/gotham-matrix-service/lookup-room-id", "PUT", key)).roomId,
	).toBe(c.roomId);
	expect(
		(
			await call("/gotham-matrix-service/lookup-channel-gids", "PUT", {
				roomIds: [c.roomId, "missing"],
			})
		).channelGids,
	).toEqual([c.channelGid, null]);
	expect(
		(
			await call("/gotham-matrix-service/lookup-room-ids", "PUT", {
				channelGids: [c.channelGid, dm.channelGid],
			})
		).roomIds,
	).toEqual([c.roomId, dm.roomId]);
	expect(
		(
			await call(
				"/gotham-matrix-service/lookup-channel-gids-and-access",
				"PUT",
				{ roomIds: [c.roomId] },
			)
		).channels[0].hasAccess,
	).toBe(true);
	expect(
		(
			await call("/gotham-matrix-service/invite-many", "PUT", {
				...key,
				userIds: ["one", "two", "one"],
			})
		).members.filter((id: string) => id === "one"),
	).toHaveLength(1);
	expect(
		(
			await call("/gotham-matrix-service/kick-many", "PUT", {
				...key,
				userIds: ["two"],
			})
		).members,
	).not.toContain("two");
	expect(
		(
			await call("/gotham-matrix-service/join-channel", "PUT", {
				...key,
				userId: "three",
			})
		).members,
	).toContain("three");
	expect(
		(await call("/gotham-matrix-service/enable-bot", "PUT", key)).botEnabled,
	).toBe(true);
	expect(
		(await call("/gotham-matrix-service/bot-members", "PUT", key)).members,
	).toEqual(["@bot:local"]);
	expect(
		(await call("/gotham-matrix-service/disable-bot", "PUT", key)).botEnabled,
	).toBe(false);
	expect(
		(await call("/gotham-matrix-service/bot-members", "PUT", key)).members,
	).toEqual([]);
	expect(
		(
			await call("/gotham-matrix-service/audio-thread-active", "PUT", {
				...key,
				active: true,
			})
		).audioThreadActive,
	).toBe(true);
	expect(
		(
			await call("/gotham-matrix-service/audio-thread-active", "PUT", {
				...key,
				active: false,
			})
		).audioThreadActive,
	).toBe(false);
	await call("/gotham-matrix-service/setup-aip-for-channel", "PUT", key);
	expect(
		(
			await call(
				`/gotham-matrix-service/aip-integration-status/${c.channelGid}`,
				"GET",
			)
		).enabled,
	).toBe(true);
	expect(
		(
			await call("/gotham-matrix-service/suggested-channels", "GET")
		).channels.map((v: { channelGid: string }) => v.channelGid),
	).toContain(c.channelGid);
	expect(
		(
			await call("/gotham-matrix-service/suggested-channels-v2", "PUT", {
				namespaceRid: "ns",
			})
		).channels,
	).toHaveLength(1);
	expect(
		(
			await call("/gotham-matrix-service/suggested-channels-v2", "PUT", {
				namespaceRid: "other",
			})
		).channels,
	).toEqual([]);
	expect(
		(await call("/gotham-matrix-service/bridge-status", "GET")).channelCount,
	).toBe(3);
	await call("/gotham-matrix-service/archive-channel", "PUT", key);
	expect(
		(await call("/gotham-matrix-service/bridge-status", "GET")).channelCount,
	).toBe(2);
	expect(
		(
			await call("/gotham-matrix-service/suggested-channels-v2", "PUT", {
				namespaceRid: "ns",
			})
		).channels,
	).toEqual([]);
	const stored =
		await pg`select data from matrix_channels where channel_gid = ${c.channelGid}`;
	expect(stored[0].data.archived).toBe(true);
	expect(stored[0].data.members).toContain("three");
});

test("chat integrations support scoped registration, editing, channel toggles and deletion", async () => {
	const c = await call("/gotham-matrix-service/create-channel", "POST", {
		name: "Extraction",
	});
	const original = {
		integrationName: "places",
		namespaceRid: "scope-a",
		datasetRid: "dataset-a",
		objectTypeRid: "type-a",
	};
	await call("/gotham-matrix-service/chat-integration", "POST", original);
	await call("/gotham-matrix-service/chat-integration", "POST", {
		...original,
		namespaceRid: "scope-b",
	});
	expect(
		(
			await call(
				"/gotham-matrix-service/chat-integrations?namespaceRid=scope-a",
				"GET",
			)
		).integrations,
	).toEqual([original]);
	expect(
		(
			await call("/gotham-matrix-service/enable-chat-integration", "PUT", {
				...original,
				channelGid: c.channelGid,
			})
		).integrations,
	).toEqual(["places"]);
	expect(
		(
			await call("/gotham-matrix-service/disable-chat-integration", "PUT", {
				...original,
				channelGid: c.channelGid,
			})
		).integrations,
	).toEqual([]);
	await call("/gotham-matrix-service/chat-integration", "PUT", {
		integrationName: "places",
		namespaceRid: "scope-a",
		newIntegrationName: "locations",
		newObjectTypeRid: "type-b",
	});
	const edited = (
		await call(
			"/gotham-matrix-service/chat-integrations?namespaceRid=scope-a",
			"GET",
		)
	).integrations;
	expect(edited).toHaveLength(1);
	expect(edited[0]).toMatchObject({
		integrationName: "locations",
		objectTypeRid: "type-b",
		datasetRid: "dataset-a",
	});
	await call(
		"/gotham-matrix-service/chat-integration/locations?namespaceRid=scope-a",
		"DELETE",
	);
	expect(
		(
			await call(
				"/gotham-matrix-service/chat-integrations?namespaceRid=scope-a",
				"GET",
			)
		).integrations,
	).toEqual([]);
	expect(
		(
			await call(
				"/gotham-matrix-service/chat-integrations?namespaceRid=scope-b",
				"GET",
			)
		).integrations,
	).toHaveLength(1);
});

test("dataset sync configuration is persisted per channel and dataset", async () => {
	const a = await call("/gotham-matrix-service/create-channel", "POST", {
		name: "Sync A",
	});
	const b = await call("/gotham-matrix-service/create-channel", "POST", {
		name: "Sync B",
	});
	const dataset = createDatasetAt(`/matrix-test-${crypto.randomUUID()}`);
	const request = { channelGid: a.channelGid, datasetRid: dataset };
	expect(
		(await call("/gotham-matrix-service/setup-foundry-sync", "PUT", request))
			.syncs,
	).toEqual([request]);
	const second = { ...request, channelGid: b.channelGid };
	expect(
		(
			await call(
				"/gotham-matrix-service/add-channel-to-dataset-sync",
				"PUT",
				second,
			)
		).syncs,
	).toEqual([second]);
	expect(
		(await call("/gotham-matrix-service/foundry-sync", "PUT", request)).syncs,
	).toEqual([request]);
	await call("/gotham-matrix-service/foundry-sync", "DELETE", request);
	expect(
		(await call("/gotham-matrix-service/foundry-sync", "PUT", request)).syncs,
	).toEqual([]);
	expect(
		(await call("/gotham-matrix-service/foundry-sync", "PUT", second)).syncs,
	).toEqual([second]);
});

test("identity mapping uses existing local accounts", async () => {
	const name = `service-matrix-${crypto.randomUUID()}`;
	const user = await createUser({
		username: name,
		displayName: "Matrix Bot",
		email: `${name}@example.com`,
	});
	expect(
		(
			await call("/gotham-matrix-service/remote-ids", "PUT", {
				userIds: [user.id, "absent"],
			})
		).remoteIds,
	).toEqual([{ multipassId: user.id, remoteId: `@${name}:local` }, null]);
	expect(
		(
			await call("/gotham-matrix-service/lookup-multipass-ids", "PUT", {
				matrixIds: [`@${name}:local`, "absent"],
			})
		).multipassIds,
	).toEqual([user.id, null]);
	expect(
		(
			await call("/gotham-matrix-service/is-service-user", "PUT", {
				userId: user.id,
			})
		).isServiceUser,
	).toBe(true);
	expect(
		(
			await call("/gotham-matrix-service/is-service-user", "PUT", {
				userId: currentUser().id,
			})
		).isServiceUser,
	).toBe(false);
});

test("server metadata reads the persisted deployment configuration", async () => {
	for (const [path, data] of [
		[
			"/gotham-matrix-service/feature-flags",
			{ chatIntegrations: false, foundrySync: true },
		],
		[
			"/gotham-matrix-service/realm-mapping",
			{ realmMapping: { local: "organization-a" } },
		],
		[
			"/gotham-matrix-service/server-configuration",
			{ homeserverUrl: "http://matrix.local", realm: "test" },
		],
	] as const) {
		await kvSet(
			"matrix-companion",
			path.slice("/gotham-matrix-service/".length),
			data,
		);
		expect(await call(path, "GET")).toEqual(data);
	}
});
