import { expect, test } from "bun:test";
import { kvGet, migrate, pg } from "../db";
import { dispatch, loadServices } from "../router";
import { userContext } from "../lib/current-user";

await loadServices();

const base = "/control-panel/api";
const call = async (method: string, path: string) => {
 const url = new URL(`${base}${path}`, "http://localhost");
 const response = await dispatch(new Request(url, { method }), url, url.pathname);
 if (!response) throw new Error(`Unhandled ${path}`);
 return response;
};

test("MFA methods persist for existing authentication providers and validate methods", async () => {
 await migrate();
 const id = `mfa-${crypto.randomUUID()}`;
 await pg`insert into auth_providers (id, type, display_name, enabled) values (${id}, 'oidc', 'MFA test', true)`;
 const rid = `ri.multipass..authentication-provider.${id}`;
 const reader = { id: "mfa-reader", username: "reader", displayName: "Reader", email: "reader@example.com", isAdmin: false };
 for (const candidate of [rid, "missing"]) {
  const denied = await userContext.run(reader, () => call("PUT", `/mfa/provider/${candidate}/method/EXTERNAL`));
  expect(denied.status).toBe(403);
 }
 expect(await kvGet("mfa-methods", id)).toBeUndefined();
 expect(await (await call("GET", "/mfa/is-available")).json()).toEqual({ isAvailable: true });
 expect(await (await call("GET", `/mfa/provider/${rid}`)).json()).toBeNull();
 for (const method of ["EXTERNAL", "TWO_FA"]) {
  expect((await call("PUT", `/mfa/provider/${rid}/method/${method}`)).status).toBe(200);
  expect(await (await call("GET", `/mfa/provider/${rid}`)).json()).toBe(method);
  expect(await kvGet("mfa-methods", id)).toEqual({ method });
 }
 expect((await call("PUT", `/mfa/provider/${rid}/method/invalid`)).status).toBe(400);
 expect((await call("GET", "/mfa/provider/missing")).status).toBe(404);
 expect(await (await call("GET", `/mfa/provider/${rid}`)).json()).toBe("TWO_FA");
 const otherId = `mfa-${crypto.randomUUID()}`;
 await pg`insert into auth_providers (id, type, display_name, enabled) values (${otherId}, 'oidc', 'Independent provider', true)`;
 expect(await (await call("GET", `/mfa/provider/${otherId}`)).json()).toBeNull();
 expect((await call("PUT", `/mfa/provider/${otherId}/method/EXTERNAL`)).status).toBe(200);
 expect(await (await call("GET", `/mfa/provider/${rid}`)).json()).toBe("TWO_FA");
 expect(await (await call("GET", `/mfa/provider/${otherId}`)).json()).toBe("EXTERNAL");
 expect(await (await call("GET", `/mfa/provider/${id}`)).json()).toBe("TWO_FA");
 expect((await call("PUT", `/mfa/provider/${id}/method/EXTERNAL`)).status).toBe(200);
 expect(await (await call("GET", `/mfa/provider/${rid}`)).json()).toBe("EXTERNAL");
 expect(await kvGet("mfa-methods", id)).toEqual({ method: "EXTERNAL" });
 await pg`delete from auth_providers where id in (${id}, ${otherId})`;
 expect((await call("GET", `/mfa/provider/${rid}`)).status).toBe(404);
});
