import { afterAll, beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { catalog, removeProvider, saveProvider } from "../lib/llm-providers";
import service from "../services/aip-agents";
import { startFakeProvider } from "./llm-fake-provider";

const call = async (method: string, suffix: string, value: unknown = {}) => {
 const url = new URL(`http://localhost/aip-agents/api${suffix}`);
 const response = await service.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => value });
 if (!response) throw new Error(`Unhandled ${suffix}`);
 return response;
};
const read = async (method: string, suffix: string, value: unknown = {}) => {
 const response = await call(method, suffix, value);
 expect(response.status).toBe(200);
 return response.json();
};
const sse = (events: Array<[string, unknown]>) =>
 events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join("");
const block = (index: number, content_block: unknown, delta: unknown) => [
 ["content_block_start", { type: "content_block_start", index, content_block }],
 ["content_block_delta", { type: "content_block_delta", index, delta }],
 ["content_block_stop", { type: "content_block_stop", index }],
] as Array<[string, unknown]>;
const turns = [
 [...block(1, { type: "tool_use", id: "toolu_1", name: "echo_tool", input: {} }, { type: "input_json_delta", partial_json: '{"parameters":{"city":"Bergen"}}' }), ["message_delta", { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 1 } }]],
 [...block(0, { type: "text", text: "" }, { type: "text_delta", text: "tool done" }), ["message_delta", { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 1 } }]],
] as Array<Array<[string, unknown]>>;
let cursor = 0;
let scripted: ReturnType<typeof Bun.serve>;
let fake: ReturnType<typeof startFakeProvider>;
let sessionRid = "";
let toolSessionRid = "";
beforeAll(async () => {
 scripted = Bun.serve({ port: 0, async fetch(req) {
  if (new URL(req.url).pathname === "/v1/models") return Response.json({ data: [{ id: "scripted" }] });
  await req.json().catch(() => ({}));
  const events = turns[Math.min(cursor++, turns.length - 1)];
  return new Response(sse([["message_start", { type: "message_start", message: { usage: { input_tokens: 1, output_tokens: 0 } } }], ...events, ["message_stop", { type: "message_stop" }]]), { headers: { "content-type": "text/event-stream" } });
 } });
 await saveProvider({ id: "terminal-scripted", name: "Terminal Scripted", type: "anthropic", baseUrl: `http://localhost:${scripted.port}`, apiKey: "test", keyHint: null, models: ["scripted"], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
 fake = startFakeProvider();
 await saveProvider({ id: "terminal-live", name: "Terminal Live", type: "anthropic", baseUrl: fake.url, apiKey: "test", keyHint: null, models: ["fake-claude-agent"], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
 sessionRid = (await read("PUT", "/terminal/sessions", { profile: { systemPrompt: "Help with flight operations" } })).sessionRid;
});
afterAll(async () => { await removeProvider("terminal-live"); await removeProvider("terminal-scripted"); fake.stop(); scripted.stop(true); });

test("terminal get reflects the persisted created session", async () => {
 const session = (await read("GET", `/terminal/sessions/${sessionRid}`)).session;
 expect(session.profile.systemPrompt).toBe("Help with flight operations");
 expect((await kvGet<Record<string, unknown>>("aip-agents", "sessions"))?.[sessionRid]).toBeDefined();
 expect((await call("GET", "/terminal/sessions/unknown")).status).toBe(404);
});

test("supported models read the catalog and v2 filters by input", async () => {
 const model = catalog().find((m) => m.provider.id === "terminal-live");
 const all = await read("GET", "/terminal/supported-models");
 expect(all.modelRids).toContain(model?.rid);
 const filtered = await read("PUT", "/terminal/supported-models-v2", { modelRids: [model?.rid] });
 expect(filtered.modelRids).toEqual([model?.rid]);
 expect((await read("PUT", "/terminal/supported-models-v2", { modelRids: ["missing"] })).models).toEqual([]);
});

test("terminal streaming executes a model and cancel records interrupted output", async () => {
 const model = catalog().find((m) => m.provider.id === "terminal-live");
 const streamed = await call("POST", `/terminal/sessions/${sessionRid}/continue/stream`, { modelRid: model?.rid, messageId: "terminal-turn", userInput: { text: "check Oslo" } });
 expect(await streamed.text()).toBe("Fake claude says: check Oslo");
 const canceled = await read("POST", `/terminal/sessions/${sessionRid}/cancel`, { interruptedOutput: { sessionBoard: { markdown: { markdown: "partial answer" } } }, userInput: { text: "interrupted" } });
 expect(canceled.session.messageCount).toBe(2);
 const saved = await kvGet<Record<string, any>>("aip-agents", "sessions");
 expect(Object.values(saved?.[sessionRid].nodes).some((node: any) => node.result.sessionBoard.markdown.markdown === "partial answer")).toBe(true);
});

test("board resources and handoffs derive from session nodes and tool steps", async () => {
 const scriptedModel = catalog().find((m) => m.provider.id === "terminal-scripted");
 toolSessionRid = (await read("PUT", "/terminal/sessions", { profile: { languageModel: { apiName: scriptedModel?.apiName }, tools: [{ name: "echo tool", typed: { type: "function", function: { functionRid: "smoke", version: "1.0.0" } } }] } })).sessionRid;
 cursor = 0;
 const streamed = await call("POST", `/terminal/sessions/${toolSessionRid}/continue/stream`, { messageId: "tool-turn", userInput: { text: "use the tool", attachedResources: ["ri.compass.main.folder.home", "ri.unknown"] } });
 expect(await streamed.text()).toBe("tool done");
 const boards = await read("POST", `/terminal/sessions/${toolSessionRid}/boards-resources`, { nodeIds: ["tool-turn"] });
 expect(boards.resources.map((r: { rid: string }) => r.rid)).toEqual(["ri.compass.main.folder.home"]);
 expect((await read("POST", `/terminal/sessions/${toolSessionRid}/boards-resources`, { nodeIds: ["nope"] })).resources).toEqual([]);
 const handoff = await read("GET", `/terminal/sessions/${toolSessionRid}/handoff/tool-turn`);
 expect(handoff.handoffId).toBe("tool-turn");
 expect(handoff.sessionBoard.markdown.markdown).toBe("tool done");
 expect((await read("GET", `/terminal/sessions/${toolSessionRid}/handoff/tool-turn/structured-outputs`)).outputs).toEqual([]);
 expect(handoff.outputs).toHaveLength(1);
 expect(JSON.parse(handoff.outputs[0])).toMatchObject({ executionResult: { success: { returnValue: { city: "Bergen" } } } });
 expect((await call("GET", `/terminal/sessions/${toolSessionRid}/handoff/missing`)).status).toBe(404);
});
