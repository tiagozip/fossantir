import { afterAll, expect, test } from "bun:test";
import { type CurrentUser, fallbackUser, userContext } from "../lib/current-user";
import { attachPolicy, clearPolicies, setUserFacts } from "../lib/rlp-eval";
import { registerExtraSeed } from "../lib/seed-extra";
import service from "../services/logic-interactive-code";

registerExtraSeed();

const customers = "ri.foundry.main.dataset.customers";

const userOf = (id: string): CurrentUser => ({
 ...fallbackUser, id, username: id, displayName: id, isAdmin: false, roles: [], directRoles: [], inheritedRoles: [],
});

const run = async (content: string) => {
 const url = new URL("http://localhost/eddie-logic-executor/api/execute-interactive-code");
 const response = await service.handle({url, path: url.pathname, method: "POST", req: new Request(url, {method: "POST"}), body: async () => ({files: [{content, path: "index.ts"}], parameters: {}, output: {type: "single", single: {dataType: {type: "string", string: {}}}}})});
 return (await response?.json()) as any;
};

const page = `export default async (ctx: any) => { const page = await ctx.objects.page({type: "base", base: {objectTypeId: "customers"}}, {pageSize: 100}); return String(page.total); }`;

setUserFacts("sec24-br", { attributes: { region: ["BR"] } });
attachPolicy(customers, "gps:view", {
 condition: { type: "comparison", id: "region", comparison: { left: { type: "property", property: "country" }, operator: "EQUAL", right: { type: "userProperty", userProperty: { type: "userAttributes", userAttributes: { attributeKey: "region" } } } } },
 columnPolicies: {},
} as never);

afterAll(() => clearPolicies(customers));

test("ctx.objects in interactive code honours the caller's row policy", async () => {
 const restricted = await userContext.run(userOf("sec24-br"), () => run(page));
 expect(restricted.executionResult.type).toBe("success");
 expect(Number(restricted.executionResult.success.returnValue.string)).toBeLessThan(15);
 const nobody = await userContext.run(userOf("sec24-nobody"), () => run(page));
 expect(nobody.executionResult.success.returnValue.string).toBe("0");
});

test("admins still see every row through ctx.objects", async () => {
 const admin = await run(page);
 expect(admin.executionResult.success.returnValue.string).toBe("15");
});
