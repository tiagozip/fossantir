import { expect, test } from "bun:test";
import { fallbackUser, userContext } from "../lib/current-user";
import { conjureRequest } from "./helpers/conjure-request";

const owner = { ...fallbackUser, id: `checks-owner-${crypto.randomUUID()}`, isAdmin: false, roles: [] };
const intruder = { ...owner, id: `checks-intruder-${crypto.randomUUID()}` };

test("code check definitions cannot be replaced by another user", async () => {
	const versionId = crypto.randomUUID();
	const original = { versionId, checks: [{ name: "nonempty" }] };
	await userContext.run(owner, async () => {
		expect((await conjureRequest("POST", "/data-health/api/code-checks", original)).status).toBe(200);
	});
	await userContext.run(intruder, async () => {
		const replaced = await conjureRequest("POST", "/data-health/api/code-checks", { versionId, checks: [] });
		expect(replaced.status).toBe(403);
	});
	expect(await (await conjureRequest("GET", `/data-health/api/code-checks/${versionId}`)).json()).toEqual(original);
	await userContext.run(owner, async () => {
		const updated = await conjureRequest("POST", "/data-health/api/code-checks", { versionId, checks: [{ name: "positive" }] });
		expect(updated.status).toBe(200);
	});
	expect((await (await conjureRequest("GET", `/data-health/api/code-checks/${versionId}`)).json()).checks).toEqual([{ name: "positive" }]);
});
