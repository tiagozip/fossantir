import { expect, test } from "bun:test";
import net from "node:net";
import { smtpConfig } from "../lib/mailer";
import { byRid, me } from "../lib/store";
import gateway from "../services/graphql-gateway";
import people from "../services/people";

const query = async (text: string) => {
	const url = new URL("http://localhost/graphql-gateway/api/bulk");
	const response = await gateway.handle({
		req: new Request(url, { method: "POST" }),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => ({ query: text }),
	});
	const event = (await response?.text())?.trim().replace(/^data:/, "");
	return JSON.parse(event ?? "{}").data;
};

test("homepage application favorites survive queries and can be removed", async () => {
	const rid = "ri.workspace..application.control-panel-app";
	const added = await query(
		`mutation { favoriteV2(rid: "${rid}") { ... on WorkspaceApplication { id rid favorited _id } } }`,
	);
	expect(added.favoriteV2.id).toBe("control-panel-app");
	expect(added.favoriteV2.favorited).toBeString();
	const loaded = await query(
		`query { favorites(filter: {types: [WORKSPACE_APPLICATION]}) { ... on WorkspaceApplication { id rid favorited _id } } workspaceApplication(rid: "${rid}") { id rid favorited _id } }`,
	);
	expect(loaded.favorites).toContainEqual(added.favoriteV2);
	expect(loaded.workspaceApplication).toEqual(added.favoriteV2);
	const other = await query(
		"query { favorites(filter: {types: [RESOURCE]}) { rid } }",
	);
	expect(
		other.favorites.some((item: { rid: string }) => item.rid === rid),
	).toBe(false);
	const removed = await query(
		`mutation { unfavorite(rid: "${rid}") { ... on WorkspaceApplication { favorited } } }`,
	);
	expect(removed.unfavorite.favorited).toBeNull();
	const final = await query(
		"query { favorites(filter: {types: [WORKSPACE_APPLICATION]}) { rid } }",
	);
	expect(
		final.favorites.some((item: { rid: string }) => item.rid === rid),
	).toBe(false);
});

test("newsletter preferences survive queries and support undo", async () => {
	await query(
		'mutation { setSubscribedCommunicationChannels(ids: ["ANNOUNCEMENTS_GENERAL"]) { id } }',
	);
	const subscribed = await query(
		"query { communicationChannelCategories { channels { id subscribed } } }",
	);
	expect(
		subscribed.communicationChannelCategories[0].channels[0],
	).toMatchObject({
		id: "ANNOUNCEMENTS_GENERAL",
		subscribed: true,
		__typename: "CommunicationChannel",
	});
	await query(
		"mutation { setSubscribedCommunicationChannels(ids: []) { id } }",
	);
	const cleared = await query(
		"query { communicationChannelCategories { channels { subscribed } } }",
	);
	expect(cleared.communicationChannelCategories[0].channels[0].subscribed).toBe(
		false,
	);
});

const peopleRequest = async (path: string, body: unknown, method = "POST") => {
	const url = new URL(`http://localhost${path}`);
	const response = await people.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => body,
	});
	if (!response) throw new Error(`people did not handle ${path}`);
	return response;
};

const peopleJson = async (path: string, body: unknown, method = "POST") => {
	const response = await peopleRequest(path, body, method);
	return response.json();
};

test("homepage recent projects include client view events", async () => {
	const rid = "ri.compass.main.folder.proj-demo";
	const response = await peopleRequest(
		"/people/api/eventsink/create-events",
		{
			createEventRequests: [
				{ type: "viewEvent", viewEvent: { resourceRid: rid, userId: me.id } },
			],
		},
	);
	expect(response.status).toBe(204);
	const result = await query(
		"query { recents(filter: {types: [RESOURCE], resourceTypes: [PROJECT]}, limit: 30) { viewedAt recent { ... on ResourceMetadata { rid name } } } }",
	);
	expect(result.recents[0].__typename).toBe("RecentWithTimestamp");
	expect(
		result.recents.some(
			(item: { recent: { rid: string } }) => item.recent.rid === rid,
		),
	).toBe(true);
});

const named = async (name: string, variables: Record<string, unknown> = {}) => {
	const url = new URL("http://localhost/graphql-gateway/api/bulk");
	const response = await gateway.handle({
		req: new Request(url, { method: "POST" }),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => ({ requests: [{ name, variables }] }),
	});
	const event = (await response?.text())?.trim().replace(/^data:/, "");
	return JSON.parse(event ?? "{}").data;
};

test("newsletter flow resolves the client's persisted operations", async () => {
	const before = await named("CommunicationChannelsQuery");
	const channel = before.communicationChannelCategories[0].channels[0];
	expect(channel.id).toBe("ANNOUNCEMENTS_GENERAL");
	expect(channel.name).toBeString();
	expect(channel.description).toBeString();
	expect(
		before.me.organization.enrollment.administratorCommunicationControls,
	).toMatchObject({ disallowedCommunicationChannels: [] });
	const toggled = await named("UpdateCommunicationChannels", {
		subscribeTo: [channel.id],
		unsubscribeFrom: [],
	});
	expect(toggled.updateCommunicationChannelsSubscription[0].subscribed).toBe(
		true,
	);
	const subscribed = await named("CommunicationChannelsQuery");
	expect(
		subscribed.communicationChannelCategories[0].channels[0].subscribed,
	).toBe(true);
	await named("UpdateCommunicationChannels", {
		subscribeTo: [],
		unsubscribeFrom: [channel.id],
	});
	const cleared = await named("CommunicationChannelsQuery");
	expect(cleared.communicationChannelCategories[0].channels[0].subscribed).toBe(
		false,
	);
});

test("people profile picture is missing without an avatar and saved profile fields match the editor contract", async () => {
	const patched = await peopleJson("/people/api/profile/patch-profile", {
		profilePatch: { userId: me.id, setJobTitle: "Narrative tester" },
	});
	expect(patched.patchedProfile).toMatchObject({
		userId: me.id,
		jobTitle: "Narrative tester",
		imageUrl: null,
	});

	const profileUrl = new URL(`http://localhost/people/api/profile/${me.id}`);
	const profileResponse = await people.handle({
		req: new Request(profileUrl),
		url: profileUrl,
		path: profileUrl.pathname,
		method: "GET",
		body: async () => ({}),
	});
	expect(await profileResponse?.json()).toMatchObject({
		jobTitle: "Narrative tester",
		imageUrl: null,
	});

	const pictureUrl = new URL(`http://localhost/people/api/profile/${me.id}/picture`);
	const picture = await people.handle({
		req: new Request(pictureUrl),
		url: pictureUrl,
		path: pictureUrl.pathname,
		method: "GET",
		body: async () => ({}),
	});
	expect(picture?.status).toBe(404);
});

test("personal activity and favorites endpoints expose recorded resources", async () => {
	const rid = "ri.compass.main.folder.proj-demo";
	expect(byRid(rid)).toBeTruthy();
	await peopleRequest("/people/api/eventsink/create-events", {
		createEventRequests: [
			{ type: "viewEvent", viewEvent: { resourceRid: rid, userId: me.id } },
		],
	});

	const recent = await peopleJson(
		"/people/api/personal/get-recently-viewed-resources",
		{
			userId: me.id,
			numResources: 5,
			resourceKinds: [{ resourceService: "compass", resourceType: "folder" }],
		},
	);
	expect(recent.recentlyViewedResources[0].resourceRid).toBe(rid);
	expect(recent.recentlyViewedResources[0].lastViewedAt).toBeString();

	expect(
		await peopleJson("/people/api/personal/get-last-viewed-timestamps", {
			resourceRids: [rid],
		}),
	).toHaveProperty(["lastViewedTimestamps", rid]);
	const { resourceViewCounts } = await peopleJson("/people/api/personal/get-resource-view-counts", {
		resourceRids: [rid],
	});
	expect(resourceViewCounts[rid]).toBeGreaterThanOrEqual(1);
	const { resourceKindViewCounts } = await peopleJson("/people/api/personal/get-resource-kind-view-counts", {
		resourceKinds: [{ resourceService: "compass", resourceType: "folder" }],
	});
	expect(resourceKindViewCounts["compass:folder"]).toBeGreaterThanOrEqual(resourceViewCounts[rid]);
	expect(
		await peopleJson("/people/api/personal/get-favorites-by-resources", {
			userId: me.id,
			resourceRids: [rid],
		}),
	).toMatchObject({ favorites: { [rid]: true } });
});

test("newsletter signup sends a welcome mail through the configured smtp server", async () => {
	const received: string[] = [];
	const server = net.createServer((socket) => {
		let data = false;
		let body = "";
		socket.write("220 test\r\n");
		socket.on("data", (chunk) => {
			for (const line of chunk.toString().split("\r\n")) {
				if (data) {
					if (line === ".") {
						data = false;
						received.push(body);
						socket.write("250 queued\r\n");
					} else body += `${line}\n`;
					continue;
				}
				if (!line) continue;
				received.push(line);
				if (line.startsWith("DATA")) {
					data = true;
					socket.write("354 go\r\n");
				} else if (line.startsWith("QUIT")) socket.end("221 bye\r\n");
				else socket.write("250 ok\r\n");
			}
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const { port } = server.address() as net.AddressInfo;
	process.env.FOSSANTIR_SMTP_URL = `smtp://127.0.0.1:${port}`;
	const email = me.email;
	try {
		await query(
			"mutation { setSubscribedCommunicationChannels(ids: []) { id } }",
		);
		await query(
			'mutation { setSubscribedCommunicationChannels(ids: ["ANNOUNCEMENTS_GENERAL"]) { id } }',
		);
		for (let i = 0; i < 50 && !received.some((l) => l.includes("Subject")); i++)
			await new Promise((resolve) => setTimeout(resolve, 50));
		expect(received.some((line) => line.startsWith("RCPT TO:<"))).toBe(
			Boolean(email),
		);
		if (email) expect(received.join("\n")).toContain("Subject:");
	} finally {
		delete process.env.FOSSANTIR_SMTP_URL;
		server.close();
		await query(
			"mutation { setSubscribedCommunicationChannels(ids: []) { id } }",
		);
	}
});

test("smtp config is read from the environment", () => {
	expect(smtpConfig({})).toBeUndefined();
	expect(
		smtpConfig({
			FOSSANTIR_SMTP_URL: "smtps://a%40b:p%3Aw@mail.example.com",
			FOSSANTIR_SMTP_FROM: "x@example.com",
		}),
	).toEqual({
		host: "mail.example.com",
		port: 465,
		secure: true,
		user: "a@b",
		pass: "p:w",
		from: "x@example.com",
	});
});
