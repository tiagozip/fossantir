import { expect, test } from "bun:test";
import { fallbackUser, userContext } from "../lib/current-user";
import workspace from "../services/workspace";
import { operationRequest } from "./operation-request";

test("user configuration settings stay isolated per user", async () => {
	const alice = { ...fallbackUser, id: crypto.randomUUID() };
	const bob = { ...fallbackUser, id: crypto.randomUUID() };
	await userContext.run(alice, () =>
		operationRequest(workspace, "/userConfigurationSettings", "PUT", {
			landingPage: "alice-secret-dashboard",
		}),
	);
	const bobView = await userContext.run(bob, () =>
		operationRequest(workspace, "/userConfigurationSettings", "GET"),
	);
	expect(bobView.settings.landingPage).toBeUndefined();
	await userContext.run(bob, () =>
		operationRequest(workspace, "/userConfigurationSettings", "PUT", {
			landingPage: "bob-dashboard",
		}),
	);
	const aliceView = await userContext.run(alice, () =>
		operationRequest(workspace, "/userConfigurationSettings", "GET"),
	);
	expect(aliceView.settings.landingPage).toBe("alice-secret-dashboard");
});
