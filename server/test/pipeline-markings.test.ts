import { expect, test } from "bun:test";
import type { Service } from "../router";
import { resources } from "../lib/store";
import eddie from "../services/eddie";
import { aiFdePipelineMarkings as service } from "../services/pipeline-markings";

const call = async (handler: Service, method: string, path: string, body: unknown = {}) => {
	const url = new URL(`http://localhost${path}`);
	const response = await handler.handle({ url, path: url.pathname, method, req: new Request(url, { method }), body: async () => body });
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return { status: response.status, data: await response.json() };
};
test("unmarking settings persist and propagation follows actual graph sources", async () => {
	const created = await call(eddie, "POST", "/eddie/api/pipelines-v2/create", { name: "markings test" });
	const rid = created.data.pipeline.rid;
	const settings = `/ai-fde/api/pipelines-v2/markings/${rid}/settings`;
	const propagation = `/ai-fde/api/pipelines-v2/markings/${rid}/markings-propagation/main`;
	expect((await call(service, "GET", settings)).data.enableUnmarkingInPipeline).toBe(false);
	expect((await call(service, "POST", settings, { newSettings: { enableUnmarkingInPipeline: true, requireReapproval: false } })).data.requireReapproval).toBe(false);
	expect((await call(service, "GET", settings)).data.enableUnmarkingInPipeline).toBe(true);
	const source = resources.find((entry) => entry.type === "dataset");
	if (!source) throw new Error("seeded dataset missing");
	const previous = source.markings;
	source.markings = ["m-a", "m-b"];
	try {
		const result = await call(service, "POST", propagation, {
			backendType: "Spark",
			pipelineSnapshot: { transforms: [{ id: "step", input: source.rid }], targets: [{ id: "output", input: "step" }] },
		});
		expect(result.data.markings.output.resultingCbacMarkings).toEqual(["m-a", "m-b"]);
		expect(result.data.inputsForTargets.output.connectedOnBuilderGraph).toEqual([source.rid]);
		const empty = await call(service, "POST", propagation, { pipelineSnapshot: { targets: [] } });
		expect(empty.data.markings).toEqual({});
	} finally {
		source.markings = previous;
	}
});
