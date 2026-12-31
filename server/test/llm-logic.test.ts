import { describe, expect, test, beforeAll, afterAll, mock } from "bun:test";

mock.module("../services/_logic-execution-store", () => ({
	addExecution: () => {},
	executions: [],
}));

mock.module("../lib/llm-providers", () => ({
	catalog: () => [],
	resolveKey: () => "test-key",
	findModel: (apiName: string) => {
		if (apiName === "fake-abcde12345") {
			return {
				apiName,
				modelId: "fake-model",
				provider: {
					id: "fake",
					type: "anthropic",
					baseUrl: fake.url,
				}
			};
		}
		return undefined;
	}
}));

import { executeLogic, type LogicFunction } from "../services/_logic-execution";
import { startFakeProvider } from "./llm-fake-provider";

let fake: any;
beforeAll(async () => {
    fake = await startFakeProvider();
});
afterAll(() => fake.stop());

const fn: LogicFunction = {
	definition: { id: "demo", arguments: { prompt: {} } },
	implementation: {
		transforms: [
			{
				id: "llm_transform",
				transformId: "llmCompletionToLiteral",
				arguments: {
					model: {
						type: "model",
						model: {
							modelIdentifier: { languageModelRid: "ri.language-model-service..language-model.fake-abcde12345" }
						}
					},
					prompts: {
						type: "composite",
						composite: {
							type: "list",
							list: {
								elements: [
									{ type: "reference", reference: { parameterId: "prompt" } }
								]
							}
						}
					}
				}
			}
		],
		outputs: {
			type: "single",
			single: {
				instantiatedTransformId: "llm_transform",
				outputParameterId: "output"
			}
		}
	}
};

describe("LLM Logic execution", () => {
	test("runs llmCompletionToLiteral with fake provider", async () => {
		const result = await executeLogic(fn, {
			prompt: {
				type: "string",
				string: { value: "Hello world" }
			}
		});
		if (result.type !== "success") {
			console.log(JSON.stringify(result, null, 2));
		}
		expect(result.type).toBe("success");
		expect(result.success.returnValue.literal.string?.value).toContain("Fake claude says");
	});
});
