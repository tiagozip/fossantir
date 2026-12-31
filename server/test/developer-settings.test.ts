import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let on: Awaited<ReturnType<typeof startServer>>;
let onCookie = "";

beforeAll(async () => {
	on = await startServer("fossantir_test_developer_settings", {
		FOSSANTIR_ADMIN_USERNAME: "root",
		FOSSANTIR_ADMIN_PASSWORD: "root password 1",
		FOSSANTIR_DEVELOPER_MODE: "",
	});
	onCookie = (await login(on.origin, "root", "root password 1")).cookie;
}, 180_000);

afterAll(async () => {
	await on.stop();
});

const api = (
	server: { origin: string },
	cookie: string,
	path: string,
	method = "GET",
	body?: unknown,
) =>
	fetch(`${server.origin}/workspace/api${path}`, {
		method,
		headers: {
			cookie,
			origin: server.origin,
			"content-type": "application/json",
		},
		body: body === undefined ? undefined : JSON.stringify(body),
	});

test("shells with a base href redirect to their trailing-slash path", async () => {
	for (const app of [
		"developer",
		"developer-console",
		"custom-widgets",
		"m",
		"object-view-editor",
		"retention-app",
	]) {
		const response = await fetch(`${on.origin}/workspace/${app}`, {
			headers: { cookie: onCookie },
			redirect: "manual",
		});
		expect(response.status).toBe(302);
		expect(response.headers.get("location")).toBe(
			`${on.origin}/workspace/${app}/`,
		);
	}
});

test("an administrator can enable developer mode by default and the flag reaches the shell", async () => {
	const before = await (await api(on, onCookie, "/developerModeOptions")).json();
	expect(before).toEqual({
		available: true,
		developerModeEnabled: false,
		developerModePermitted: true,
		prPreviewPermitted: true,
	});
	const shell = () =>
		fetch(`${on.origin}/workspace/developer/`, {
			headers: { cookie: onCookie },
		}).then((r) => r.text());
	expect(await shell()).toContain("&quot;isDeveloperModeEnabled&quot;:false");

	const set = await api(on, onCookie, "/developerMode", "PUT", {
		developerModeEnabled: true,
	});
	expect(set.status).toBe(200);
	const after = await (await api(on, onCookie, "/developerModeOptions")).json();
	expect(after.developerModeEnabled).toBe(true);
	expect(await shell()).toContain("&quot;isDeveloperModeEnabled&quot;:true");

	await api(on, onCookie, "/developerMode", "PUT", { developerModeEnabled: false });
	expect(await shell()).toContain("&quot;isDeveloperModeEnabled&quot;:false");
});

const canUseDeveloperMode = async (server: { origin: string }, cookie: string) => {
	const response = await fetch(`${server.origin}/graphql-gateway/api/bulk`, {
		method: "POST",
		headers: {
			cookie,
			origin: server.origin,
			"content-type": "application/json",
		},
		body: JSON.stringify({
			requests: [
				{
					name: "AccountEntryPopoverContentQuery",
					hash: "5a77fcd854ad4548f3c501f6c860be05d698cfeb7961f84e4e1aecc21df0a8a2",
					variables: {},
				},
			],
		}),
	});
	expect(response.status).toBe(200);
	const line = (await response.text())
		.split("\n")
		.find((entry) => entry.startsWith("data:"));
	const payload = JSON.parse(line?.slice(5) ?? "{}") as {
		data?: { globalPermissions?: { canUseDeveloperMode?: boolean } };
	};
	return payload.data?.globalPermissions?.canUseDeveloperMode;
};

test("a signed-in member cannot enable developer mode until granted organization-administrator", async () => {
	expect(await canUseDeveloperMode(on, onCookie)).toBe(true);
	const created = await fetch(`${on.origin}/fossantir/api/admin/users`, {
		method: "POST",
		headers: {
			cookie: onCookie,
			origin: on.origin,
			"content-type": "application/json",
		},
		body: JSON.stringify({ username: "member", password: "member password 1" }),
	});
	expect(created.status).toBe(200);
	const createdUser = (await created.json()) as { id: string };
	const member = await login(on.origin, "member", "member password 1");
	expect(member.response.status).toBe(200);
	const options = await api(on, member.cookie, "/developerModeOptions");
	expect(await options.json()).toEqual({
		available: false,
		developerModeEnabled: false,
		developerModePermitted: false,
		prPreviewPermitted: false,
	});
	expect(await canUseDeveloperMode(on, member.cookie)).toBe(false);
	const enable = await api(on, member.cookie, "/developerMode", "PUT", {
		developerModeEnabled: true,
	});
	expect(await enable.json()).toEqual({ developerModeEnabled: false });
	expect((await api(on, member.cookie, "/preview/metadata-v2")).status).toBe(403);
	expect((await api(on, member.cookie, "/preview/overrides-v2", "PUT", {})).status).toBe(403);

	const granted = await fetch(
		`${on.origin}/fossantir/api/admin/users/${createdUser.id}`,
		{
			method: "PUT",
			headers: {
				cookie: onCookie,
				origin: on.origin,
				"content-type": "application/json",
			},
			body: JSON.stringify({ roles: ["organization-administrator"] }),
		},
	);
	expect(granted.status).toBe(200);
	const afterGrant = await api(on, member.cookie, "/developerModeOptions");
	expect(await afterGrant.json()).toEqual({
		available: true,
		developerModeEnabled: false,
		developerModePermitted: true,
		prPreviewPermitted: true,
	});
	expect(await canUseDeveloperMode(on, member.cookie)).toBe(true);
});

test("preview overrides are stored and returned by the preview metadata", async () => {
	const overrides = {
		featureFlagOverrides: { flag: { isEnabled: true } },
		endpointOverrides: {},
		previewSettingOverrides: {},
	};
	const put = await api(on, onCookie, "/preview/overrides-v2", "PUT", {
		partialPreviewOverrides: overrides,
	});
	expect(put.status).toBe(200);
	const metadata = await (await api(on, onCookie, "/preview/metadata-v2")).json();
	expect(metadata.previewOverrides.featureFlagOverrides).toEqual({
		flag: { isEnabled: true },
	});
	expect(metadata.sessionIdToPreviewMetadata).toEqual({});
});

const environmentOf = (html: string) => {
	const match = html.match(
		/<meta name="x-workspace-page-environment-data" content="([^"]+)"/,
	);
	if (!match) throw new Error("workspace shell has no page environment");
	return JSON.parse(match[1].replaceAll("&quot;", '"').replaceAll("&amp;", "&"));
};

test("overrides apply to the shell only while developer mode is on", async () => {
	const shell = () =>
		fetch(`${on.origin}/workspace/developer/`, {
			headers: { cookie: onCookie },
		}).then((r) => r.text());
	await api(on, onCookie, "/developerMode", "PUT", { developerModeEnabled: false });
	await api(on, onCookie, "/preview/overrides-v2", "PUT", {
		partialPreviewOverrides: {
			featureFlagOverrides: { "flag-on": { isEnabled: true } },
			endpointOverrides: {
				actionsApi: {
					value: { type: "url", url: "http://localhost:9999/actions/api" },
					isEnabled: true,
				},
			},
			previewSettingOverrides: {
				"my-setting": { jsonContent: '{"a":1}', isEnabled: true },
			},
		},
	});
	const off = environmentOf(await shell());
	expect(off.enabledFeatureFlags).not.toContain("flag-on");
	expect(off.endpoints.actionsApi).not.toBe("http://localhost:9999/actions/api");

	await api(on, onCookie, "/developerMode", "PUT", { developerModeEnabled: true });
	const html = await shell();
	const env = environmentOf(html);
	expect(env.enabledFeatureFlags).toContain("flag-on");
	expect(env.endpoints.actionsApi).toBe("http://localhost:9999/actions/api");
	expect(env.settings["my-setting"]).toEqual({ a: 1 });
	await api(on, onCookie, "/developerMode", "PUT", { developerModeEnabled: false });
});

test("commit previews become sessions that can be activated, listed and cleared", async () => {
	const commitMetadata = {
		commitish: "abcdef1234567890",
		commitTitle: "add widget",
		author: "dev",
		repository: { name: "frontend", url: "https://example.com/frontend" },
		datetime: new Date().toISOString(),
	};
	const put = await api(on, onCookie, "/preview/commit-v3", "PUT", {
		previewManifestV1: { assetConfigurationRoles: [{ type: "role" }] },
		previewManifestV3: { assetConfigurations: [{ type: "application" }] },
		previewMetadata: { commitMetadata },
	});
	expect(put.status).toBe(200);
	const metadata = await (await api(on, onCookie, "/preview/metadata-v2")).json();
	const ids = Object.keys(metadata.sessionIdToPreviewMetadata);
	expect(ids).toHaveLength(1);
	expect(metadata.sessionIdToPreviewMetadata[ids[0]].commitMetadata.commitTitle).toBe(
		"add widget",
	);
	const manifest = await (await api(on, onCookie, `/preview/manifest/${ids[0]}`)).json();
	expect(manifest.assetConfigurationRoles).toEqual([{ type: "role" }]);
	expect(manifest.assetConfigurationsV3).toEqual([{ type: "application" }]);

	await api(on, onCookie, "/developerMode", "PUT", { developerModeEnabled: true });
	const shell = () =>
		fetch(`${on.origin}/workspace/developer/`, {
			headers: { cookie: onCookie },
		}).then((r) => r.text());
	expect(await shell()).toContain(`<meta name="preview-session-id" content="${ids[0]}"`);

	await api(on, onCookie, "/preview/preview-session-id", "PUT", {
		previewSessionId: {
			type: "staticPreviewSessionId",
			staticPreviewSessionId: "NO_ASSET_OVERRIDES",
		},
	});
	expect(await shell()).not.toContain('name="preview-session-id"');
	await api(on, onCookie, "/preview/preview-session-id", "PUT", {
		previewSessionId: { type: "uniquePreviewSessionId", uniquePreviewSessionId: ids[0] },
	});
	expect(await shell()).toContain(`content="${ids[0]}"`);
	await api(on, onCookie, "/developerMode", "PUT", { developerModeEnabled: false });
});

test("localhost previews are stored and reported in the preview metadata", async () => {
	const put = await api(on, onCookie, "/preview/localhost-v3", "PUT", {
		previewManifestV1: { assetConfigurationRoles: [] },
		previewManifestV3: { assetConfigurations: [] },
		metadata: { previewManifestUrl: "https://localhost:9000/m.json", previewManifestHash: "abc" },
	});
	expect(put.status).toBe(200);
	const metadata = await (await api(on, onCookie, "/preview/metadata-v2")).json();
	expect(metadata.localhostPreviewMetadata).toEqual({
		previewManifestUrl: "https://localhost:9000/m.json",
		previewManifestHash: "abc",
	});
});

test("the stack opt-out refuses preview endpoints even for administrators", async () => {
	const off = await startServer("fossantir_test_developer_settings_off", {
		FOSSANTIR_ADMIN_USERNAME: "root",
		FOSSANTIR_ADMIN_PASSWORD: "root password 1",
		FOSSANTIR_DEVELOPER_MODE: "0",
	});
	try {
		const cookie = (await login(off.origin, "root", "root password 1")).cookie;
		expect((await api(off, cookie, "/preview/metadata-v2")).status).toBe(403);
		const options = await (await api(off, cookie, "/developerModeOptions")).json();
		expect(options.developerModePermitted).toBe(false);
		expect(await canUseDeveloperMode(off, cookie)).toBe(false);
	} finally {
		await off.stop();
	}
}, 180_000);
