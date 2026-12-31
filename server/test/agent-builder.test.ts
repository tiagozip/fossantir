import { expect, test } from "bun:test";
import { resources } from "../lib/store";
import service from "../services/agent-builder";
import engine from "../services/agent-engine";

const call = async (method: string, path: string, value: unknown = {}) => {
 const url = new URL(`http://localhost${path.startsWith("/ai-fde/api") ? path : `/ai-fde/api${path}`}`);
 const response = await service.handle({ req: new Request(url), url, path: url.pathname, method, body: async () => value });
 if (!response) throw new Error(`Unhandled ${path}`);
 return response;
};

test("agent builder persists commits, history, resources and published definitions", async () => {
 const created = await (await call("PUT", "/ai-fde/api/agent", { name: "Order triage agent" })).json();
 const rid = created.agentMetadata.storedAgentRid;
 const branch = { type: "main", main: {} };
 const initial = await (await call("PUT", `/agent/${rid}/branch`, { branch })).json();
 const head0 = initial.data.headCommit.metadata.hash;
 expect((await (await call("PUT", `/agent/${rid}/publish`, { branch, expectedHead: head0 })).json()).type).toBe("notPublishable");
 const referenced = resources[0].rid;
 const committed = await (await call("PUT", `/agent/${rid}/commit`, { branch, expectedHead: head0, message: "Add prompt", agentFunction: { prompt: "Summarize", datasetRid: referenced } })).json();
 const head1 = committed.data.headCommit.metadata.hash;
 expect(head1).not.toBe(head0);
 expect((await call("PUT", `/agent/${rid}/commit`, { branch, expectedHead: head0, agentFunction: { prompt: "Stale" } })).status).toBe(409);
 expect((await (await call("GET", `/agent/${rid}/commit/${head1}`)).json()).data.definition.prompt).toBe("Summarize");
 expect((await (await call("GET", `/agent/${rid}/commit/${head1}/metadata`)).json()).data.parents).toEqual([head0]);
 const history = await (await call("GET", `/agent/${rid}/commit/${head1}/history?pageSize=1`)).json();
 expect(history.data).toHaveLength(1);
 expect(history.data[0].hash).toBe(head1);
 expect(history.nextPageToken).toBe("1");
 const linked = await (await call("PUT", `/agent/${rid}/commit/${head1}/resources`, { branch })).json();
 expect(linked.resources[referenced].rid).toBe(referenced);
 const published = await (await call("PUT", `/agent/${rid}/publish`, { branch, expectedHead: head1 })).json();
 expect(published.type).toBe("success");
 const def = await (await call("GET", `/agent/${rid}/publish/agentDefinition`)).json();
 expect(def).toEqual(published.success.publishedAgent);
 const specUrl = new URL(`http://localhost/agent-engine/api/definitions/${def.agentDefinitionRid}/specs/${def.agentDefinitionVersion}`);
 const spec = await (await engine.handle({ req: new Request(specUrl), url: specUrl, path: specUrl.pathname, method: "GET", body: async () => ({}) }))?.json();
 expect(spec.spec.prompt).toBe("Summarize");
});
