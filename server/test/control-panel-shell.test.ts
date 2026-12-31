import { expect, test } from "bun:test";

const shellEnvironment = async () => {
	const html = await Bun.file(
		new URL("../shells/control-panel.html", import.meta.url),
	).text();
	const meta = html.match(
		/name="x-workspace-page-environment-data" content="([^"]*)"/,
	);
	const decoded = (meta?.[1] ?? "").replaceAll("&quot;", '"').replaceAll("&amp;", "&");
	return JSON.parse(decoded);
};

test("shell environment names the services the extension definitions import", async () => {
	const environment = await shellEnvironment();
	expect(environment.endpoints["chat-bridge"]).toContain("/chat-bridge/api");
	expect(environment.endpoints.artifactsServiceApi).toContain("/artifacts/api");
});

test("shell binds ummApi to the control-panel service", async () => {
	const environment = await shellEnvironment();
	expect(environment.endpoints.ummApi).toEndWith("/control-panel/api");
});

test("every service named by a control panel extension has an endpoint", async () => {
	const environment = await shellEnvironment();
	const required = [
		"ummApi",
		"multipassApi",
		"marketplaceApi",
		"compassApi",
		"gatekeeperApi",
	];
	for (const name of required)
		expect(typeof environment.endpoints[name]).toBe("string");
});
