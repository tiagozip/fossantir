import { expect, test } from "bun:test";
import { state } from "../lib/compass-state";
import { fallbackUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import service from "../services/foundryml-acls";

const base = "/foundry-ml/api";
const call = async (method: string, path: string, payload: unknown = {}) => {
	const url = new URL(`http://localhost${base}${path}`);
	return (await service.handle({
		req: new Request(url, { method }), url, path: url.pathname, method,
		body: async () => payload,
	})) as Response;
};

test("all ML ACL operations resolve resource roles instead of granting unknown resources", async () => {
	const rid = `ri.compass.main.resource.${crypto.randomUUID()}`;
	const user = { ...fallbackUser, id: "acl-reader", isAdmin: false, roles: [] };
	resources.push({ rid, name: "ML resource", type: "modeling-objective", parent: null, createdBy: "someone-else", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
	state.roleGrants[rid] = [{ principal: { type: "USER", id: user.id }, role: "compass:view" }];
	try {
		await userContext.run(user, async () => {
			for (const path of [
				`/acls/compassResource/${rid}`, `/acls/enrollment/${rid}`, `/acls/inputDataset/${rid}`,
				`/acls/modelAsset/${rid}`, `/acls/modelEvaluator/${rid}`, `/acls/modelGraph/${rid}`,
				`/acls/modelProvider/${rid}`, `/acls/objective/${rid}`,
			]) {
				const kind = path.split("/")[2];
				const response = await call("GET", path);
				expect(response.status).toBe(200);
				const acl = await response.json();
				expect(acl[kind === "objective" ? "canViewSubmissions" : "canView"]).toBe(true);
				expect(acl[kind === "objective" ? "canCreateSubmission" : "canEdit"]).toBe(false);
				expect(Object.values(await (await call("GET", `/acls/${kind}/missing`)).json()).every(value => value === false)).toBe(true);
			}
			for (const [path, key] of [["/acls/compassResource/batch", "resourceRids"], ["/acls/objective/batch", "objectiveRids"], ["/acls/modelEvaluator", "repositoryRids"], ["/acls/modelProvider", "providerIds"], ["/acls/modelView", "modelViewIds"]]) {
				const result = await call("POST", path, { [key]: [rid, "missing"] });
				expect(result.status).toBe(200);
				const { acls } = await result.json();
				expect(acls[rid][key === "objectiveRids" ? "canViewSubmissions" : "canView"]).toBe(true);
				expect(Object.values(acls.missing).every(value => value === false)).toBe(true);
			}
			state.roleGrants[rid] = [{ principal: { type: "USER", id: user.id }, role: "compass:edit" }];
			expect((await (await call("GET", `/acls/compassResource/${rid}`)).json()).canEdit).toBe(true);
		});
	} finally {
		delete state.roleGrants[rid];
		resources.splice(resources.findIndex(resource => resource.rid === rid), 1);
	}
});
