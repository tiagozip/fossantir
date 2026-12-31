import { expect, test } from "bun:test";
import { fallbackUser, userContext } from "../lib/current-user";
import { applyDeveloperMode } from "../lib/developer-mode";
import workspace from "../services/workspace";
import { operationRequest } from "./operation-request";

test("preview sessions store manifests, activation and overrides per user", async () => {
	const previous = process.env.FOSSANTIR_DEVELOPER_MODE;
	process.env.FOSSANTIR_DEVELOPER_MODE = "1";
	const call = (path: string, method = "GET", input?: unknown) => operationRequest(workspace, path, method, input);
	const user = { ...fallbackUser, id: crypto.randomUUID() };
	try {
		await userContext.run(user, async () => {
			await call("/developerMode", "PUT", { developerModeEnabled: true });
			await call("/preview/commit-v3", "PUT", { previewManifestV3: { assetConfigurations: [{ name: "commit app" }] }, previewMetadata: { commitMetadata: { commitish: "abc" } } });
			const metadata = await call("/preview/metadata-v2");
			const [id] = Object.keys(metadata.sessionIdToPreviewMetadata);
			expect(metadata.sessionIdToPreviewMetadata[id]).toEqual({ commitMetadata: { commitish: "abc" } });
			await call("/preview/localhost-v3", "PUT", { previewManifestV3: { assetConfigurations: [{ name: "local app" }] }, metadata: { previewManifestUrl: "https://localhost:9000/manifest.json", previewManifestHash: "local" } });
			const overrides = { flag: { isEnabled: true } };
			await call("/preview/overrides-v2", "PUT", { partialPreviewOverrides: { featureFlagOverrides: overrides } });
			expect(await call("/preview/manifest/LOCALHOST")).toMatchObject({ assetConfigurationsV3: [{ name: "local app" }], previewOverrides: { featureFlagOverrides: overrides } });
			expect(await call(`/preview/manifest/${id}`)).toMatchObject({ assetConfigurationsV3: [{ name: "commit app" }] });
			expect(await call("/preview/metadata-v2")).toMatchObject({ localhostPreviewMetadata: { previewManifestHash: "local" } });
			const shell = () => applyDeveloperMode("<html><head></head></html>");
			expect(await shell()).toContain('content="LOCALHOST"');
			await call("/preview/preview-session-id", "PUT", { previewSessionId: { type: "uniquePreviewSessionId", uniquePreviewSessionId: id } });
			expect(await shell()).toContain(`content="${id}"`);
			const other = await userContext.run({ ...user, id: crypto.randomUUID() }, () => call("/preview/metadata-v2"));
			expect(other.sessionIdToPreviewMetadata).toEqual({});
		});
	} finally {
		if (previous === undefined) delete process.env.FOSSANTIR_DEVELOPER_MODE;
		else process.env.FOSSANTIR_DEVELOPER_MODE = previous;
	}
});
