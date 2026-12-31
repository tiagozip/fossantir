import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const call = async (method: string, path: string, body?: unknown) => {
  const url = new URL(`http://localhost${path}`);
  const req = new Request(url, {
    method,
    headers: { "content-type": "application/json" },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return dispatch(req, url, url.pathname);
};

test("PreviewFilterStorageService creates, filters by owner, and deletes saved filters", async () => {
  await loadServices();
  const rid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
  const created = await call("POST", `/code-assist-proxy/api/filters/${rid}`, {
    filter: { name: "Active rows", filter: { type: "equals", column: "status", value: "active" } },
  });
  expect(created?.status).toBe(200);
  const first = (await created?.json()) as { id: string; name: string };
  expect(first.name).toBe("Active rows");
  const stored = await kvGet<Array<{ id: string; filter: unknown }>>("preview-filters", rid);
  expect(stored).toHaveLength(1);
  expect(stored?.[0]).toMatchObject({ id: first.id, filter: { type: "equals", column: "status", value: "active" } });
  expect((await call("POST", `/code-assist-proxy/api/filters/${rid}`, { filter: null }))?.status).toBe(400);
  expect((await call("POST", `/code-assist-proxy/api/filters/${rid}`, { filter: { name: "Missing predicate" } }))?.status).toBe(400);
  expect((await call("POST", `/code-assist-proxy/api/filters/${rid}`, { filter: { name: 42, filter: { type: "equals", column: "status", value: "active" } } }))?.status).toBe(400);

  const otherUser = { id: "user-other", username: "bob", displayName: "Bob", email: "b@x", isAdmin: false };
  const secondRes = await userContext.run(otherUser, () =>
    call("POST", `/code-assist-proxy/api/filters/${rid}`, {
      filter: { name: "Bob filter", filter: { type: "equals", column: "owner", value: "bob" } },
    }),
  );
  expect(secondRes?.status).toBe(200);
  const second = (await secondRes?.json()) as { id: string };
  expect(second.id).not.toBe(first.id);

  const all = (await (await call("GET", `/code-assist-proxy/api/filters/${rid}`))?.json()) as Record<string, { name: string }>;
  expect(Object.keys(all)).toHaveLength(2);
  expect(all[first.id].name).toBe("Active rows");
  expect(all[second.id].name).toBe("Bob filter");

  const ownOnly = (await userContext.run(otherUser, () =>
    call("GET", `/code-assist-proxy/api/filters/${rid}?onlyOwnFilters=true`),
  ).then((r) => r?.json())) as Record<string, { name: string }>;
  expect(Object.keys(ownOnly)).toEqual([second.id]);

  const forbidden = await userContext.run(otherUser, () =>
    call("DELETE", `/code-assist-proxy/api/filters/${rid}/${first.id}`),
  );
  expect(forbidden?.status).toBe(403);

  const deleted = await call("DELETE", `/code-assist-proxy/api/filters/${rid}/${first.id}`);
  expect(deleted?.status).toBe(200);

  const after = (await (await call("GET", `/code-assist-proxy/api/filters/${rid}`))?.json()) as Record<string, unknown>;
  expect(Object.keys(after)).toEqual([second.id]);
  const otherRid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
  const otherDatasetFilter = await call("POST", `/code-assist-proxy/api/filters/${otherRid}`, {
    filter: { name: "Active rows", filter: { type: "equals", column: "enabled", value: true } },
  });
  expect(otherDatasetFilter?.status).toBe(200);
  const otherFilter = await otherDatasetFilter?.json();
  const wrongDataset = await call("DELETE", `/code-assist-proxy/api/filters/${otherRid}/${second.id}`);
  expect(wrongDataset?.status).toBe(404);
  expect(await (await call("GET", `/code-assist-proxy/api/filters/${otherRid}`))?.json()).toEqual({
    [otherFilter.id]: otherFilter,
  });
  expect(await (await call("GET", `/code-assist-proxy/api/filters/${rid}?onlyOwnFilters=false`))?.json()).toEqual({
    [second.id]: second,
  });
  const missing = await call("DELETE", `/code-assist-proxy/api/filters/${rid}/${first.id}`);
  expect(missing?.status).toBe(404);
  expect(await missing?.json()).toMatchObject({ errorCode: "NOT_FOUND", errorName: "PreviewFilter:NotFound", parameters: { datasetRid: rid, filterId: first.id } });
  expect(await kvGet("preview-filters", rid)).toMatchObject([{ id: second.id, createdBy: otherUser.id }]);
  const ownDeleted = await userContext.run(otherUser, () => call("DELETE", `/code-assist-proxy/api/filters/${rid}/${second.id}`));
  expect(ownDeleted?.status).toBe(200);
  expect(await (await call("GET", `/code-assist-proxy/api/filters/${rid}`))?.json()).toEqual({});
  expect(await kvGet("preview-filters", rid)).toEqual([]);

  const [concurrentA, concurrentB] = await Promise.all([
    call("POST", `/code-assist-proxy/api/filters/${rid}`, { filter: { name: "A", filter: { type: "equals", column: "a", value: 1 } } }),
    call("POST", `/code-assist-proxy/api/filters/${rid}`, { filter: { name: "B", filter: { type: "equals", column: "b", value: 2 } } }),
  ]);
  expect([concurrentA?.status, concurrentB?.status]).toEqual([200, 200]);
  const saved = (await (await call("GET", `/code-assist-proxy/api/filters/${rid}`))?.json()) as Record<string, { name: string; filter: unknown }>;
  expect(Object.values(saved).map(({ name, filter }) => ({ name, filter })).sort((a, b) => a.name.localeCompare(b.name))).toEqual([
    { name: "A", filter: { type: "equals", column: "a", value: 1 } },
    { name: "B", filter: { type: "equals", column: "b", value: 2 } },
  ]);
});
