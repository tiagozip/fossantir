type Json = Record<string, any>;

const textOf = (content: unknown): string => {
	if (typeof content === "string") return content;
	if (Array.isArray(content))
		return content
			.filter((part: Json) => part?.type === "text")
			.map((part: Json) => String(part.text ?? ""))
			.join("");
	return "";
};

const jsonIn = (text: string) => {
	const start = text.indexOf("{");
	const end = text.lastIndexOf("}");
	if (start === -1 || end <= start) return {};
	try {
		return JSON.parse(text.slice(start, end + 1));
	} catch {
		return {};
	}
};

const toolNames = (body: Json) =>
	(body.tools ?? [])
		.map((tool: Json) => tool.function?.name ?? tool.name)
		.filter(Boolean) as string[];

const directive = (text: string, names: string[]) => {
	const match = /\/tool\s+([\w.-]+)/.exec(text);
	if (!match || !names.includes(match[1])) return null;
	return { name: match[1], args: jsonIn(text.slice(match.index)) };
};

const wordCount = (text: string) => text.split(/\s+/).filter(Boolean).length;

export const echoReply = (body: Json) => {
	const messages: Json[] = body.messages ?? [];
	const last = messages.at(-1);
	const names = toolNames(body);
	const forced = body.tool_choice?.function?.name as string | undefined;
	if (last?.role === "tool") {
		const result = textOf(last.content).slice(0, 2000);
		return { text: `tool result: ${result}`, call: null };
	}
	const prompt = textOf(
		[...messages].reverse().find((message) => message.role === "user")
			?.content,
	);
	if (forced)
		return { text: "", call: { name: forced, args: jsonIn(prompt) } };
	const call = directive(prompt, names);
	if (call) return { text: "", call };
	return { text: `echo: ${prompt}`, call: null };
};

export const echoEvents = (body: Json) => {
	const { text, call } = echoReply(body);
	const promptTokens = wordCount(
		(body.messages ?? []).map((m: Json) => textOf(m.content)).join(" "),
	);
	const delta = call
		? {
				tool_calls: [
					{
						index: 0,
						id: `echo_${new Bun.CryptoHasher("sha1")
							.update(JSON.stringify([body.messages?.length, call]))
							.digest("hex")
							.slice(0, 12)}`,
						type: "function",
						function: { name: call.name, arguments: JSON.stringify(call.args) },
					},
				],
			}
		: { content: text };
	return [
		{ choices: [{ index: 0, delta }] },
		{
			choices: [],
			usage: {
				prompt_tokens: promptTokens,
				completion_tokens: wordCount(text) + (call ? 1 : 0),
			},
		},
	];
};
