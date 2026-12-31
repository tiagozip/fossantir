import { expect, test } from "bun:test";
import { kvGet, kvSet, pg } from "../db";
import aiFde from "../services/ai-fde";

const get = async (path: string) => {
 const url = new URL(path, "http://localhost");
 const response = await aiFde.handle({ req: new Request(url), url, path: url.pathname, method: "GET", body: async () => undefined });
 expect(response.status).toBe(200);
 return response.json();
};

test("report clients read shared attachment settings and configured widget backends", async () => {
 const namespace = "report-configuration";
 const frontend = await kvGet(namespace, "frontend");
 const backends = await kvGet(namespace, "widget-backends");
 try {
  const attachment = { maximumAttachmentSize: 8192, prefixWhitelist: ["image/png"] };
  const enabledWidgetCreators = ["TEXT"];
  const widgetBackends = { TEXT: { enabled: true } };
  await kvSet(namespace, "frontend", { attachment, enabledWidgetCreators });
  await kvSet(namespace, "widget-backends", widgetBackends);
  const saved = await get("/ai-fde/api/configuration/attachment");
  expect(saved).toMatchObject({ ...attachment, uploadBufferSize: 1024 });
  expect(await get("/ai-fde/api/configuration/frontend")).toEqual({ attachment: saved, enabledWidgetCreators });
  expect(await get("/ai-fde/api/configuration/widget-backends")).toEqual(widgetBackends);
 } finally {
  for (const [key, original] of [["frontend", frontend], ["widget-backends", backends]] as const) {
   if (original === undefined) await pg`delete from kv where namespace = ${namespace} and key = ${key}`;
   else await kvSet(namespace, key, original);
  }
 }
});
