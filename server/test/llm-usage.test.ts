import { expect, test } from "bun:test";
import { recordLlmUsage } from "../lib/llm-usage";
import { dispatch, loadServices } from "../router";

await loadServices();

const call = async (path: string, payload: unknown) => {
	const url = new URL(`http://localhost/language-model-service/api${path}`);
	const response = await dispatch(new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) }), url, url.pathname);
	expect(response?.status).toBe(200);
	return await response?.json();
};

test("LLM usage groups recorded events by model, project, resource and user", async () => {
	const enrollment = "ri.control-panel.main.enrollment.fossantir";
	const id = crypto.randomUUID();
	const model = `ri.language-model-service..language-model.${id}`;
	const project = `ri.compass.main.project.${id}`;
	const resource = `ri.foundry.main.dataset.${id}`;
	const user = `user-${id}`;
	const request = { dateRange: { periodStart: "2020-01-01T00:00:00Z", periodEnd: "2090-01-01T00:00:00Z", bucketPeriod: "DAY" } };
	await recordLlmUsage({ enrollmentRid: enrollment, languageModelRid: model, projectRid: project, resourceRid: resource, userId: user, providerId: "echo", modelApiName: id, modelId: "echo", inputTokens: 11, outputTokens: 7, status: "ok" });
	const models = await call(`/llm/usage/${enrollment}/language-models`, request);
	const modelUsage = models.usage.find((item: { rid: string }) => item.rid === model);
	expect(modelUsage.timeseries[0].data.sum.inputTokens).toBe(11);
	const projects = await call(`/llm/usage/${enrollment}/${model}/projects`, request);
	expect(projects.usage.find((item: { rid: string }) => item.rid === project).timeseries[0].data.sum.outputTokens).toBe(7);
	const resources = await call(`/llm/usage/${enrollment}/${model}/resources`, { ...request, resourceRids: [resource] });
	expect(resources.usage.map((item: { rid: string }) => item.rid)).toContain(resource);
	const withinProject = await call(`/llm/usage/${enrollment}/${model}/project/${project}/resources`, request);
	expect(withinProject.usage[0].rid).toBe(resource);
	const users = await call(`/llm/usage/${enrollment}/${model}/users`, request);
	expect(users.usage.find((item: { rid: string }) => item.rid === user).timeseries[0].data.sum.requests).toBe(1);
	expect((await call(`/llm/usage/${enrollment}/${model}/project/missing/resources`, request)).usage).toEqual([]);
	expect((await call(`/llm/usage/${enrollment}/${model}/resources`, { ...request, resourceRids: ["other"] })).usage).toEqual([]);
	await recordLlmUsage({ enrollmentRid: enrollment, languageModelRid: model, projectRid: project, resourceRid: resource, userId: user, providerId: "echo", modelApiName: id, modelId: "echo", inputTokens: 5, outputTokens: 0, status: "error" });
	const updated = await call(`/llm/usage/${enrollment}/language-models`, { ...request, languageModelRids: [model] });
	expect(updated.usage[0].timeseries[0].data.sum).toMatchObject({ requests: 1, errors: 1, inputTokens: 16, outputTokens: 7 });
});
