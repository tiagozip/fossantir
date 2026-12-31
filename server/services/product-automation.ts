import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import { can } from "../lib/authz";
import { conjureErrorResponse } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";
import { allMarketplaceProducts } from "./marketplace-data";

type Recall = { id: string; blockSetVersions: string[]; message: string; createdAt: string; createdBy: string; active: boolean; [key: string]: unknown };
type ReleaseState = { recalls: Recall[]; channels: Record<string, string[]> };
const prefix = "/marketplace/api/automation/product";
const namespace = "marketplace-releases";
const keyOf = (marketplaceRid: string, blockSetId: string) => JSON.stringify([marketplaceRid, blockSetId]);
export const releaseState = async (marketplaceRid: string, blockSetId: string): Promise<ReleaseState> =>
  (await kvGet<ReleaseState>(namespace, keyOf(marketplaceRid, blockSetId))) ?? { recalls: [], channels: {} };

const svc: Service = {
  name: "product-automation",
  prefix,
  handle: async ({ path, method, body }) => {
    const match = path.slice(prefix.length).match(/^\/([^/]+)\/([^/]+)\/release\/(getRecalls|recall|clearRecall|channels\/([^/]+))$/);
    if (!match || method !== (match[3] === "getRecalls" ? "GET" : "POST")) return undefined;
    const marketplaceRid = decodeURIComponent(match[1]);
    const blockSetId = decodeURIComponent(match[2]);
    const product = allMarketplaceProducts.find((p) => p.marketplace.rid === marketplaceRid && p.id === blockSetId);
    if (!product) return json({ errorName: "MarketplaceProduct:BlockSetNotFound" }, 404);
    if (method === "POST" && !(await can(currentUser().id, marketplaceRid, "marketplace:manage-org-settings", true))) return conjureErrorResponse("PERMISSION_DENIED");
    const input = method === "POST" ? await body() : undefined;
    await migrate();
    return transaction(async () => {
    if (method === "POST") await pg`select pg_advisory_xact_lock(hashtext(${namespace}), hashtext(${keyOf(marketplaceRid, blockSetId)}))`;
    const state = await releaseState(marketplaceRid, blockSetId);
    if (method === "GET" && match[3] === "getRecalls") return json(Object.fromEntries(state.recalls.map((recall) => [recall.id, recall])));
    if (method !== "POST") return undefined;
    if (match[4]) {
      const versionId = decodeURIComponent(match[4]);
      if (product.latestVersion.versionId !== versionId) return json({ errorName: "MarketplaceProduct:VersionNotFound" }, 404);
      const channels = Array.isArray(input) ? input : input?.releaseChannels;
      if (!Array.isArray(channels) || channels.some((channel) => typeof channel !== "string")) return json({ errorName: "Default:InvalidArgument" }, 400);
      state.channels[versionId] = [...new Set<string>(channels)];
      await kvSet(namespace, keyOf(marketplaceRid, blockSetId), state);
      return json({ versionId, releaseChannels: state.channels[versionId] });
    }
    if (match[3] === "recall") {
      if (!Array.isArray(input?.blockSetVersions) || !input.blockSetVersions.length) return json({ errorName: "Default:InvalidArgument" }, 400);
      if (input.blockSetVersions.some((version: string) => version !== product.latestVersion.versionId)) return json({ errorName: "MarketplaceProduct:VersionNotFound" }, 404);
      const recall: Recall = { ...input, id: crypto.randomUUID(), blockSetVersions: input.blockSetVersions, message: input.message ?? "", active: true, createdAt: new Date().toISOString(), createdBy: currentUser().id };
      state.recalls.push(recall);
      await kvSet(namespace, keyOf(marketplaceRid, blockSetId), state);
      return json(recall);
    }
    if (match[3] === "clearRecall") {
      if (typeof input?.targetRecallId !== "string") return json({ errorName: "Default:InvalidArgument" }, 400);
      const recall = state.recalls.find((r) => r.id === input.targetRecallId);
      if (!recall) return json({ errorName: "MarketplaceProduct:RecallNotFound" }, 404);
      recall.active = false;
      recall.cancellationMessage = input.message ?? "";
      recall.cancelledAt = new Date().toISOString();
      await kvSet(namespace, keyOf(marketplaceRid, blockSetId), state);
      return json(recall);
    }
    return undefined;
    });
  },
};
export default svc;
