import { expect, test } from "bun:test";
import { fallbackUser, userContext } from "../lib/current-user";
import workspace from "../services/workspace";
import { operationRequest } from "./operation-request";

test("toggleable flags expose per-user overrides and restore defaults after reset", async () => {
	const user = { ...fallbackUser, id: crypto.randomUUID() };
	const read = () => operationRequest(workspace, "/user-settings/get-toggleable-feature-flags");
	await userContext.run(user, async () => {
		const before = await read();
		const flagId = before.find((flag: { name: string }) => flag.name === "websocket-subscriptions").flagId;
		await operationRequest(workspace, "/user-settings/user-feature-flag-setting", "PUT", { flagId, enabled: false });
		const after = await read();
		expect(after).toContainEqual(expect.objectContaining({ flagId, enabled: false, userDefault: true }));
		const other = await userContext.run({ ...user, id: crypto.randomUUID() }, read);
		expect(other).toEqual(before);
		await operationRequest(workspace, "/user-settings/user-feature-flag-settings", "DELETE");
		expect(await read()).toEqual(before);
	});
});
