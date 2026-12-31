import { expect, test } from "bun:test";
import { type ConnectorKind, registerKind } from "../lib/connectors";
import { conjureRequest as call } from "./helpers/conjure-request";

let release: () => void = () => {};
registerKind({
	id: "running-status-test" as ConnectorKind["id"],
	name: "running status test",
	description: "waits until released",
	configFields: [],
	pull: async () => {
		await new Promise<void>((resolve) => {
			release = resolve;
		});
		return [{ id: 1 }];
	},
});

test("an agent sees only running extracts from its assigned sources", async () => {
	const agent = await (await call("POST", "/magritte-coordinator/api/agents", { name: "runner" })).json();
	const other = await (await call("POST", "/magritte-coordinator/api/agents", { name: "other" })).json();
	const source = await (
		await call("POST", "/magritte-coordinator/api/sources", {
			name: "slow",
			sourceType: "running-status-test",
			agentRids: [agent.rid],
		})
	).json();
	const rid = `ri.magritte.main.extract.${crypto.randomUUID()}`;
	await call("POST", `/magritte-coordinator/api/extract-store/extract/${rid}/runner`, {
		name: "slow",
		sourceRid: source.rid,
		kind: "running-status-test",
		config: {},
	});
	const started = await (await call("POST", `/magritte-coordinator/api/extract-store/extract/${rid}/run`, {})).json();
	const path = `/magritte-coordinator/api/extract-status/agent/${agent.rid}/running-only`;
	const running = await (await call("GET", path)).json();
	expect(running).toHaveLength(1);
	expect(running[0].trackingInfo).toEqual({ runId: started.runId, extractId: rid, agentId: agent.rid });
	expect(running[0].statuses[0].status.type).toBe("fetchingData");
	expect(await (await call("GET", `/magritte-coordinator/api/extract-status/agent/${other.rid}/running-only`)).json()).toEqual([]);
	release();
	const deadline = Date.now() + 5000;
	while (Date.now() < deadline) {
		const remaining = await (await call("GET", path)).json();
		if (remaining.length === 0) break;
		await Bun.sleep(10);
	}
	expect(await (await call("GET", path)).json()).toEqual([]);
	expect((await call("GET", "/magritte-coordinator/api/extract-status/agent/missing/running-only")).status).toBe(404);
});
