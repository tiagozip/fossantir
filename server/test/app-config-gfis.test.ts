import { expect, test } from "bun:test";
import { fallbackUser, userContext } from "../lib/current-user";
import { org } from "../lib/store";
import type { Service } from "../router";
import artifacts from "../services/artifacts";
import {
	appConfigArtifacts,
	appConfigChat,
	appConfigChatBridge,
	appConfigCerberus,
	appConfigCosmos,
	appConfigGaia,
	appConfigMaverick,
	appConfigPolis,
	appConfigTiles2,
	appConfigVideo,
	gfis,
} from "../services/gfis";

const call = async (
	service: Service,
	path: string,
	method: string,
	body: unknown = {},
) => {
	const url = new URL(path, "http://localhost:6260");
	const response = await service.handle({
		url,
		path,
		method,
		req: new Request(url, { method }),
		body: async () => body,
	});
	return response;
};

const base = (prefix: string, config: string) =>
	`${prefix}/application/configs/custom/${config}`;

const organization = { type: "organization", organization: org.rid };
const namespace = { type: "namespace", namespace: "ri.compass.main.folder.0" };

const mounts: [Service, string, string, string][] = [
	[gfis, "/gfis/api", "browser-app-config", "NAMESPACE"],
	[gfis, "/gfis/api", "appconfig-browser-config", "ORGANIZATION"],
	[gfis, "/gfis/api", "gotham-tagging-config", "ORGANIZATION"],
	[gfis, "/gfis/api", "gotham-appbar-config", "ORGANIZATION"],
	[gfis, "/gfis/api", "appconfig-scoped-titanium-config", "ORGANIZATION"],
	[appConfigArtifacts, "/artifacts/api", "appconfig-artifacts-fe-config", "NAMESPACE"],
	[appConfigChat, "/chat/api", "appconfig-chat-config", "NAMESPACE"],
	[appConfigChatBridge, "/chat-bridge/api", "appconfig-chat-bridge-config", "NAMESPACE"],
	[appConfigCerberus, "/cerberus/api", "appconfig-cerberus-mt-config", "NAMESPACE"],
	[appConfigCosmos, "/cosmos/api", "appconfig-cosmos-config", "NAMESPACE"],
	[appConfigGaia, "/gaia/api", "appconfig-gaia-mt-config", "NAMESPACE"],
	[appConfigGaia, "/gaia/api", "appconfig-threedlandingapp-config", "ORGANIZATION"],
	[appConfigMaverick, "/maverick/api", "appconfig-maverick-mt-config", "ORGANIZATION"],
	[appConfigPolis, "/polis/api", "appconfig-polis-config", "ORGANIZATION"],
	[appConfigTiles2, "/tiles2/api", "appconfig-tiles2-mt-config", "NAMESPACE"],
	[appConfigVideo, "/video-api/api", "video-app-config", "NAMESPACE"],
];

test("every extension config reports its scope on its own service prefix", async () => {
	for (const [service, prefix, config, scope] of mounts) {
		const response = await call(
			service,
			`${base(prefix, config)}/type/schema/scope`,
			"GET",
		);
		expect(await response?.json()).toBe(scope);
	}
});

test("documents load empty with write permission, then write, history and conflicts", async () => {
	const config = "gotham-tagging-config";
	const path = base("/gfis/api", config);
	const documentId = "ri.gotham..tagging.config";
	const loaded = await (
		await call(gfis, `${path}/document/load`, "PUT", {
			documentId,
			scope: organization,
		})
	)?.json();
	expect(loaded.content).toBeUndefined();
	expect(loaded.metadata.permissions).toContain("WRITE");
	expect(loaded.metadata.locator.documentId).toBe(documentId);

	const first = await (
		await call(gfis, `${path}/write`, "PUT", {
			intent: { type: "createDocument", createDocument: documentId },
			scope: organization,
			writePayload: { content: { a: 1 }, metadata: { message: "first" } },
		})
	)?.json();
	expect(first.history.version).toBe(1);

	const stale = await call(gfis, `${path}/write`, "PUT", {
		intent: { type: "updateDocument", updateDocument: documentId },
		scope: organization,
		writePayload: {
			content: { a: 2 },
			metadata: { message: "stale", ifLatestVersion: 7 },
		},
	});
	expect(stale?.status).toBe(409);
	expect((await stale?.json()).errorName).toBe("ApplicationConfig:VersionMismatch");

	const second = await (
		await call(gfis, `${path}/write`, "PUT", {
			intent: { type: "updateDocument", updateDocument: documentId },
			scope: organization,
			writePayload: {
				content: { a: 2 },
				metadata: { message: "second", ifLatestVersion: 1 },
			},
		})
	)?.json();
	expect(second.history.version).toBe(2);

	const latest = await (
		await call(gfis, `${path}/document/load`, "PUT", {
			documentId,
			scope: organization,
		})
	)?.json();
	expect(latest.content).toEqual({ a: 2 });
	expect(latest.metadata.locator.version).toBe(2);

	const old = await (
		await call(gfis, `${path}/document/load`, "PUT", {
			documentId,
			scope: organization,
			version: 1,
		})
	)?.json();
	expect(old.content).toEqual({ a: 1 });

	const missing = await call(gfis, `${path}/document/load`, "PUT", {
		documentId,
		scope: organization,
		version: 9,
	});
	expect(missing?.status).toBe(404);
	expect((await missing?.json()).errorName).toBe(
		"ApplicationConfig:DocumentNotFound",
	);

	const pageOne = await (
		await call(gfis, `${path}/document/history`, "PUT", {
			documentId,
			scope: organization,
			pageSize: 1,
		})
	)?.json();
	expect(pageOne.history.map((item: { history: { version: number } }) => item.history.version)).toEqual([2]);
	expect(pageOne.pagingToken).toBeDefined();
	const pageTwo = await (
		await call(gfis, `${path}/document/history`, "PUT", {
			documentId,
			scope: organization,
			pageSize: 1,
			startingAfterVersion: 2,
		})
	)?.json();
	expect(pageTwo.history[0].history.message).toBe("first");
	expect(pageTwo.pagingToken).toBeUndefined();

	const listed = await (
		await call(gfis, `${path}/document`, "PUT", { scope: organization })
	)?.json();
	expect(listed.documents[0].locator.documentId).toBe(documentId);
	expect(listed.documents[0].permissions).toContain("WRITE");
});

test("scopes keep their own revisions", async () => {
	const path = base("/video-api/api", "video-app-config");
	const documentId = "ri.video..app.config";
	await call(appConfigVideo, `${path}/write`, "PUT", {
		intent: { type: "createDocument", createDocument: documentId },
		scope: namespace,
		writePayload: { content: { v: true }, metadata: {} },
	});
	const other = await (
		await call(appConfigVideo, `${path}/document/load`, "PUT", {
			documentId,
			scope: { type: "namespace", namespace: "ri.compass.main.folder.other" },
		})
	)?.json();
	expect(other.content).toBeUndefined();
	const same = await (
		await call(appConfigVideo, `${path}/document/load`, "PUT", {
			documentId,
			scope: namespace,
		})
	)?.json();
	expect(same.content).toEqual({ v: true });
});

test("non admins can read but not write", async () => {
	const path = base("/polis/api", "appconfig-polis-config");
	const documentId = "ri.appconfig..polis.config";
	await userContext.run({ ...fallbackUser, isAdmin: false }, async () => {
		const loaded = await (
			await call(appConfigPolis, `${path}/document/load`, "PUT", {
				documentId,
				scope: organization,
			})
		)?.json();
		expect(loaded.metadata.permissions).toEqual(["READ"]);
		const denied = await call(appConfigPolis, `${path}/write`, "PUT", {
			intent: { type: "createDocument", createDocument: documentId },
			scope: organization,
			writePayload: { content: {}, metadata: {} },
		});
		expect(denied?.status).toBe(403);
	});
});

test("artifact lookups used by the extensions answer empty", async () => {
	const search = await call(artifacts, "/artifacts/api/artifact/search", "PUT", {});
	expect(await search?.json()).toEqual({ artifacts: [] });
	const many = await call(artifacts, "/artifacts/api/artifact/load_many", "PUT", {
		ids: [],
	});
	expect(await many?.json()).toEqual({ artifacts: {} });
});
