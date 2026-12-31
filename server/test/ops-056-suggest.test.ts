import { expect, test } from "bun:test";
import { registerExtraSeed } from "../lib/seed-extra";
import { dispatch, loadServices } from "../router";
import suggest from "../services/object-set-suggest";

registerExtraSeed();
const path = "/ai-fde/api/suggest";
const call = async (query: string) => {
 const url = new URL(path, "http://localhost");
 const response = await suggest.handle({ req: new Request(url, { method: "PUT" }), url, path, method: "PUT", body: async () => ({ objectSet: { type: "base", base: { objectTypeId: "orders" } }, query }) });
 expect(response?.status).toBe(200);
 return (await response!.json()).suggestions as { text: string }[];
};
test("suggestions reflect terms present in matching objects", async () => {
 expect((await call("shipped")).some((item) => item.text === "shipped")).toBe(true);
 expect((await call("nonexistent-056")).some((item) => item.text === "shipped")).toBe(false);
 await loadServices();
 const url = new URL(path, "http://localhost");
 const response = await dispatch(new Request(url, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ objectSet: { type: "base", base: { objectTypeId: "orders" } }, query: "shipped" }) }), url, path);
 expect(response?.status).toBe(200);
 expect((await response!.json()).suggestions.some((item: { text: string }) => item.text === "shipped")).toBe(true);
});
