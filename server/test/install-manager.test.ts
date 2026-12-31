import { beforeAll, expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);
type Item = { rid: string; namespaceRid: string; installationName: string };
const base = "/marketplace/api";
const call = async (method: string, path: string, payload?: unknown) => {
  const url = new URL(`http://localhost${base}${path}`);
  const req = new Request(url, {
    method,
    headers: { "content-type": "application/json" },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  const response = await dispatch(req, url, url.pathname);
  expect(response).toBeDefined();
  expect(response?.status).toBeLessThan(300);
  return response as Response;
};
const data = async (method: string, path: string, payload?: unknown) =>
  (await call(method, path, payload)).json();
test("install manager creates, indexes, updates and deletes installations", async () => {
  await kvSet("install-manager", "installations", []);
  await kvSet("install-manager", "settings", {});
  const namespaceRid = "ri.compass.main.folder.home";
  const created = await data(
    "POST",
    "/install-manager/installations/create/block-set",
    {
      namespaceRid,
      installationName: "alpha",
      apolloEntityId: "apollo-1",
      blockSetVersionId: "v1",
    },
  );
  expect(created.rid).toStartWith("ri.install-manager.main.installation.");
  expect(
    (await data("GET", "/install-manager/installations/entity-id/apollo-1"))
      .rid,
  ).toBe(created.rid);
  expect(
    (
      await data(
        "POST",
        "/install-manager/installations/entity-id/apollo-1/list",
        {},
      )
    ).values,
  ).toHaveLength(1);
  expect(
    (
      await data(
        "POST",
        "/install-manager/installations/installation-rid/batch-get",
        { installationRids: [created.rid] },
      )
    ).installations[created.rid].installationName,
  ).toBe("alpha");
  expect(
    (
      await data("POST", "/install-manager/installations/list", {
        namespaceRid,
      })
    ).values.some((x: Item) => x.rid === created.rid),
  ).toBe(true);
  const managed = await data(
    "POST",
    "/install-manager/installations/manage-existing-this-endpoint-will-be-removed-again",
    { namespaceRid, installationName: "beta", apolloEntityId: "apollo-2" },
  );
  const put = await data(
    "PUT",
    "/install-manager/installations/put/block-set",
    { namespaceRid, installationName: "gamma", apolloEntityId: "apollo-3" },
  );
  expect(managed.installationName).toBe("beta");
  expect(put.installationName).toBe("gamma");
  const replaced = await data("PUT", "/install-manager/installations/put/block-set", {
    namespaceRid, installationName: "gamma", blockSetVersionId: "v3",
  });
  expect(replaced.rid).toBe(put.rid);
  expect(replaced.apolloEntityId).toBe("apollo-3");
  const nestedPut = await data("PUT", "/install-manager/installations/put/block-set", {
    installation: {
      installationLocation: { namespaceRid },
      blockSet: { installationName: "gamma" },
      blockSetVersionId: "v3",
    },
  });
  expect(nestedPut.rid).toBe(put.rid);
  expect(nestedPut.apolloEntityId).toBe("apollo-3");
  expect((await data("POST", "/install-manager/installations/list", {
    apolloEntityId: "apollo-3",
  })).values.map((item: Item) => item.rid)).toEqual([put.rid]);
  const batch = await data("POST", "/install-manager/installations/installation-rid/batch-get", {
    installationRids: [put.rid, "ri.install-manager.main.installation.missing"],
  });
  expect(Object.keys(batch.installations)).toEqual([put.rid]);
  expect(batch.installations[put.rid].blockSetVersionId).toBe("v3");
  const persisted = await kvGet<Item[]>("install-manager", "installations");
  expect(persisted?.map((item) => item.rid)).toEqual([created.rid, managed.rid, put.rid]);
  const entityPage = await data("POST", "/install-manager/installations/entity-id/apollo-1/list", { pageToken: "1", pageSize: 1 });
  expect(entityPage.values).toEqual([]);
  const namespacesPage = await data("POST", "/install-manager/managed-namespaces", { namespaceRids: [namespaceRid], pageToken: "1", pageSize: 1 });
  expect(namespacesPage.values).toEqual([]);
  const page = await data("POST", "/install-manager/installations/list", {
    namespaceRid,
    pageSize: 1,
  });
  expect(page.values.map((item: Item) => item.rid)).toEqual([created.rid]);
  const next = await data("POST", "/install-manager/installations/list", {
    namespaceRid,
    pageSize: 1,
    pageToken: page.nextPageToken,
  });
  expect(next.values.map((item: Item) => item.rid)).toEqual([managed.rid]);
  expect((await data("POST", "/install-manager/installations/list", {
    apolloEntityId: "apollo-3",
  })).values.map((item: Item) => item.rid)).toEqual([put.rid]);
  const updated = await data(
    "PUT",
    `/install-manager/namespaces/${namespaceRid}/installations/alpha/block-set`,
    { installationRid: created.rid, blockSetVersionId: "v2" },
  );
  expect(updated.blockSetVersionId).toBe("v2");
  expect((await data("GET", "/install-manager/installations/entity-id/apollo-1")).blockSetVersionId).toBe("v2");
  const setting = await data(
    "PUT",
    `/install-manager/namespaces/${namespaceRid}/release-management-settings`,
    { releaseChannel: "stable", isTargetEnvironment: true, sortPriority: 10 },
  );
  expect(setting.releaseManagementSettings.releaseChannel).toBe("stable");
  expect((await kvGet<Record<string, { releaseChannel: string }>>("install-manager", "settings"))?.[namespaceRid].releaseChannel).toBe("stable");
  expect(
    (await data("POST", "/install-manager/managed-namespaces", {})).values.find(
      (x: Item) => x.namespaceRid === namespaceRid,
    ).installationCount,
  ).toBeGreaterThanOrEqual(3);
  expect(
    (
      await data("POST", "/install-manager/namespaces/release-management", {})
    ).values.find((x: Item) => x.namespaceRid === namespaceRid)
      .releaseManagementSettings.releaseChannel,
  ).toBe("stable");
  const namespaceView = await data("GET", `/install-manager/namespaces/${namespaceRid}`);
  expect(namespaceView.installations.map((x: Item) => x.installationName)).toContain("alpha");
  expect(namespaceView.displayMetadata.sortPriority).toBe(10);
  const otherNamespace = `ri.compass.main.folder.${crypto.randomUUID()}`;
  await data("PUT", `/install-manager/namespaces/${otherNamespace}/release-management-settings`, {
    isTargetEnvironment: true, sortPriority: -1,
  });
  const targets = await data("POST", "/install-manager/namespaces/release-management", { pageSize: 1 });
  expect(targets.values.map((item: Item) => item.namespaceRid)).toEqual([otherNamespace]);
  expect(targets.values[0].displayMetadata.sortPriority).toBe(-1);
  expect((await data("POST", "/install-manager/namespaces/release-management", {
    pageSize: 1, pageToken: targets.nextPageToken,
  })).values.map((item: Item) => item.namespaceRid)).toEqual([namespaceRid]);
  await data("PUT", `/install-manager/namespaces/${otherNamespace}/release-management-settings`, {
    isTargetEnvironment: false, sortPriority: -1,
  });
  expect((await data("POST", "/install-manager/namespaces/release-management", {})).values.map((item: Item) => item.namespaceRid)).toEqual([namespaceRid]);
  expect((await data("POST", "/install-manager/managed-namespaces", {
    namespaceRids: [otherNamespace],
  })).values.map((item: Item) => item.namespaceRid)).toEqual([otherNamespace]);
  expect(
    (
      await call(
        "DELETE",
        `/install-manager/namespaces/${namespaceRid}/installations/alpha`,
      )
    ).status,
  ).toBe(204);
  expect(
    (await data("POST", "/install-manager/installations/list", {})).values.some(
      (x: Item) => x.rid === created.rid,
    ),
  ).toBe(false);
});
