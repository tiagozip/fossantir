import { expect, test } from "bun:test";
import service from "../services/control-panel";
import { createOrganization, deleteOrganization } from "../lib/access";
import { enrollmentRid } from "../lib/workspace-settings-store";

const call = async (method: string, path: string, value?: unknown) => {
 const url = new URL(`http://localhost/control-panel/api${path}`);
 const req = new Request(url, { method });
 const response = await service.handle({ req, url, path: url.pathname, method, body: async () => value });
 expect(response).toBeDefined();
 return response!;
};
const read = async (path: string) => (await call("GET", path)).json();

test("enrollment reads use persisted metadata and actual organization membership", async () => {
 const org = createOrganization("Enrollment contract organization");
 try {
  await call("PUT", `/admin/enrollment/${enrollmentRid}`, { name: "Enrollment contract" });
  await call("PUT", `/admin/enrollment/${enrollmentRid}/hosts`, ["contract.local"]);
  expect((await read(`/enrollments/${enrollmentRid}`)).name).toBe("Enrollment contract");
  expect((await read(`/enrollments/${enrollmentRid}/organizations`)).organizations).toContain(org.rid);
  expect((await read("/enrollments/by-auth-header")).name).toBe("Enrollment contract");
  expect((await read("/enrollments/by-host/contract.local")).rid).toBe(enrollmentRid);
  expect((await call("GET", "/enrollments/by-host/unknown.local")).status).toBe(404);
  expect((await read(`/enrollments/by-organization/${org.rid}`)).rid).toBe(enrollmentRid);
  expect((await read("/enrollments/rids")).rids).toEqual([enrollmentRid]);
  for (const [path, key, rid] of [
   ["/enrollments/by-organizations", "enrollments", org.rid],
   ["/enrollments/by-rids", "enrollments", enrollmentRid],
   ["/enrollments/by-rids/organizations", "organizationsByEnrollments", enrollmentRid],
   ["/enrollments/by-rids/platforms", "platformsByEnrollment", enrollmentRid],
   ["/enrollments/by-organizations/platforms", "platformsByOrganization", org.rid],
  ]) {
   const result = await (await call("PUT", path, [rid, "unknown"])).json();
   expect(Object.keys(result[key])).toEqual([rid]);
   if (key === "enrollments") expect(result[key][rid].name).toBe("Enrollment contract");
   else if (key === "organizationsByEnrollments") expect(result[key][rid].some((o: {rid: string}) => o.rid === org.rid)).toBe(true);
   else expect(result[key][rid]).toEqual(["FOUNDRY"]);
  }
  deleteOrganization(org.rid);
  expect((await call("GET", `/enrollments/by-organization/${org.rid}`)).status).toBe(404);
 } finally { deleteOrganization(org.rid); }
});
