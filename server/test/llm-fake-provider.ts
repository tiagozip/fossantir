type Seen = { path: string; auth: string | null; body: Record<string, any> };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const sse = (events: [string, unknown][]) =>
	events
		.map(
			([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`,
		)
		.join("");

const lastUserText = (messages: any[]) => {
	const last = [...messages].reverse().find((m) => m.role === "user");
	if (typeof last?.content === "string") return last.content;
	const block = last?.content?.find((c: any) => c.type === "text");
	return block?.text ?? "";
};

const anthropicEvents = (body: Record<string, any>) => {
	if (
		body.tool_choice?.type === "tool" &&
		!String(body.model).includes("plain")
	) {
		return [
			[
				"message_start",
				{
					type: "message_start",
					message: { usage: { input_tokens: 12, output_tokens: 0 } },
				},
			],
			[
				"content_block_start",
				{
					type: "content_block_start",
					index: 0,
					content_block: {
						type: "tool_use",
						id: "toolu_1",
						name: body.tool_choice.name,
						input: {},
					},
				},
			],
			[
				"content_block_delta",
				{
					type: "content_block_delta",
					index: 0,
					delta: { type: "input_json_delta", partial_json: '{"title":' },
				},
			],
			[
				"content_block_delta",
				{
					type: "content_block_delta",
					index: 0,
					delta: { type: "input_json_delta", partial_json: '"Fake title"}' },
				},
			],
			["content_block_stop", { type: "content_block_stop", index: 0 }],
			[
				"message_delta",
				{
					type: "message_delta",
					delta: { stop_reason: "tool_use" },
					usage: { output_tokens: 7 },
				},
			],
			["message_stop", { type: "message_stop" }],
		];
	}
	const answer = `Fake claude says: ${lastUserText(body.messages ?? [])}`;
	const pieces = [answer.slice(0, 12), answer.slice(12)];
	return [
		[
			"message_start",
			{
				type: "message_start",
				message: { usage: { input_tokens: 20, output_tokens: 0 } },
			},
		],
		[
			"content_block_start",
			{
				type: "content_block_start",
				index: 0,
				content_block: { type: "text", text: "" },
			},
		],
		...pieces.map(
			(text) =>
				[
					"content_block_delta",
					{
						type: "content_block_delta",
						index: 0,
						delta: { type: "text_delta", text },
					},
				] as [string, unknown],
		),
		["content_block_stop", { type: "content_block_stop", index: 0 }],
		[
			"message_delta",
			{
				type: "message_delta",
				delta: { stop_reason: "end_turn" },
				usage: { output_tokens: 9 },
			},
		],
		["message_stop", { type: "message_stop" }],
	];
};

const openAiEvents = (body: Record<string, any>) => {
	if (
		body.tool_choice?.type === "function" &&
		!String(body.model).includes("plain")
	) {
		const name = body.tool_choice.function.name;
		const calls = [
			{
				choices: [
					{
						index: 0,
						delta: {
							role: "assistant",
							tool_calls: [
								{
									index: 0,
									id: "call_1",
									type: "function",
									function: { name, arguments: "" },
								},
							],
						},
					},
				],
			},
			{
				choices: [
					{
						index: 0,
						delta: {
							tool_calls: [
								{ index: 0, function: { arguments: '{"title":"Fake title"}' } },
							],
						},
					},
				],
			},
			{ choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] },
			{
				choices: [],
				usage: {
					prompt_tokens: 15,
					completion_tokens: 6,
					prompt_tokens_details: { cached_tokens: 0 },
				},
			},
		];
		return (
			calls.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("") +
			"data: [DONE]\n\n"
		);
	}
	const answer = `Fake gpt says: ${lastUserText(body.messages ?? [])}`;
	const chunks = [
		{ choices: [{ index: 0, delta: { role: "assistant", content: "" } }] },
		{ choices: [{ index: 0, delta: { content: answer.slice(0, 10) } }] },
		{ choices: [{ index: 0, delta: { content: answer.slice(10) } }] },
		{ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
		{
			choices: [],
			usage: {
				prompt_tokens: 15,
				completion_tokens: 6,
				prompt_tokens_details: { cached_tokens: 0 },
			},
		},
	];
	return (
		chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("") +
		"data: [DONE]\n\n"
	);
};

export type FakeProvider = ReturnType<typeof startFakeProvider>;

export const startFakeProvider = (
	port = 0,
	{ delayMs = 0 }: { delayMs?: number } = {},
) => {
	const seen: Seen[] = [];
	const server = Bun.serve({
		port,
		async fetch(req) {
			const url = new URL(req.url);
			if (delayMs > 0) await sleep(delayMs);
			const body =
				req.method === "POST"
					? ((await req.json().catch(() => ({}))) as Record<string, any>)
					: {};
			seen.push({
				path: url.pathname,
				auth: req.headers.get("authorization") ?? req.headers.get("x-api-key"),
				body,
			});
			if (url.pathname === "/v1/models")
				return Response.json({
					data: [{ id: "fake-claude" }, { id: "fake-claude-haiku" }],
				});
			if (url.pathname === "/v1/messages")
				return new Response(sse(anthropicEvents(body)), {
					headers: { "content-type": "text/event-stream" },
				});
			if (url.pathname === "/v1/chat/completions")
				return new Response(openAiEvents(body), {
					headers: { "content-type": "text/event-stream" },
				});
			if (url.pathname === "/v1/broken")
				return new Response("upstream exploded", { status: 503 });
			return new Response("not found", { status: 404 });
		},
	});
	return {
		url: `http://localhost:${server.port}`,
		seen,
		stop: () => server.stop(true),
	};
};
