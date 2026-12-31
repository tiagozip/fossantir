import { expect, test } from "bun:test";
import { org } from "../lib/store";
import workspace from "../services/workspace";
import settings from "../services/workspace-settings";
import { operationRequest } from "./operation-request";

test("metadata and commands respect persisted application settings and local routes", async () => {
	const set = (value: unknown) => operationRequest(settings, `/organizations/${org.rid}/setting-v2`, "PUT", { type: "applicationSettings", applicationSettings: value });
	await set([]);
	const initial = await operationRequest(workspace, "/ams/metadataV2?domain=localhost:7606");
	expect(initial.applicationMetadata.find((app: { id: { appId: string } }) => app.id.appId === "compass").route).toBe("http://localhost:7606/workspace/compass");
	const commands = await operationRequest(workspace, "/commands/load");
	expect(commands.config.some((entry: { applicationId: { appId: string } }) => entry.applicationId.appId === "vertex")).toBe(true);
	const commandId = commands.config[0].commands[0].commandId;
	const selected = await operationRequest(workspace, "/commands/load/id", "PUT", [commandId]);
	expect(selected.config.flatMap((entry: { commands: unknown[] }) => entry.commands)).toHaveLength(1);
	expect((await operationRequest(workspace, "/commands/load/id", "PUT", [])).config).toEqual([]);
	await set([{ applicationId: "vertex", enabled: false }, { applicationId: "compass", enabled: false }]);
	const after = await operationRequest(workspace, "/ams/metadataV2");
	expect(after.applicationMetadata.some((app: { id: { appId: string } }) => ["vertex", "compass"].includes(app.id.appId))).toBe(false);
	const legacy = await operationRequest(workspace, "/workspace/api/metadata");
	expect(legacy).toEqual(after.applicationMetadata);
	const restricted = await operationRequest(workspace, "/commands/load");
	expect(restricted.config.some((entry: { applicationId: { appId: string } }) => entry.applicationId.appId === "vertex")).toBe(false);
	expect((await operationRequest(workspace, "/commands/load/id", "PUT", [commandId])).config).toEqual([]);
	await set([]);
});
