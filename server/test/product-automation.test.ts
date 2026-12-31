import { expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import { dispatch, loadServices } from "../router";
import { marketplaceStore } from "../services/marketplace-data";

const call = async (method: string, path: string, body?: unknown) => {
  const url = new URL(`http://localhost${path}`);
  const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return dispatch(req, url, url.pathname);
};

test("ProductAutomationService manages release channels and recalls reflected in product metadata", async () => {
  await loadServices();
  await kvSet("marketplace-releases", JSON.stringify([marketplaceStore.rid, "flight-operations"]), { recalls: [], channels: {} });
  const base = `/marketplace/api/automation/product/${marketplaceStore.rid}/flight-operations/release`;
  expect(await (await call("GET", `/marketplace/api/automation/product/${marketplaceStore.rid}/flight-operations/release/getRecalls`))?.json()).toEqual({});
  const channels = await call("POST", `/marketplace/api/automation/product/${marketplaceStore.rid}/flight-operations/release/channels/flight-operations-1`, ["STABLE", "RELEASE", "STABLE"]);
  expect(channels?.status).toBe(200);
  expect(await channels?.json()).toEqual({ versionId: "flight-operations-1", releaseChannels: ["STABLE", "RELEASE"] });

  const issued = await call("POST", `/marketplace/api/automation/product/${marketplaceStore.rid}/flight-operations/release/recall`, { message: "bad schema", blockSetVersions: ["flight-operations-1"], rollOffStrategy: {} });
  expect(issued?.status).toBe(200);
  const recall = (await issued?.json()) as { id: string; active: boolean };
  expect(recall.active).toBe(true);

  const recalls = (await (await call("GET", `${base}/getRecalls`))?.json()) as Record<string, { message: string; active: boolean }>;
  expect(recalls[recall.id]).toMatchObject({ message: "bad schema", active: true });

  const metadataPath = `/marketplace/api/installation-app-service/installable/${marketplaceStore.rid}/product/version/flight-operations-1/productMetadata`;
  const readMetadata = async () => {
    const response = await call("GET", metadataPath);
    if (!response?.ok) throw new Error(`product metadata returned ${response?.status}`);
    const data: { metadata: { releaseChannels: string[]; activeRecalls: Record<string, unknown> } } = await response.json();
    return data.metadata;
  };
  const meta = await readMetadata();
  expect(meta.releaseChannels).toEqual(["STABLE", "RELEASE"]);
  expect(Object.keys(meta.activeRecalls)).toEqual([recall.id]);

  const cleared = await call("POST", `/marketplace/api/automation/product/${marketplaceStore.rid}/flight-operations/release/clearRecall`, { message: "fixed", targetRecallId: recall.id });
  if (!cleared) throw new Error("missing clear response");
  expect((await cleared.json()).active).toBe(false);

  expect((await readMetadata()).activeRecalls).toEqual({});
  const history = await call("GET", `${base}/getRecalls`);
  if (!history) throw new Error("missing history response");
  expect((await history.json())[recall.id]).toMatchObject({ active: false, cancellationMessage: "fixed" });
  const replacement = await call("POST", `${base}/channels/flight-operations-1`, ["BETA"]);
  expect(await replacement?.json()).toEqual({ versionId: "flight-operations-1", releaseChannels: ["BETA"] });
  expect((await readMetadata()).releaseChannels).toEqual(["BETA"]);
  const simultaneous = await Promise.all([
    call("POST", `${base}/recall`, { message: "concurrent a", blockSetVersions: ["flight-operations-1"] }),
    call("POST", `${base}/recall`, { message: "concurrent b", blockSetVersions: ["flight-operations-1"] }),
    call("POST", `${base}/channels/flight-operations-1`, ["CANARY"]),
  ]);
  expect(simultaneous.every((response) => response?.ok)).toBe(true);
  const concurrentHistory = await (await call("GET", `${base}/getRecalls`))?.json();
  expect(Object.values(concurrentHistory as Record<string, { message: string }>).map((entry) => entry.message)).toEqual(expect.arrayContaining(["concurrent a", "concurrent b"]));
  expect((await readMetadata()).releaseChannels).toEqual(["CANARY"]);
  const persisted = await kvGet<{ channels: Record<string, string[]>; recalls: { id: string; active: boolean }[] }>("marketplace-releases", JSON.stringify([marketplaceStore.rid, "flight-operations"]));
  expect(persisted?.channels["flight-operations-1"]).toEqual(["CANARY"]);
  expect(persisted?.recalls.find((entry) => entry.id === recall.id)?.active).toBe(false);
  expect(persisted?.recalls).toHaveLength(3);
  const invalid = await call("POST", `${base}/channels/missing`, ["STABLE"]);
  expect(invalid?.status).toBe(404);
  const malformed = await call("POST", `${base}/clearRecall`, null);
  expect(malformed?.status).toBe(400);
  const unchanged = await call("GET", `${base}/getRecalls`);
  expect(await unchanged?.json()).toEqual(concurrentHistory);
});
