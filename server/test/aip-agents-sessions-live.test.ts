import { afterAll, beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { catalog, removeProvider, saveProvider } from "../lib/llm-providers";
import service from "../services/aip-agents";
import { startFakeProvider } from "./llm-fake-provider";

const call = async (method: string, suffix: string, value: unknown = {}, raw?: Uint8Array) => {
 const url = new URL(`http://localhost/aip-agents/api${suffix}`);
 const response = await service.handle({ req: new Request(url, { method, ...(raw ? { body: raw } : {}) }), url, path: url.pathname, method, body: async () => value });
 if (!response) throw new Error(`Unhandled ${suffix}`);
 return response;
};
const read = async (method: string, suffix: string, value: unknown = {}) => {
 const response = await call(method, suffix, value);
 expect(response.status).toBe(200);
 return response.json();
};
const profile = { metadata: { displayName: "Session test" }, systemPrompt: "Summarize operations" };
const create = async (suffix = "/sessions/create/v2") => (await read("PUT", suffix, { profile })).sessionRid as string;
let fake: ReturnType<typeof startFakeProvider>;
beforeAll(async () => {
 fake = startFakeProvider();
 await saveProvider({ id: "session-live", name: "Session Live", type: "anthropic", baseUrl: fake.url, apiKey: "test", keyHint: null, models: ["fake-claude-agent"], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
});
afterAll(async () => { await removeProvider("session-live"); fake.stop(); });

test("inline creation, profile lookup and title changes persist", async () => {
 for (const suffix of ["/sessions/create", "/sessions/create/v2"]) {
  const id = await create(suffix);
  expect((await read("GET", `/sessions/${id}/inline-agent`)).profile).toEqual(profile);
  expect((await read("GET", `/sessions/${id}/agent`)).agent).toEqual({ type: "inlineAgent", inlineAgent: profile });
  await read("PUT", `/sessions/${id}/title`, "Renamed inline");
  expect((await read("GET", `/sessions/${id}/metadata`)).sessionMetadata.title).toBe("Renamed inline");
  expect((await kvGet<Record<string, any>>("aip-agents", "sessions"))?.[id].title).toBe("Renamed inline");
 }
});

test("sandbox metadata and titles are agent-scoped", async () => {
 const { agentRid } = await read("POST", "/agents/create/v2", { compassName: "Sandbox test", profile });
 const { sessionRid } = await read("PUT", `/sessions/${agentRid}/create-sandbox`, {});
 const metadataPath = `/sessions/${agentRid}/${sessionRid}/metadata`;
 expect((await read("GET", metadataPath)).sessionMetadata.agentRid).toBe(agentRid);
 await read("PUT", `/sessions/${agentRid}/${sessionRid}/title`, { title: "Sandbox title" });
 expect((await read("GET", metadataPath)).sessionMetadata.title).toBe("Sandbox title");
 expect((await call("GET", `/sessions/wrong/${sessionRid}/metadata`)).status).toBe(404);
 expect((await read("GET", `/sessions/${sessionRid}/agent`)).agent.agentRidWithVersion.agentRid).toBe(agentRid);
 await read("DELETE", `/sessions/${agentRid}/${sessionRid}/delete`);
 expect((await call("GET", metadataPath)).status).toBe(404);
});

test("all inline deletion routes remove persisted state and files", async () => {
 for (const tail of ["", "/delete", "/hard-delete"]) {
  const id = await create();
  const deletion = tail === "/hard-delete" ? `/sessions/${id}/hard-delete` : tail === "/delete" ? `/sessions/${id}/delete` : `/sessions/${id}`;
  await read("DELETE", deletion);
  expect((await call("GET", `/sessions/${id}/metadata`)).status).toBe(404);
  expect((await kvGet<Record<string, unknown>>("aip-agents", "sessions"))?.[id]).toBeUndefined();
 }
});

test("filesystem upload preserves bytes and rag context searches stored content", async () => {
 const id = await create();
 const path = `/sessions/${id}/filesystem/files`;
 const bytes = new TextEncoder().encode("flight delay at Oslo");
 expect((await call("PUT", `/sessions/${id}/filesystem/files/upload?filePath=notes.txt&mediaType=text/plain`, {}, bytes)).status).toBe(200);
 expect((await read("GET", `/sessions/${id}/filesystem/files`)).files).toEqual([{ path: "notes.txt", mediaType: "text/plain", size: bytes.length }]);
 const file = await call("PUT", `/sessions/${id}/filesystem/files/read`, { filePath: "notes.txt" });
 expect(file.status).toBe(200);
 expect(await file.text()).toBe("flight delay at Oslo");
 expect((await read("PUT", `/sessions/${id}/rag-context`, { query: "oslo" })).fixedInputContexts).toEqual([{ id: "notes.txt", type: "document", filePath: "notes.txt", text: "flight delay at Oslo" }]);
 expect((await read("PUT", `/sessions/${id}/rag-context`, { query: "absent" })).fixedInputContexts).toEqual([]);
 expect((await call("PUT", `${path}/read`, { filePath: "missing" })).status).toBe(404);
 expect((await call("PUT", `${path}/upload?filePath=../bad`, {}, bytes)).status).toBe(400);
});

test("inline streaming executes the provider and saves its response", async () => {
 const id = await create();
 const model = catalog().find((m) => m.provider.id === "session-live");
 const response = await call("POST", `/sessions/${id}/continue/stream`, { modelRid: model?.rid, messageId: "inline-stream", userInput: { text: "summarize delays" } });
 expect(response.status).toBe(200);
 expect(await response.text()).toBe("Fake claude says: summarize delays");
 const saved = await kvGet<Record<string, any>>("aip-agents", "sessions");
 expect(saved?.[id].nodes["inline-stream"].result.sessionBoard.markdown.markdown).toBe("Fake claude says: summarize delays");
});
