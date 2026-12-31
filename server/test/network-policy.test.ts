import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

const base = "/ai-fde/api";
const call = async (method: string, path: string, body?: unknown) => {
  const url = new URL(`http://localhost${path.startsWith(base) ? path : `${base}${path}`}`);
  const req = new Request(url, {
    method,
    headers:
      body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const response = await dispatch(req, url, url.pathname);
  return {
    status: response.status,
    body: response.status === 204 ? null : await response.json(),
  };
};
const enrollment = `ri.multipass.main.enrollment.${crypto.randomUUID()}`;
let rid = "";
beforeAll(async () => {
  await loadServices();
  const created = await call("POST", "/ai-fde/api/network-policies", {
    enrollmentRid: enrollment,
    description: "primary",
    address: { type: "CIDR", address: "10.0.0.0/24" },
    resourceRids: ["resource-a"],
    permissions: { canUse: true },
  });
  expect(created.status).toBe(200);
  rid = created.body.rid;
});

test("network policies create, patch, query, approve and delete", async () => {
  expect(
    (await call("GET", `/network-policies/enrollment/${enrollment}`)).body.map(
      (p: { rid: string }) => p.rid,
    ),
  ).toContain(rid);
  expect(
    (await call("POST", `/network-policies/${rid}`, { description: "changed" }))
      .body.description,
  ).toBe("changed");
  expect(
    (
      await call("PUT", `/network-policies/${rid}/permissions`, {
        permissions: { canUse: false },
      })
    ).body,
  ).toEqual({ canUse: false });
  expect(
    (await call("POST", "/network-policies/batch", { policyRids: [rid] })).body[
      rid
    ].description,
  ).toBe("changed");
  expect(
    (await call("POST", "/network-policies/batch/permissions", [rid])).body[
      rid
    ],
  ).toEqual({ canUse: false });
  expect(
    (
      await call("PUT", "/network-policies/batch/permissions/v2", {
        rids: [rid],
      })
    ).body[rid],
  ).toEqual({ canUse: false });
  expect(
    (
      await call("POST", "/network-policies/resources", {
        resourceRids: ["resource-a"],
      })
    ).body[0].rid,
  ).toBe(rid);
  expect(
    (await call("POST", `/network-policies/${rid}/disapprove`)).body
      .approvalState,
  ).toBe("DISAPPROVED");
  const requested = await call("POST", "/network-policies/requests", {
    enrollmentRid: enrollment,
    description: "requested",
  });
  expect(requested.body.approvalState).toBe("PENDING");
  expect(
    (
      await call("POST", "/network-policies/batch/requests", [
        requested.body.rid,
      ])
    ).body[requested.body.rid].approvalState,
  ).toBe("PENDING");
  expect(
    (
      await call("POST", `/network-policies/requests/${rid}`, {
        reason: "again",
      })
    ).body.approvalState,
  ).toBe("PENDING");
  expect(
    (await call("DELETE", `/network-policies/${requested.body.rid}`)).status,
  ).toBe(200);
  expect((await call("POST", "/network-policies/batch", [requested.body.rid])).body).toEqual({});
});

test("untyped, global and migration operations preserve supplied state", async () => {
  const created = await call("POST", "/ai-fde/api/network-policies-untyped", {
    enrollmentRid: enrollment,
    custom: { mode: "private" },
  });
  expect(created.body.untyped).toBe(true);
  expect(
    (
      await call("POST", "/network-policies/global", {
        enrollmentRid: enrollment,
      })
    ).body.map((p: { rid: string }) => p.rid),
  ).toContain(created.body.rid);
  expect(
    (
      await call("POST", "/network-policies/migrate", {
        rid: created.body.rid,
        target: "v2",
      })
    ).body,
  ).toMatchObject({ migrated: true, target: "v2" });
  expect(
    (await call("DELETE", `/network-policies-untyped/${created.body.rid}`))
      .status,
  ).toBe(200);
  expect((await call("POST", "/network-policies/batch", [created.body.rid])).body).toEqual({});
});

test("groups are mutable and drive group reads", async () => {
  expect(
    (
      await call("POST", "/network-policies/group/group-a", {
        policyRids: [rid],
      })
    ).body[0].rid,
  ).toBe(rid);
  expect(
    (await call("GET", "/network-policies/group/group-a")).body[0].rid,
  ).toBe(rid);
  expect(
    (await call("DELETE", "/network-policies/group/group-a")).body,
  ).toBeNull();
  expect((await call("GET", "/network-policies/group/group-a")).body).toEqual(
    [],
  );
});

test("bucket, security group, route and cidr operations derive persisted policies", async () => {
  const buckets = await call("POST", "/network-policies/buckets", {
    enrollmentRid: enrollment,
    buckets: ["tiny"],
  });
  expect(buckets.body[0].address.address).toBe("tiny.s3.amazonaws.com");
  expect((await call("POST", "/network-policies/buckets", { enrollmentRid: enrollment, buckets: ["tiny"] })).body[0].rid).toBe(buckets.body[0].rid);
  const security = await call(
    "POST",
    "/network-policies/buckets/egress-security-group",
    { enrollmentRid: enrollment, bucket: "tiny" },
  );
  expect(security.body.rid).toContain("egress-security-group");
  expect(
    (
      await call("PUT", "/network-policies/sync/groups", {
        groups: [{ rid: "group-sync", region: "west" }],
      })
    ).body,
  ).toContainEqual(expect.objectContaining({ rid: "group-sync" }));
  expect(
    (
      await call("PUT", "/network-policies/add/groups", {
        groups: [{ rid: "group-add", region: "east" }],
      })
    ).body,
  ).toContainEqual(expect.objectContaining({ rid: "group-add" }));
  expect(
    (
      await call("GET", "/network-policies/internal-bucket-egress-routes")
    ).body.some((r: { bucketName: string }) => r.bucketName === "tiny"),
  ).toBe(true);
  for (const path of [
    "/network-policies/egress-routes-and-groups",
    "/network-policies/egress-routes-and-groups/v2",
    "/network-policies/egress-routes-and-groups/v3",
  ])
    expect(
      (await call("GET", `${path}?secondary=true`)).body.routes.length,
    ).toBeGreaterThan(0);
  expect(
    (
      await call(
        "POST",
        "/network-policies/egress-routes-and-groups/v3/resolve?secondary=true",
        { policyRids: [rid] },
      )
    ).body.routes[0].rid,
  ).toBe(rid);
  expect(
    (await call("GET", `/network-policies/public-egress-cidrs/${enrollment}`))
      .body,
  ).toContain("10.0.0.0/24");
});
