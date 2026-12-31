import { expect, test } from "bun:test";
import { pg } from "../db";
import stemma from "../services/stemma";

const call = async (path: string, method = "GET", data?: unknown) => {
	const url = new URL(`http://localhost${stemma.prefix}${path}`);
	const req = new Request(url, { method, body: data === undefined ? undefined : JSON.stringify(data) });
	const response = await stemma.handle({ req, url, path: url.pathname, method, body: async () => data });
	if (!response) throw new Error(`Unhandled ${path}`);
	return response;
};

test("repository settings persist all supported toggles and reject invalid input", async () => {
	const repo = await (await call("/repos", "POST", { name: `settings-${crypto.randomUUID()}` })).json();
	const fields = [
		[`/repos/${repo.rid}/settings/datasetDisplayMode`, "datasetDisplayMode", "RID"],
		[`/repos/${repo.rid}/settings/deleteBranchWhenMergedByDefault`, "deleteBranchWhenMergedByDefault", true],
		[`/repos/${repo.rid}/settings/requireCommitMessage`, "requireCommitMessage", true],
		[`/repos/${repo.rid}/settings/setAllowBetaOsdkTemplateGenerators`, "allowBetaOsdkTemplateGenerators", true],
		[`/repos/${repo.rid}/settings/setDisplayValidateMarketplaceBlockVersionButton`, "displayValidateMarketplaceBlockVersionButton", true],
		[`/repos/${repo.rid}/settings/setMergeWhenReadyByDefault`, "mergeWhenReadyByDefault", true],
		[`/repos/${repo.rid}/settings/setTagOnlyProtectedBranches`, "tagOnlyProtectedBranches", true],
		[`/repos/${repo.rid}/settings/upgradePrAutoMergeEnabled`, "upgradePrAutoMergeEnabled", true],
	] as const;
	for (const [path, field, value] of fields) {
		expect((await call(path, "POST", value)).status).toBe(204);
		expect(await (await call(`/repos/${repo.rid}/settings`)).json()).toHaveProperty(field, value);
		const rows = await pg`select settings from code_repo_meta where repo_rid = ${repo.rid}`;
		expect(rows[0].settings[field]).toBe(value);
	}
	expect((await call(`/repos/${repo.rid}/settings/datasetDisplayMode`, "POST", "invalid")).status).toBe(400);
	expect((await call(`/repos/${repo.rid}/settings/setMergeWhenReadyByDefault`, "POST", false)).status).toBe(204);
	expect(await (await call(`/repos/${repo.rid}/settings`)).json()).toHaveProperty("mergeWhenReadyByDefault", false);
	await call(`/repos/${repo.rid}`, "DELETE");
});
