import { expect, test } from "bun:test";
import { AccessDeniedError, checkRequest } from "../lib/access";
import { userContext } from "../lib/current-user";
import service from "../services/aip-agents";
import { createGlobalBranch } from "../services/branches";

const call = async (method: string, suffix: string, value: unknown = {}) => {
	const url = new URL(`http://localhost/aip-agents/api${suffix}`);
	const response = await service.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => value });
	if (!response) throw new Error(`Unhandled ${suffix}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("v2 skills save, rebase and both histories read saved content", async () => {
	const { skill } = await call("POST", "/skills/create", { skillContent: { name: "Live skill", skillText: "initial" } });
	const saved = await call("POST", `/skills/${skill.rid}/v2/save`, { updatedSkillContent: { skillText: "saved" } });
	expect(JSON.stringify(saved)).toContain("saved");
	const rebased = await call("POST", `/skills/${skill.rid}/v2/rebase`, { updatedSkillContent: { skillText: "rebased" } });
	expect(JSON.stringify(rebased)).toContain("rebased");
	const latest = await call("PUT", `/skills/${skill.rid}/v2/latest`);
	expect(latest).toEqual(rebased);
	for (const suffix of [`/skills/${skill.rid}/v2/version-history`, `/skills/${skill.rid}/version-history`]) {
		const history = await call("PUT", suffix);
		expect(history.versions).toHaveLength(3);
		expect(JSON.stringify(history.versions[0])).toContain("rebased");
		expect(JSON.stringify(history.versions[2])).toContain("initial");
	}
});

test("skill version history names each author, pages through pageToken and refuses edits without access", async () => {
	const as = <T>(id: string, isAdmin: boolean, run: () => Promise<T>) =>
		userContext.run({ id, username: id, displayName: id, email: `${id}@example.com`, isAdmin }, run);
	const [first, second, outsider] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
	const { skill } = await as(first, true, () => call("POST", "/skills/create", { skillContent: { name: "Paged skill", skillText: "one" } }));
	const save = (skillText: string) => call("POST", `/skills/${skill.rid}/v2/save`, { updatedSkillContent: { skillText } });
	await as(second, true, () => save("two"));
	const history = (input: unknown) => call("PUT", `/skills/${skill.rid}/v2/version-history`, input);
	const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	try {
		await expect(as(outsider, false, () => save("stolen"))).rejects.toThrow(AccessDeniedError);
		const url = new URL(`http://localhost/aip-agents/api/skills/${skill.rid}/v2/version-history`);
		const { refused } = await as(outsider, false, () => checkRequest(new Request(url, { method: "PUT" }), url, url.pathname));
		expect([403, 404]).toContain(refused?.status ?? 200);
	} finally {
		if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
		else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
	}
	const newest = await history({ pageSize: 1 });
	expect(newest.versions).toEqual([expect.objectContaining({ version: "0.2", createdBy: second })]);
	const oldest = await history({ pageSize: 1, pageToken: newest.pageToken });
	expect(oldest.versions).toEqual([expect.objectContaining({ version: "0.1", createdBy: first })]);
	expect(oldest.pageToken).toBeNull();
});

test("a skill branch merges into the default branch, and conflicting fields need a resolution", async () => {
	const attempt = async (suffix: string, value: unknown) => {
		const url = new URL(`http://localhost/aip-agents/api${suffix}`);
		const response = await service.handle({ req: new Request(url, { method: "POST" }), url, path: url.pathname, method: "POST", body: async () => value });
		return { status: response?.status, value: await response?.json() };
	};
	const { rid: branchRid } = await createGlobalBranch({ name: `skill-${crypto.randomUUID().slice(0, 8)}`, description: "", namespaceRid: "", ontologyRid: "", createdBy: "me" });
	const branch = { type: "nonDefaultBranch", nonDefaultBranch: { branchRid } };
	const { skill } = await call("POST", "/skills/create", { skillContent: { name: "Merged skill", whenToUse: "always", skillText: "one" } });
	const path = `/skills/${skill.rid}/v2`;
	expect(await attempt(`${path}/merge`, { branch })).toMatchObject({ status: 404, value: { errorName: "AipAgents:SkillNotOnBranch" } });
	expect((await attempt(`${path}/merge`, {})).status).toBe(400);

	await call("POST", `${path}/save`, { branch, updatedSkillContent: { skillText: "two" } });
	await call("POST", `${path}/save`, { updatedSkillContent: { whenToUse: "sometimes" } });
	const merged = await call("POST", `${path}/merge`, { branch });
	expect(merged.skill.content).toEqual({ name: "Merged skill", whenToUse: "sometimes", skillText: "two" });
	expect(await call("PUT", `${path}/latest`)).toEqual(merged);
	expect((await call("PUT", `${path}/version-history`)).versions.map((entry: { version: string }) => entry.version)).toEqual(["0.4", "0.3", "0.1"]);
	expect((await attempt(`${path}/merge`, { branch })).status).toBe(404);

	await call("POST", `${path}/save`, { branch, updatedSkillContent: { skillText: "branch" } });
	await call("POST", `${path}/save`, { updatedSkillContent: { skillText: "main" } });
	expect(await attempt(`${path}/merge`, { branch })).toMatchObject({ status: 409, value: { errorName: "AipAgents:ConcurrentSkillModification" } });
	expect((await call("PUT", `${path}/latest`)).skill.content.skillText).toBe("main");
	expect((await attempt(`${path}/merge`, { branch, expectedLatestSavedVersion: "0.1", updatedSkillContent: { skillText: "both" } })).status).toBe(409);
	expect((await call("POST", `${path}/merge`, { branch, updatedSkillContent: { skillText: "both" } })).skill.content.skillText).toBe("both");
});
