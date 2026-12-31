import { afterAll, beforeAll, expect, test } from "bun:test";
import { cookiesOf, login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
const alice = { id: "", cookie: "" };
const bob = { id: "", cookie: "" };

beforeAll(async () => {
	server = await startServer("fossantir_test_multi_user");
	origin = server.origin;

	const setup = await fetch(`${origin}/login/setup`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({
			username: "alice",
			displayName: "Alice Admin",
			password: "alice password 1",
		}),
	});
	expect(setup.status).toBe(200);
	const aliceCookies = cookiesOf(setup);
	alice.cookie = `FOSSANTIR_SESSION=${aliceCookies.FOSSANTIR_SESSION}`;
	const aliceMe = await fetch(`${origin}/multipass/api/me`, {
		headers: { cookie: alice.cookie },
	}).then((r) => r.json());
	alice.id = aliceMe.id;

	const createdBob = await fetch(`${origin}/fossantir/api/admin/users`, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			origin,
			cookie: alice.cookie,
		},
		body: JSON.stringify({
			username: "bob",
			displayName: "Bob Builder",
			password: "bob password 1",
		}),
	});
	expect(createdBob.status).toBe(200);
	const bobLogin = await login(origin, "bob", "bob password 1");
	expect(bobLogin.response.status).toBe(200);
	bob.cookie = bobLogin.cookie;
	const bobMe = await fetch(`${origin}/multipass/api/me`, {
		headers: { cookie: bob.cookie },
	}).then((r) => r.json());
	bob.id = bobMe.id;
}, 180_000);

afterAll(async () => {
	await server?.stop();
});

const request = (
	user: { cookie: string },
	method: string,
	path: string,
	body?: unknown,
	extraHeaders: Record<string, string> = {},
) =>
	fetch(`${origin}${path}`, {
		method,
		headers: {
			...(body !== undefined ? { "content-type": "application/json" } : {}),
			origin,
			cookie: user.cookie,
			...extraHeaders,
		},
		body: body !== undefined ? JSON.stringify(body) : undefined,
	});

const gql = async (
	user: { cookie: string },
	query: string,
	variables?: Record<string, unknown>,
	name?: string,
) => {
	const res = await request(user, "POST", "/graphql-gateway/api", {
		query,
		variables,
		requests: name ? [{ name, variables }] : undefined,
	});
	const text = await res.text();
	const line = text
		.split("\n")
		.find((entry) => entry.startsWith("data:"))
		?.slice(5);
	if (!line) throw new Error(`gql ${res.status}: ${text}`);
	return JSON.parse(line);
};

test("multipass and graphql-gateway report each user's own identity", async () => {
	const [aliceWho, bobWho] = await Promise.all([
		request(alice, "GET", "/multipass/api/whoami").then((r) => r.json()),
		request(bob, "GET", "/multipass/api/whoami").then((r) => r.json()),
	]);
	expect(aliceWho.userId).toBe(alice.id);
	expect(aliceWho.username).toBe("alice");
	expect(bobWho.userId).toBe(bob.id);
	expect(bobWho.username).toBe("bob");

	const [aliceGql, bobGql] = await Promise.all([
		gql(alice, "query { currentUser { id username displayName } }"),
		gql(bob, "query { currentUser { id username displayName } }"),
	]);
	expect(aliceGql.data.currentUser).toMatchObject({
		id: alice.id,
		username: "alice",
		displayName: "Alice Admin",
	});
	expect(bobGql.data.currentUser).toMatchObject({
		id: bob.id,
		username: "bob",
		displayName: "Bob Builder",
	});
});

test("workspace isolates preferences and recently-viewed history per user", async () => {
	await request(alice, "POST", "/workspace/api/user-preferences", {
		tablePreferences: ["alice-pref"],
	});
	await request(bob, "POST", "/workspace/api/user-preferences", {
		tablePreferences: ["bob-pref"],
	});

	const [alicePrefs, bobPrefs] = await Promise.all([
		request(alice, "GET", "/workspace/api/user-preferences").then((r) =>
			r.json(),
		),
		request(bob, "GET", "/workspace/api/user-preferences").then((r) =>
			r.json(),
		),
	]);
	expect(alicePrefs).toEqual({ tablePreferences: ["alice-pref"] });
	expect(bobPrefs).toEqual({ tablePreferences: ["bob-pref"] });

	await request(
		alice,
		"POST",
		"/workspace/api/user-history/recently-viewed/ri.foundry.main.dataset.orders",
	);
	await request(
		bob,
		"POST",
		"/workspace/api/user-history/recently-viewed/ri.foundry.main.dataset.customers",
	);

	const [aliceViewed, bobViewed] = await Promise.all([
		request(alice, "GET", "/workspace/api/user-history/recently-viewed").then(
			(r) => r.json(),
		),
		request(bob, "GET", "/workspace/api/user-history/recently-viewed").then(
			(r) => r.json(),
		),
	]);
	expect(aliceViewed.map((r: { rid: string }) => r.rid)).toEqual([
		"ri.foundry.main.dataset.orders",
	]);
	expect(bobViewed.map((r: { rid: string }) => r.rid)).toEqual([
		"ri.foundry.main.dataset.customers",
	]);
});

test("backpack isolates dark-mode and cross-app preferences per user", async () => {
	await request(alice, "PUT", "/backpack-rest/api/user-preferences/overrides", {
		crossApp: [
			{
				preferenceId: "ca-dark-mode-id",
				value: { type: "string", string: "dark" },
			},
		],
	});
	await request(bob, "PUT", "/backpack-rest/api/user-preferences/overrides", {
		crossApp: [
			{
				preferenceId: "ca-dark-mode-id",
				value: { type: "string", string: "light" },
			},
		],
	});

	const [aliceOverrides, bobOverrides] = await Promise.all([
		request(
			alice,
			"POST",
			"/backpack-rest/api/user-preferences/overrides/cross-app",
			{ preferenceIds: ["ca-dark-mode-id"] },
		).then((r) => r.json()),
		request(
			bob,
			"POST",
			"/backpack-rest/api/user-preferences/overrides/cross-app",
			{ preferenceIds: ["ca-dark-mode-id"] },
		).then((r) => r.json()),
	]);
	expect(aliceOverrides.overrides).toEqual([
		{
			preferenceId: "ca-dark-mode-id",
			value: { type: "string", string: "dark" },
		},
	]);
	expect(bobOverrides.overrides).toEqual([
		{
			preferenceId: "ca-dark-mode-id",
			value: { type: "string", string: "light" },
		},
	]);
});

test("compass and graphql-gateway isolate favorites, recents, search history, and subscriptions per user", async () => {
	await request(alice, "POST", "/compass/api/favorites", [
		"ri.foundry.main.dataset.orders",
	]);
	await request(bob, "POST", "/compass/api/favorites", [
		"ri.foundry.main.dataset.products",
	]);

	const [aliceFavs, bobFavs] = await Promise.all([
		request(alice, "GET", "/compass/api/favorites").then((r) => r.json()),
		request(bob, "GET", "/compass/api/favorites").then((r) => r.json()),
	]);
	expect(aliceFavs.map((r: { rid: string }) => r.rid)).toEqual([
		"ri.foundry.main.dataset.orders",
	]);
	expect(bobFavs.map((r: { rid: string }) => r.rid)).toEqual([
		"ri.foundry.main.dataset.products",
	]);

	await gql(
		alice,
		'query { searchResources(filter: { text: "orders" }, saveInHistory: true) { totalNumberOfResults } }',
	);
	await gql(
		bob,
		'query { searchResources(filter: { text: "flights" }, saveInHistory: true) { totalNumberOfResults } }',
	);
	const [aliceHistory, bobHistory] = await Promise.all([
		gql(alice, "query { searchHistory { query } }"),
		gql(bob, "query { searchHistory { query } }"),
	]);
	expect(aliceHistory.data.searchHistory).toMatchObject([{ query: "orders" }]);
	expect(bobHistory.data.searchHistory).toMatchObject([{ query: "flights" }]);

	await gql(
		alice,
		'mutation { setSubscribedCommunicationChannels(ids: ["ANNOUNCEMENTS_GENERAL"]) { id subscribed } }',
	);
	await gql(
		bob,
		"mutation { setSubscribedCommunicationChannels(ids: []) { id subscribed } }",
	);
	const [aliceChannels, bobChannels] = await Promise.all([
		gql(
			alice,
			"query { communicationChannelCategories { channels { id subscribed } } }",
		),
		gql(
			bob,
			"query { communicationChannelCategories { channels { id subscribed } } }",
		),
	]);
	expect(
		aliceChannels.data.communicationChannelCategories[0].channels[0].subscribed,
	).toBe(true);
	expect(
		bobChannels.data.communicationChannelCategories[0].channels[0].subscribed,
	).toBe(false);
});

test("notifications isolate read state per user", async () => {
	const unread = (user: typeof alice) =>
		request(user, "GET", "/notifications/api/notifications/unread-count")
			.then((r) => r.json())
			.then((body) => body.count as number);
	const aliceBase = await unread(alice);
	const bobBase = await unread(bob);
	await request(alice, "POST", "/notifications/api/trigger-live", {
		rid: "ri.foundry.main.dataset.alice-one",
	});
	await request(alice, "POST", "/notifications/api/trigger-live", {
		rid: "ri.foundry.main.dataset.alice-two",
	});
	await request(bob, "POST", "/notifications/api/trigger-live", {
		rid: "ri.foundry.main.dataset.bob-one",
	});

	const aliceLive = await request(alice, "POST", "/notifications/api/trigger-live", {
		rid: "ri.foundry.main.dataset.alice-three",
	}).then((r) => r.json());

	const [aliceBefore, bobBefore] = await Promise.all([
		request(alice, "GET", "/notifications/api/notifications/unread-count").then(
			(r) => r.json(),
		),
		request(bob, "GET", "/notifications/api/notifications/unread-count").then(
			(r) => r.json(),
		),
	]);
	expect(aliceBefore.count).toBe(aliceBase + 3);
	expect(bobBefore.count).toBe(bobBase + 1);

	await request(alice, "POST", "/notifications/api/notifications/mark-read", {
		ids: [aliceLive.id],
	});

	const [aliceAfter, bobAfter] = await Promise.all([
		request(alice, "GET", "/notifications/api/notifications/unread-count").then(
			(r) => r.json(),
		),
		request(bob, "GET", "/notifications/api/notifications/unread-count").then(
			(r) => r.json(),
		),
	]);
	expect(aliceAfter.count).toBe(aliceBase + 2);
	expect(bobAfter.count).toBe(bobBase + 1);
});

test("comments attribute authorship and stay visible across users", async () => {
	const resource = "ri.foundry.main.dataset.orders";
	const createdComment = await request(
		bob,
		"POST",
		`/comments/api/${resource}/comments`,
		{ content: { text: "bob note" } },
	).then((r) => r.json());
	expect(createdComment.comment.createdBy.userId).toBe(bob.id);

	const aliceComment = await request(
		alice,
		"POST",
		`/comments/api/${resource}/comments`,
		{ content: { text: "alice note" } },
	).then((r) => r.json());
	expect(aliceComment.comment.createdBy.userId).toBe(alice.id);

	const page = await request(alice, "POST", "/comments/api/comments/page-v2", {
		resourceId: resource,
		pageSize: 50,
	}).then((r) => r.json());
	const authors = page.comments.map(
		(c: { createdBy: { userId: string } }) => c.createdBy.userId,
	);
	expect(authors).toContain(alice.id);
	expect(authors).toContain(bob.id);
});

test("sql-studio isolates scratch worksheets and staging per user", async () => {
	const aliceSheet = await gql(
		alice,
		"",
		{
			name: "Alice Scratch",
			content: "SELECT 'alice'",
			location: { scratch: true },
		},
		"CreateSqlWorksheetMutation",
	);
	const bobSheet = await gql(
		bob,
		"",
		{
			name: "Bob Scratch",
			content: "SELECT 'bob'",
			location: { scratch: true },
		},
		"CreateSqlWorksheetMutation",
	);
	const aliceRid = aliceSheet.data.createSqlWorksheetV2.rid;
	const bobRid = bobSheet.data.createSqlWorksheetV2.rid;

	const [aliceList, bobList] = await Promise.all([
		gql(alice, "", {}, "SqlWorksheetSelectScratchWorksheetQuery"),
		gql(bob, "", {}, "SqlWorksheetSelectScratchWorksheetQuery"),
	]);
	const aliceRids = aliceList.data.sqlScratchWorksheetsV2.values.map(
		(w: { rid: string }) => w.rid,
	);
	const bobRids = bobList.data.sqlScratchWorksheetsV2.values.map(
		(w: { rid: string }) => w.rid,
	);
	expect(aliceRids).toContain(aliceRid);
	expect(aliceRids).not.toContain(bobRid);
	expect(bobRids).toContain(bobRid);
	expect(bobRids).not.toContain(aliceRid);
});

