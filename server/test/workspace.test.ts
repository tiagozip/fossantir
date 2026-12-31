import { expect, test } from "bun:test";
import { kvGet, kvSet, pg } from "../db";
import { org } from "../lib/store";
import { product, setProduct } from "../lib/product-flavor";
import { scopeSettings, save } from "../lib/workspace-settings-store";
import { fallbackUser, userContext } from "../lib/current-user";
import { type Ctx, type Service, dispatch, loadServices } from "../router";
import workspace from "../services/workspace";

const call = async (
	service: Service,
	path: string,
	method = "GET",
	body: unknown = {},
	headers?: HeadersInit,
) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers,
		body: method === "GET" ? undefined : JSON.stringify(body),
	});
	const ctx: Ctx = {
		path,
		url,
		method,
		req,
		body: async () => body,
	};
	const response = await service.handle(ctx);
	expect(response).toBeInstanceOf(Response);
	if (!response) throw new Error(`no response for ${method} ${path}`);
	return response;
};

test("page environment dispatch reflects persisted registry changes and request origin", async () => {
	await loadServices();
	const previous = await kvGet("workspace", "application-metadata");
	const previousProduct = product();
	const url = new URL("https://localhost:7579/workspace/api/pageEnvironmentData-v2");
	const get = async () => {
		const response = await dispatch(new Request(url), url, url.pathname);
		expect(response?.status).toBe(200);
		if (!response) throw new Error("Missing page environment handler");
		return response.json();
	};
	try {
		await kvSet("workspace", "application-metadata", {
			applicationMetadata: [{ id: "environment-test", route: "/workspace/environment-one" }],
		});
		const first = await get();
		expect(first.applicationRoutes["environment-test"]).toBe("/workspace/environment-one");
		expect(first.endpoints.workspaceApi).toBe("https://localhost:7579/workspace/api");
		await kvSet("workspace", "application-metadata", {
			applicationMetadata: [{ id: "environment-test", route: "/workspace/environment-two" }],
		});
		expect((await get()).applicationRoutes["environment-test"]).toBe("/workspace/environment-two");
		await setProduct("gotham");
		expect((await get()).isAthenaEnabled).toBe(true);
		expect((await kvGet<{ product: string }>("product-flavor", "state"))?.product).toBe("gotham");
		await setProduct("foundry");
		expect((await get()).isAthenaEnabled).toBe(false);
	} finally {
		await setProduct(previousProduct);
		await kvSet("workspace", "application-metadata", previous ?? null);
	}
});

test("workspace feature flag and asset endpoints return client-shaped payloads", async () => {
	const flags = await (
		await call(workspace, "/workspace/api/featureFlagV2Info")
	).json();
	expect(flags["8b863935-9b01-4401-84e8-dab125819ae2"].flagId).toBe(
		"8b863935-9b01-4401-84e8-dab125819ae2",
	);

	const enabled = await (
		await call(workspace, "/workspace/api/enabledFeatureFlagV2Info")
	).json();
	expect(Object.keys(enabled)).toContain(
		"8b863935-9b01-4401-84e8-dab125819ae2",
	);

	const evaluated = await (
		await call(workspace, "/workspace/api/evaluatedFeatureFlagInfo")
	).json();
	expect(evaluated["8b863935-9b01-4401-84e8-dab125819ae2"].value).toBe(true);

	expect(
		await (
			await call(workspace, "/workspace/api/configEnabledFeatureFlags")
		).json(),
	).toContain("8b863935-9b01-4401-84e8-dab125819ae2");
	expect(
		(await (await call(workspace, "/workspace/api/installedAssets")).json())
			.installedAssets,
	).toContain("compass");
	expect(
		await (await call(workspace, "/workspace/api/assetRoleInfo")).json(),
	).toEqual({ assetRoleInfo: {}, assetRoles: [] });
});

test("workspace discovery uses the application registry, org policy and user overrides", async () => {
	const previous = await kvGet("workspace", "application-metadata");
	const scoped = scopeSettings(`org:${org.rid}`);
	const previousSettings = { ...scoped };
	const configured = {
		id: "test-viewer",
		assetName: "viewer-plugin",
		assetRoles: ["viewer"],
		route: "/workspace/test-viewer",
		environments: ["ATHENA"],
		lifecycleStatus: "BETA",
	};
	const flagId = "8b863935-9b01-4401-84e8-dab125819ae2";
	const previousDev = process.env.FOSSANTIR_DEVELOPER_MODE;
	try {
		process.env.FOSSANTIR_DEVELOPER_MODE = "1";
		const registry = await (
			await call(workspace, "/workspace/api/ams/metadataV2")
		).json();
		await kvSet("workspace", "application-metadata", {
			applicationMetadata: [...registry.applicationMetadata, configured],
		});
		Object.assign(scoped, {
			APPLICATION_SETTINGS: {
				type: "applicationSettings",
				applicationSettings: [{ applicationId: "test-viewer", enabled: false }],
			},
			AVAILABLE_LOCALES: {
				type: "availableLocales",
				availableLocales: ["en", "fr"],
			},
			FEATURE_FLAGS: {
				type: "featureFlags",
				featureFlags: { [flagId]: false },
			},
		});
		await save();
		await userContext.run(
			{ ...fallbackUser, id: crypto.randomUUID() },
			async () => {
				const get = async (path: string) =>
					(await call(workspace, path)).json();
				expect(await get("/workspace/api/athenaEnabled")).toBe(true);
				expect(
					await get("/workspace/api/userHasAccessToAthenaApplications"),
				).toEqual({ userHasAccessToAthenaApplications: false });
				expect(
					await get("/workspace/api/disabled-application-routes"),
				).toContain("/test-viewer");
				expect(
					await get("/workspace/api/enabled-application-names"),
				).not.toContain("test-viewer");
				expect(
					(await get("/workspace/api/installedAssets")).installedAssets,
				).toContain("viewer-plugin");
				expect(
					(await get("/workspace/api/assetRoleInfo")).assetRoleInfo[
						"viewer-plugin"
					],
				).toEqual(["viewer"]);
				expect(
					(await get("/workspace/api/lifecycleStatusByApplication"))
						.lifecycleStatusByApplication["test-viewer"],
				).toBe("BETA");
				expect(await get("/workspace/api/getAvailableLocales")).toEqual([
					"en",
					"fr",
				]);
				expect(
					await (
						await call(
							workspace,
							"/workspace/api/getPageLocale",
							"GET",
							{},
							{ "accept-language": "en;q=0.2,fr-CA" },
						)
					).json(),
				).toBe("fr");
				expect(
					await get("/workspace/api/configEnabledFeatureFlags"),
				).not.toContain(flagId);
				expect(
					(await get("/workspace/api/featureFlagV2Info"))[flagId].enabled,
				).toBe(false);
				expect(
					(await get("/workspace/api/enabledFeatureFlagV2Info"))[flagId],
				).toBeUndefined();
				await call(
					workspace,
					"/workspace/api/user-settings/user-feature-flag-setting",
					"PUT",
					{ flagId, enabled: true },
				);
				expect(
					(await get("/workspace/api/evaluatedFeatureFlagInfo"))[flagId].value,
				).toBe(true);
				expect(
					(
						await (
							await call(workspace, "/workspace/api/developerMode", "PUT", {
								developerModeEnabled: true,
							})
						).json()
					).developerModeEnabled,
				).toBe(true);
				expect(
					(await get("/workspace/api/developerModeOptions"))
						.developerModeEnabled,
				).toBe(true);
				expect(
					await get("/workspace/api/pageEnvironmentData-v2"),
				).toMatchObject({
					applicationRoutes: { "test-viewer": "/workspace/test-viewer" },
					isDeveloperModeEnabled: true,
					availableLocales: ["en", "fr"],
					endpoints: { workspaceApi: "http://localhost/workspace/api" },
				});
				const page = await get("/workspace/api/pageEnvironmentData-v2");
				expect(page.enabledFeatureFlags).toContain(flagId);
				expect(page.disabledApplicationRoutes).toContain("/test-viewer");
				scoped.APPLICATION_SETTINGS.applicationSettings = [];
				await save();
				expect(
					await get("/workspace/api/userHasAccessToAthenaApplications"),
				).toEqual({ userHasAccessToAthenaApplications: true });
				expect(await get("/workspace/api/enabled-application-names")).toContain(
					"test-viewer",
				);
			},
		);
	} finally {
		if (previousDev === undefined) delete process.env.FOSSANTIR_DEVELOPER_MODE;
		else process.env.FOSSANTIR_DEVELOPER_MODE = previousDev;
		for (const key of [
			"APPLICATION_SETTINGS",
			"FEATURE_FLAGS",
			"AVAILABLE_LOCALES",
		])
			delete scoped[key];
		Object.assign(scoped, previousSettings);
		await save();
		if (previous === undefined) {
			await pg`delete from kv where namespace = 'workspace' and key = 'application-metadata'`;
		} else {
			await kvSet("workspace", "application-metadata", previous);
		}
	}
});

test("workspace user settings mutations persist in the process store", async () => {
	const track = await (
		await call(
			workspace,
			"/workspace/api/user-settings/user-track-setting",
			"PUT",
			{ userFacingTrack: "BETA" },
		)
	).json();
	expect(track).toMatchObject({
		currentUserFacingTrack: "BETA",
		configuredUserFacingTrack: "BETA",
	});

	const flag = await (
		await call(
			workspace,
			"/workspace/api/user-settings/user-feature-flag-setting",
			"PUT",
			{ flagId: "flag-a", enabled: true },
		)
	).json();
	expect(flag.featureFlagSettings["flag-a"]).toBe(true);

	const cleared = await (
		await call(
			workspace,
			"/workspace/api/user-settings/user-feature-flag-settings",
			"DELETE",
		)
	).json();
	expect(cleared).toEqual({ featureFlagSettings: {} });

	const fallback = await (
		await call(workspace, "/workspace/api/user-settings/unknown", "GET")
	).json();
	expect(fallback.settings.userFacingTrack).toBe("BETA");
});

test("workspace developer mode and user configuration payloads include consumed fields", async () => {
	const developerMode = await (
		await call(workspace, "/workspace/api/developerModeOptions")
	).json();
	expect(developerMode).toMatchObject({
		available: false,
		developerModeEnabled: false,
		developerModePermitted: false,
		prPreviewPermitted: false,
	});

	const saved = await (
		await call(workspace, "/workspace/api/userConfigurationSettings", "PUT", {
			landingPage: "compass",
		})
	).json();
	expect(saved.settings.landingPage).toBe("compass");
	expect(typeof saved.userId).toBe("string");
});

test("workspace captured metadata, commands and lifecycle handlers match captured envelopes", async () => {
	const metadata = await (
		await call(workspace, "/workspace/api/ams/metadataV2")
	).json();
	expect(Array.isArray(metadata.applicationMetadata)).toBe(true);
	expect(metadata.applicationMetadata[0]).toHaveProperty("id");

	const commands = await (
		await call(workspace, "/workspace/api/commands/load")
	).json();
	expect(Array.isArray(commands.config)).toBe(true);
	expect(commands.config[0]).toHaveProperty("applicationId");

	const firstCommand = commands.config[0].commands[0].commandId.identifier;
	const filtered = await (
		await call(workspace, "/workspace/api/commands/load/id", "PUT", [
			{ identifier: firstCommand },
		])
	).json();
	expect(filtered.config[0].commands).toHaveLength(1);
	expect(filtered.config[0].commands[0].commandId.identifier).toBe(
		firstCommand,
	);

	const lifecycle = await (
		await call(workspace, "/workspace/api/lifecycleStatusByApplication")
	).json();
	expect(lifecycle.lifecycleStatusByApplication.compass).toBe("MANDATORY");
	expect(
		await (
			await call(workspace, "/workspace/api/userHasAccessToAthenaApplications")
		).json(),
	).toEqual({ userHasAccessToAthenaApplications: false });
});
