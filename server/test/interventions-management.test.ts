import { expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import interventions, {
  reloadInterventionState,
} from "../services/interventions";

type Item = { rid: string; status?: string };
const base = "/interventions/api";
const listPath = "/interventions/api/interventions";
const call = async (method: string, path: string, payload?: unknown) => {
  const url = new URL(
    `http://localhost${path.startsWith(base) ? path : `${base}${path}`}`,
  );
  const response = await interventions.handle({
    path: url.pathname,
    url,
    method,
    req: new Request(url, { method }),
    body: async () => payload,
  });
  expect(response).toBeDefined();
  expect(response?.status).toBeLessThan(300);
  return response as Response;
};
const data = async (method: string, path: string, payload?: unknown) =>
  (await call(method, path, payload)).json();

test("intervention management shares state across lookup, filtering, updates and deletion", async () => {
  const original = structuredClone(await reloadInterventionState());
  const state = structuredClone(original);
  try {
    const item = state.interventions[0];
    item.media = {
      "guide.txt": {
        contentType: "text/plain",
        base64: Buffer.from("upgrade guide").toString("base64"),
      },
    };
    await kvSet("interventions", "state", state);
    const rid = item.rid;
    expect(await data("POST", "/interventions/v2", { resourceRids: [] })).toEqual([]);
    expect(await data("POST", "/interventions/info", { resourceRids: ["missing"] })).toEqual([]);
    const resource = item.resources[0].compassRid;
    const stats = await data("POST", `/interventions/${rid}/stats/search`, {});
    expect(stats.stats.numPendingResources.nonIgnored).toBeGreaterThan(0);
    expect((await data("GET", listPath)).some((x: Item) => x.rid === rid)).toBe(
      true,
    );
    expect((await data("GET", `/interventions/by-rid/${rid}`)).key).toBe(
      item.key,
    );
    expect((await data("GET", `/interventions/v2/${rid}`)).rid).toBe(rid);
    expect(
      (
        await data(
          "GET",
          `/interventions/by-key/${encodeURIComponent(item.key)}`,
        )
      ).rid,
    ).toBe(rid);
    expect(
      (
        await data(
          "GET",
          `/interventions/v2/by-key/${encodeURIComponent(item.key)}`,
        )
      ).rid,
    ).toBe(rid);
    expect(
      (await data("POST", "/interventions/v2", { rids: [rid] })).map(
        (x: Item) => x.rid,
      ),
    ).toEqual([rid]);
    expect(
      (await data("POST", "/interventions/info", { rids: [rid] })).map(
        (x: Item) => x.rid,
      ),
    ).toEqual([rid]);
    expect(
      (
        await data("POST", "/interventions/by-identifier", { keys: [item.key] })
      ).map((x: Item) => x.rid),
    ).toEqual([rid]);
    expect(await data("POST", "/interventions/v2", { rids: [] })).toEqual([]);
    expect(await data("POST", "/interventions/info", { rids: ["missing"] })).toEqual([]);
    expect(await data("POST", "/interventions/by-identifier", { keys: [] })).toEqual([]);
    expect((await data("POST", "/interventions/by-identifier", { identifiers: [item.key] })).map((x: Item) => x.rid)).toEqual([rid]);
    expect(await data("POST", "/interventions/by-identifier", { identifiers: ["unknown"] })).toEqual([]);
    const firstPage = await data("POST", "/interventions/v2/list", { pageSize: 1 });
    expect(firstPage.values).toHaveLength(1);
    const secondPage = await data("POST", "/interventions/v2/list", { pageSize: 1, pageToken: firstPage.nextPageToken });
    expect(secondPage.values[0].rid).not.toBe(firstPage.values[0].rid);
    expect(await data("POST", "/interventions/by-resources/ids", { resourceRids: ["missing"] })).toEqual({ missing: [] });
    expect(
      (
        await data("POST", "/interventions/by-resources", {
          resourceRids: [resource],
        })
      )[resource].some((x: Item) => x.rid === rid),
    ).toBe(true);
    expect(
      (
        await data("POST", "/interventions/by-resources/ids", {
          resourceRids: [resource],
        })
      )[resource],
    ).toContain(rid);
    expect((await data("GET", "/interventions/keyUsers")).operators).toContain(
      item.resources[0].assigneeIds[0],
    );
    expect(
      await (
        await call("GET", `/interventions/${rid}/media?path=guide.txt`)
      ).text(),
    ).toBe("upgrade guide");
    const externallyUpdated = structuredClone(await reloadInterventionState());
    externallyUpdated.interventions[0].title = "Updated by another writer";
    await kvSet("interventions", "state", externallyUpdated);
    await call("POST", `/interventions/${rid}/viewers`, {
      viewers: ["viewer-123"],
    });
    const persisted = await kvGet<typeof state>("interventions", "state");
    expect(persisted?.interventions[0].title).toBe("Updated by another writer");
    expect(persisted?.interventions[0].viewers).toEqual(["viewer-123"]);
    expect(await data("GET", `/interventions/${rid}/viewers`)).toEqual([
      "viewer-123",
    ]);
    await call("POST", `/interventions/${rid}/viewers`, { viewers: ["viewer-456"] });
    expect(await data("GET", `/interventions/${rid}/viewers`)).toEqual(["viewer-456"]);
    expect((await kvGet<typeof state>("interventions", "state"))?.interventions[0].viewers).toEqual(["viewer-456"]);
    await call("POST", `/interventions/${rid}/setDueDate`, {
      dueDate: "2030-01-01T00:00:00Z",
    });
    expect((await data("GET", `/interventions/v2/${rid}`)).dueAt).toBe(
      "2030-01-01T00:00:00.000Z",
    );
    await call("POST", `/interventions/${rid}/setStatus`, {
      status: "FINISHED",
    });
    expect((await data("GET", `/interventions/v2/${rid}`)).status).toBe(
      "FINISHED",
    );
    expect((await data("POST", "/interventions/v2", { rids: [rid], status: "FINISHED" })).map((x: Item) => x.rid)).toEqual([rid]);
    expect(await data("POST", "/interventions/v2", { rids: [rid], status: "PUBLISHED" })).toEqual([]);
    await call("POST", `/interventions/${rid}/reuse`, {
      dueDate: "2031-01-01T00:00:00Z",
    });
    const reused = await data("GET", `/interventions/v2/${rid}`);
    expect(reused.status).toBe("PUBLISHED");
    expect(reused.dueAt).toBe("2031-01-01T00:00:00.000Z");
    expect(reused.resources.every((x: Item) => x.status === "PENDING")).toBe(
      true,
    );
    const invalidDate = await interventions.handle({
      path: `${base}/interventions/${rid}/setDueDate`,
      url: new URL(`http://localhost${base}/interventions/${rid}/setDueDate`),
      method: "POST",
      req: new Request(`http://localhost${base}/interventions/${rid}/setDueDate`, { method: "POST" }),
      body: async () => ({ dueDate: "not-a-date" }),
    });
    expect(invalidDate?.status).toBe(400);
    expect((await data("GET", `/interventions/v2/${rid}`)).dueAt).toBe(reused.dueAt);
    await call("DELETE", `/interventions/${rid}`);
    expect((await kvGet<typeof state>("interventions", "state"))?.interventions.some((entry) => entry.rid === rid)).toBe(false);
    expect((await data("GET", listPath)).some((x: Item) => x.rid === rid)).toBe(
      false,
    );
    expect(await data("POST", "/interventions/by-identifier", { keys: [item.key] })).toEqual([]);
  } finally {
    await kvSet("interventions", "state", original);
    await reloadInterventionState();
  }
});
