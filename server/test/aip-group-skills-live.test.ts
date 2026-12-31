import { expect, test } from "bun:test";
import service from "../services/aip-analyst";

const call = async (suffix: string, value: unknown) => {
	const url = new URL(`http://localhost/aip-analyst/api${suffix}`);
	const method = "POST";
	const response = await service.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => value });
	if (!response) throw new Error(`Unhandled ${suffix}`);
	expect(response.ok).toBe(true);
	return response.status === 204 ? undefined : response.json();
};

test("group metadata and reverse skill lookup reflect stored assignments and enrollment", async () => {
	const enrollment = `test-${crypto.randomUUID()}`;
	const root = `/group-skills/${enrollment}`;
	await call(`${root}/groups/skills/set`, { groupSkills: { alpha: ["skill-a", "skill-b"], beta: ["skill-b"] } });
	const list = await call(`${root}/groups/list`, { pageSize: 1 });
	expect(list.values).toEqual([{ groupId: "alpha" }]);
	expect(list.nextPageToken).toBe("1");
	const second = await call(`${root}/groups/list`, { pageSize: 1, pageToken: list.nextPageToken });
	expect(second.values).toEqual([{ groupId: "beta" }]);
	const metadataPath = `/group-skills/${enrollment}/groups/metadata`;
	const metadata = await call(metadataPath, { groupIds: ["alpha", "missing"] });
	expect(metadata.groupMetadata).toEqual({ alpha: { groupId: "alpha", skillCount: 2 } });
	await call(`${root}/groups/skills/set`, { groupSkills: { alpha: ["skill-a"] } });
	expect((await call(metadataPath, { groupIds: ["alpha", "beta"] })).groupMetadata).toEqual({
		alpha: { groupId: "alpha", skillCount: 1 },
		beta: { groupId: "beta", skillCount: 1 },
	});
	expect((await call("/group-skills/another-enrollment/groups/metadata", { groupIds: ["alpha"] })).groupMetadata).toEqual({});
	const reverse = await call(`${root}/skills/groups`, { skillRids: ["skill-a", "skill-b", "none"] });
	expect(reverse.groupsForSkills).toEqual({ "skill-a": ["alpha"], "skill-b": ["beta"], none: [] });
	const isolated = await call("/group-skills/another-enrollment/skills/groups", { skillRids: ["skill-a"] });
	expect(isolated.groupsForSkills["skill-a"]).toEqual([]);
});
