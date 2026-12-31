import { expect, test } from "bun:test";
import { wellKnownApiName } from "../lib/llm-providers";

test("maps provider model ids to the well-known api names Pilot looks up", () => {
	expect(wellKnownApiName("claude-sonnet-4-6")).toBe("AnthropicClaude_4_6_Sonnet");
	expect(wellKnownApiName("claude-opus-4-20250514")).toBe("AnthropicClaude_4_Opus");
	expect(wellKnownApiName("claude-3-5-haiku-20241022")).toBe(
		"AnthropicClaude_3_5_Haiku",
	);
	expect(wellKnownApiName("anthropic/claude-haiku-4.5")).toBe(
		"AnthropicClaude_4_5_Haiku",
	);
	expect(wellKnownApiName("claude-sonnet-4-0")).toBe("AnthropicClaude_4_Sonnet");
	expect(wellKnownApiName("us.anthropic.claude-sonnet-4-5-20250929-v1:0")).toBe("AnthropicClaude_4_5_Sonnet");
	expect(wellKnownApiName("gpt-5.5")).toBe("GPT_5_5");
	expect(wellKnownApiName("gpt-5-mini")).toBe("GPT_5_mini");
	expect(wellKnownApiName("gpt-5-6-sol")).toBe("GPT_5_6_SOL");
	expect(wellKnownApiName("gpt-5.6-terra")).toBe("GPT_5_6_TERRA");
	expect(wellKnownApiName("gpt-5-6-luna-2026-11-28")).toBe("GPT_5_6_LUNA");
	expect(wellKnownApiName("gpt-5-3-codex")).toBe("GPT_5_3_Codex");
	expect(wellKnownApiName("gpt-5-codex")).toBe("GPT_5_codex");
	expect(wellKnownApiName("llama-3")).toBeNull();
});
