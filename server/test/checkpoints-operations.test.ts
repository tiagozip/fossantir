import { expect, test } from "bun:test";
import { kvGet, kvSet, pg } from "../db";
import { createOrganization, deleteOrganization, setOrganizationMembers } from "../lib/access";
import { fallbackUser, userContext } from "../lib/current-user";
import checkpoints from "../services/checkpoints";

const call = async (path: string, method = "GET", data?: unknown) => {
	const url = new URL(`http://localhost/checkpoints/api${path}`);
	const response = await checkpoints.handle({ url, path: url.pathname, method, req: new Request(url, { method }), body: async () => data });
	if (!response) throw new Error(path);
	expect(response.status).toBe(200);
	return response.json();
};

test("checkpoint specs include locally configured types in both versions", async () => {
	const checkpointType = `LOCAL_EXPORT_${crypto.randomUUID()}`;
	const { config } = await call("/checkpoints/configuration/createConfigV3", "POST", { checkpointType });
	try {
		for (const path of ["/checkpoints/typeSpecs/getAllTypeSpecs", "/checkpoints/typeSpecs/getAllTypeSpecsV2"]) {
			const specs = await call(path);
			expect(specs.types[checkpointType].category.functionality).toEqual(["DOWNLOAD"]);
			expect(specs.types[checkpointType].compatibleScopes).toContain("RESOURCE_SCOPED");
		}
	} finally {
		await pg`delete from checkpoint_configs where rid = ${config.configRid}`;
	}
});

test("legacy edit persists config classifications and classifications filter requested configs", async () => {
	const { config } = await call("/checkpoints/configuration/createConfigV3", "POST", { checkpointType: "COMPASS_EXPORT" });
	try {
		await call("/checkpoints/configuration/editConfig", "POST", { configRid: config.configRid, config: { promptLanguage: { checkpointTitle: "Review export" }, classifications: ["ri.marking.main.classification.internal"] } });
		const stored = await call("/checkpoints/configuration/getConfigByRid", "POST", { configRid: config.configRid });
		expect(stored.checkpointConfig.promptLanguage.checkpointTitle).toBe("Review export");
		const classified = await call("/checkpoints/configuration/getConfigClassifications", "POST", { configs: [config.configRid] });
		expect(classified.classifications[config.configRid]).toEqual(["ri.marking.main.classification.internal"]);
		expect((await call("/checkpoints/configuration/getConfigClassifications", "POST", { configs: [] })).classifications).toEqual({});
	} finally {
		await pg`delete from checkpoint_configs where rid = ${config.configRid}`;
	}
});

test("indexed record TTL reads durable settings", async () => {
	const previous = await kvGet("checkpoints", "settings");
	try {
		await kvSet("checkpoints", "settings", { recordTtlSeconds: 120 });
		expect(await call("/checkpoints/getIndexedRecordsTtl")).toBe("PT120S");
		await kvSet("checkpoints", "settings", { recordTtlSeconds: 240 });
		expect(await call("/checkpoints/getIndexedRecordsTtl")).toBe("PT240S");
	} finally {
		if (previous) await kvSet("checkpoints", "settings", previous);
		else await pg`delete from kv where namespace = 'checkpoints' and key = 'settings'`;
	}
});

test("reviewable organizations reflect organization membership", async () => {
	const organization = createOrganization(`Checkpoint review ${crypto.randomUUID()}`);
	try {
		await userContext.run({ ...fallbackUser, isAdmin: false }, async () => {
			expect((await call("/checkpoints/getReviewableOrgs")).organizationRids).not.toContain(organization.rid);
			setOrganizationMembers(organization.rid, [fallbackUser.id]);
			expect((await call("/checkpoints/getReviewableOrgs")).organizationRids).toContain(organization.rid);
		});
	} finally {
		deleteOrganization(organization.rid);
	}
});

test("the edit dialog names the config with currentCheckpointConfigRid", async () => {
	const { config } = await call("/checkpoints/configuration/createConfigV3", "POST", { checkpointType: "COMPASS_EXPORT", name: "before" });
	try {
		await call("/checkpoints/configuration/editConfigV2", "POST", { currentCheckpointConfigRid: config.configRid, name: "after", matchers: [], exemptionMatchers: [] });
		const { checkpointConfig } = await call("/checkpoints/configuration/getConfigByRidV2", "POST", { rid: config.configRid });
		expect(checkpointConfig).toMatchObject({ configRid: config.configRid, name: "after", checkpointType: "COMPASS_EXPORT" });
		expect(checkpointConfig.currentCheckpointConfigRid).toBeUndefined();
	} finally {
		await pg`delete from checkpoint_configs where rid = ${config.configRid}`;
	}
});
