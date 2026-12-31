import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import eddie from "../services/eddie";
import flow from "../services/flow";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (service: typeof flow, path: string, method = "GET", input: unknown = {}) => {
  const url = new URL(`http://localhost${path.startsWith(service.prefix) ? path : `${service.prefix}${path}`}`);
  const response = await dispatch(new Request(url, {
    method,
    headers: { "content-type": "application/json" },
    body: method === "GET" ? undefined : JSON.stringify(input),
  }), url, url.pathname);
  if (!response) throw new Error(`Unhandled ${method} ${path}`);
  return { status: response.status, data: await response.json() };
};

for (const [service, rid, name] of [
  [eddie, "ri.eddie.main.pipeline.workstate-test", "pipeline"],
  [flow, "ri.flow.main.workflow.workstate-test", "workflow"],
] as const) {
  test(`${name} work-state round trips and handles versions`, async () => {
    const sandbox = crypto.randomUUID();
    const base = service === eddie ? `/eddie/api/work-state/${rid}/${sandbox}` : `/flow/api/work-state/${rid}/${sandbox}`;
    const path = base;
    expect((await call(service, path)).data).toBeNull();
    expect((await call(service, path, "POST", {})).status).toBe(400);
    const first = await call(service, path, "POST", { workState: { name: "initial", nodes: [1] } });
    expect(first.status).toBe(200);
    expect(first.data.workState.nodes).toEqual([1]);
    expect((await call(service, path)).data.stateVersion).toBe(first.data.stateVersion);
    expect((await call(service, `/work-state/${rid}/${sandbox}-other`)).data).toBeNull();
    const secondRid = service === eddie ? `ri.eddie.main.pipeline.${crypto.randomUUID()}` : `ri.flow.main.workflow.${crypto.randomUUID()}`;
    const otherPath = `/work-state/${secondRid}/${sandbox}`;
    await call(service, otherPath, "POST", { workState: { name: "independent" } });
    expect((await call(service, otherPath)).data.workState.name).toBe("independent");
    const conflict = await call(service, path, "POST", { previousStateVersion: "stale", workState: { name: "wrong" } });
    expect(conflict.status).toBe(409);
    expect((await call(service, path)).data.workState.name).toBe("initial");
    const updated = await call(service, path, "POST", { previousStateVersion: first.data.stateVersion, workState: { name: "updated" } });
    expect(updated.data.stateVersion).not.toBe(first.data.stateVersion);
    expect((await call(service, path)).data.workState.name).toBe("updated");
    if (service === eddie) {
      expect((await call(service, `/eddie/api/work-state/${rid}/${sandbox}/v2`)).data.workState.name).toBe("updated");
      expect((await kvGet<Record<string, unknown>>("eddie", "pipeline-work-states"))?.[path.slice(service.prefix.length + 12)]).toBeDefined();
    } else {
      expect((await kvGet<{ workState: { name: string } }>("flow-work-state", path.slice(service.prefix.length + 12)))?.workState.name).toBe("updated");
    }
    expect((await call(service, path, "DELETE")).status).toBe(200);
    expect((await call(service, path)).data).toBeNull();
    if (service === flow) expect(await kvGet("flow-work-state", `${rid}/${sandbox}`)).toBeUndefined();
    if (service === eddie) expect((await call(service, `/eddie/api/work-state/${rid}/${sandbox}/v2`)).data).toBeNull();
    expect((await call(service, otherPath)).data.workState.name).toBe("independent");
    await call(service, otherPath, "DELETE");
  });
}
