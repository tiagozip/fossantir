import { expect, test } from "bun:test";
import { modelGraphs, scenarioModel } from "../services/vertex";
import { call } from "./conjure-call";

test("model metadata resolves domains from the located graph", async () => {
	const modelGraphRid = await (await call(modelGraphs, "POST", "/opus-server/api/model-graph", {
		nodes: {}, edges: [], domains: { region: { name: "Shipping region" } },
	})).json();
	const metadata = (rid: string) => call(scenarioModel, "POST", "/opus-server/api/scenario-model/metadata", { modelGraph: { type: "modelGraphRid", modelGraphRid: rid } });
	expect(await (await metadata(modelGraphRid)).json()).toEqual({ type: "success", success: { domains: { region: { id: "region", name: "Shipping region" } } } });
	const otherRid = await (await call(modelGraphs, "POST", "/opus-server/api/model-graph", {
		nodes: {}, edges: [], domains: { country: { id: "destination", name: "Destination" }, invalid: null },
	})).json();
	expect(await (await metadata(otherRid)).json()).toEqual({ type: "success", success: { domains: { destination: { id: "destination", name: "Destination" } } } });
	expect(await (await metadata(modelGraphRid)).json()).toEqual({ type: "success", success: { domains: { region: { id: "region", name: "Shipping region" } } } });
	expect((await (await metadata("unknown")).json()).type).toBe("failed");
});
