import { expect, test } from "bun:test";
import { fallbackUser } from "../lib/current-user";
import { saveProvider, removeProvider } from "../lib/llm-providers";
import agentEngine from "../services/agent-engine";

const base = "/agent-engine/api";
const call = async (method: string, path: string, value?: unknown) => {
 const url = new URL(`http://localhost${base}${path}`);
 const response = await agentEngine.handle({path: url.pathname, url, method, req: new Request(url, {method}), body: async () => value ?? {}});
 if (!response) throw new Error(`unhandled ${method} ${path}`);
 return {status: response.status, data: await response.json()};
};

test("tool results update generated tool calls and referenced context", async () => {
 let turn = 0;
 const fake = Bun.serve({port: 7501, fetch: async () => {
  const events = turn++ === 0 ? [
   ["content_block_start", {type: "content_block_start", index: 0, content_block: {type: "tool_use", id: "call1", name: "unknown_tool", input: {}}}],
   ["content_block_stop", {type: "content_block_stop", index: 0}],
  ] : [["content_block_start", {type: "content_block_start", index: 0, content_block: {type: "text", text: "done"}}], ["content_block_stop", {type: "content_block_stop", index: 0}]];
  return new Response([...events, ["message_stop", {type: "message_stop"}]].map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join(""), {headers: {"content-type": "text/event-stream"}});
 }});
 const providerId = "branches-test";
 try {
  await saveProvider({id: providerId, name: providerId, type: "anthropic", baseUrl: `http://localhost:${fake.port}`, apiKey: "fake", keyHint: "fake", models: ["test"], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()});
  const { catalog } = await import("../lib/llm-providers");
  const model = catalog().find((item) => item.provider.id === providerId)?.apiName;
  if (!model) throw new Error("Missing test provider model");
  const created = await call("POST", "/sessions", {arguments: {model}});
  const id = created.data.id;
  await call("POST", `/sessions/${id}/branches/main/messages`, {newMessageId: "user", newMessage: {contextItemIds: []}});
  expect((await call("POST", `/sessions/${id}/branches/main/start`)).status).toBe(200);
  const snapshot = (await call("GET", `/sessions/${id}/snapshots/latest`)).data;
  const messageId = snapshot.toolCalls.call1.messageId;
  expect(typeof messageId).toBe("string");
  expect((await call("POST", `/sessions/${id}/messages/${messageId}/tool-calls/call1/result`, {toolResult: {type: "resolved", resolved: {contextItemIds: ["result1"]}}, newContextItems: [{id: "result1", state: {value: "external result"}}]})).status).toBe(200);
  const updated = (await call("GET", `/sessions/${id}/snapshots/latest`)).data;
  expect(updated.toolCalls.call1.toolCall.result.resolved.contextItemIds).toEqual(["result1"]);
  expect(updated.contextItems.result1.state.value).toBe("external result");
  await call("DELETE", `/sessions/${id}`);
 } finally {
  await removeProvider(providerId);
  fake.stop(true);
 }
});

test("branches persist message edits, context and settings independently", async () => {
 const created = await call("POST", "/sessions", {ownerId: fallbackUser.id, initialAgentState: {tools: []}});
 const id = created.data.sessionRid;
 const snapshot = async () => (await call("GET", `/sessions/${id}/snapshots/latest`)).data;
 expect((await call("GET", `/sessions/${fallbackUser.id}/created`)).data.sessions).toContain(id);
 expect((await call("POST", `/sessions/${id}/branches/main/messages`, {expectedBranchVersion: 0, newMessageId: "m1", newMessage: {contextItemIds: ["item1"]}, contextItems: [{id: "item1", version: 0, state: {type: "literal", literal: {value: {stringValue: "hello"}}}}]})).status).toBe(200);
 expect((await call("POST", `/sessions/${id}/branches/main/messages`, {expectedBranchVersion: 0, newMessageId: "bad", newMessage: {}})).status).toBe(409);
 expect((await call("POST", `/sessions/${id}/branches/main/messages`, {expectedBranchVersion: 1, afterMessageId: "m1", newMessageId: "m2", newMessage: {contextItemIds: []}})).status).toBe(200);
 expect((await call("POST", `/sessions/${id}/branches/main/messages/m2/move`, {expectedBranchVersion: 2})).status).toBe(200);
 expect((await snapshot()).branches.main.messages).toEqual(["m2", "m1"]);
 expect((await call("POST", `/sessions/${id}/branches/main/messages/m2/replace`, {expectedBranchVersion: 3, newMessageId: "m3", newMessage: {contextItemIds: []}})).status).toBe(200);
 expect((await call("POST", `/sessions/${id}/branches/main/messages/m1/remove`, {expectedBranchVersion: 4})).status).toBe(200);
 expect((await snapshot()).branches.main.messages).toEqual(["m3"]);
 expect((await call("POST", `/sessions/${id}/branches/main/message-list`, {expectedBranchVersion: 5, messageIds: []})).status).toBe(200);
 expect((await snapshot()).branches.main.messages).toEqual([]);
 expect((await call("POST", `/sessions/${id}/branches/main/message-list`, {expectedBranchVersion: 6, messageIds: ["m3"]})).status).toBe(200);
 expect((await snapshot()).branches.main.messages).toEqual(["m3"]);
 expect((await call("POST", `/sessions/${id}/branches/main/agent-state`, {expectedBranchVersion: 7, agentState: {tools: ["search"]}})).status).toBe(200);
 expect((await snapshot()).branches.main.agentState.tools).toEqual(["search"]);
 expect((await call("POST", `/sessions/${id}/context-items/item1/state`, {contextItemState: {type: "rendered", rendered: {data: "updated"}}, childContextItems: [{id: "child", version: 0}]})).status).toBe(200);
 expect((await call("GET", `/sessions/${id}/context-items/item1/latest`)).data.state.rendered.data).toBe("updated");
 expect((await snapshot()).contextItems.child.id).toBe("child");
 expect((await call("PUT", `/sessions/${id}/settings`, {temperature: 0.5})).status).toBe(200);
 expect((await snapshot()).settings.temperature).toBe(0.5);
 expect((await call("POST", `/sessions/${id}/branches/main/stop`, {})).status).toBe(200);
 expect((await snapshot()).branchStatuses.main.type).toBe("stopped");
 expect((await call("POST", `/sessions/${id}/branches/main/start`, {})).status).toBe(200);
 expect((await snapshot()).branches.main.messages.length).toBe(2);
 expect((await call("DELETE", `/sessions/${id}`)).status).toBe(200);
 expect((await call("GET", `/sessions/${id}/snapshots/latest`)).status).toBe(404);
 expect((await call("GET", `/sessions/${fallbackUser.id}/created`)).data.sessions).not.toContain(id);
});
