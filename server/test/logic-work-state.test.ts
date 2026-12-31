import { expect, test } from "bun:test";
import service from "../services/logic-work-state";

const call = async (method: string, path: string, value: unknown = {}) => {
 const url = new URL(`http://localhost/ai-fde/api${path}`);
 const response = await service.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => value });
 if (!response) throw new Error(`Unhandled ${path}`);
 return response;
};

test("reads and deletes saved work state by logic and sandbox", async () => {
 const logic = crypto.randomUUID();
 const draft = `/logic-work-state/${logic}/sandbox-a`;
 const other = `/logic-work-state/${logic}/sandbox-b`;
 const input = { logicWorkState: { text: "draft one", nodes: ["node-a"] } };
 const created = await (await call("POST", draft, input)).json();
 await call("PUT", other, { logicWorkState: { text: "other" } });
 const read = await call("GET", draft);
 expect(read.status).toBe(200);
 expect(await read.json()).toEqual({ stateVersion: created.stateVersion, logicWorkState: input.logicWorkState });
 expect((await call("DELETE", draft)).status).toBe(200);
 expect(await (await call("GET", draft)).json()).toBeNull();
 expect((await (await call("GET", other)).json()).logicWorkState.text).toBe("other");
 await call("DELETE", other);
});
