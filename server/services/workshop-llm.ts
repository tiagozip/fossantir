import { answerText } from "../lib/llm-completion";
import { catalog, loadProviders } from "../lib/llm-providers";
import { conjureErrorResponse } from "../lib/conjure";
import { json, type Service } from "../router";

type Json = Record<string, any>;

const prefix = "/carbon-server/api/llm/v1";

const words = (text: string) => text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
const stop = new Set(["a", "an", "the", "of", "to", "for", "and", "or", "in", "on", "with", "that", "is", "it", "my", "me", "show", "add", "create", "make", "want", "need", "please", "variable", "variables", "widget", "widgets"]);
const keywords = (text: string) => words(text).filter((word) => !stop.has(word));

const camel = (phrase: string) => {
	const parts = words(phrase);
	return parts.map((part, index) => (index === 0 ? part : `${part[0].toUpperCase()}${part.slice(1)}`)).join("");
};

const variableType = (phrase: string) => {
	const tokens = new Set(words(phrase));
	const has = (...names: string[]) => names.some((name) => tokens.has(name));
	if (has("date", "time", "timestamp", "day", "created", "updated", "deadline")) return "timestamp";
	if (has("count", "number", "total", "amount", "price", "quantity", "sum", "average", "score", "age")) return "numeric";
	if (has("flag", "enabled", "active", "is", "has", "toggle", "visible")) return "boolean";
	if (has("list", "array", "tags", "names", "ids")) return "array";
	return "string";
};

const phrases = (prompt: string) => {
	const quoted = [...prompt.matchAll(/["'`]([^"'`]+)["'`]/g)].map((match) => match[1].trim());
	const listed = [...prompt.matchAll(/\b(?:variables?|filters?|fields?)\s+(?:for|named|called|of|:)?\s*([^.;\n]+)/gi)]
		.flatMap((match) => match[1].split(/,|\band\b/))
		.map((part) => keywords(part).join(" "))
		.filter(Boolean);
	return [...new Set([...quoted, ...listed].filter((phrase) => words(phrase).length > 0))];
};

const widgetKinds: Array<{ type: string; hints: string[] }> = [
	{ type: "table", hints: ["table", "list", "rows", "grid", "records"] },
	{ type: "chart", hints: ["chart", "graph", "plot", "trend", "histogram", "bar", "line", "pie"] },
	{ type: "filter", hints: ["filter", "search", "select", "dropdown", "picker"] },
	{ type: "button", hints: ["button", "submit", "action", "click"] },
	{ type: "metric", hints: ["metric", "kpi", "count", "total", "number"] },
	{ type: "text", hints: ["text", "title", "heading", "markdown", "description", "label"] },
];

const kindsIn = (prompt: string) => {
	const tokens = new Set(words(prompt));
	return widgetKinds.filter((kind) => kind.hints.some((hint) => tokens.has(hint) || tokens.has(`${hint}s`))).map((kind) => kind.type);
};

const title = (text: string) => text.replace(/\b\w/g, (letter) => letter.toUpperCase());

const parseJson = (text: string) => {
	const start = text.indexOf("{");
	const end = text.lastIndexOf("}");
	if (start === -1 || end <= start) return undefined;
	try {
		return JSON.parse(text.slice(start, end + 1)) as Json;
	} catch {
		return undefined;
	}
};

const activeModel = async () => {
	await loadProviders();
	return catalog().find((model) => model.provider.type !== "echo");
};

const ask = async (instruction: string, input: Json) => {
	const model = await activeModel();
	if (!model) return undefined;
	try {
		return parseJson(await answerText(model, `${instruction}\nReply with a single JSON object only.\nInput: ${JSON.stringify(input)}`));
	} catch {
		return undefined;
	}
};

const promptOf = (input: Json) => {
	const value = input.prompt ?? input.userPrompt ?? input.query ?? input.question ?? input.description;
	return typeof value === "string" ? value.trim() : "";
};

const invalid = (field: string) => conjureErrorResponse("INVALID_ARGUMENT", undefined, { field });

const generateVariables = async (input: Json) => {
	const prompt = promptOf(input);
	if (!prompt) return invalid("prompt");
	const existing = new Set(((input.existingVariables ?? input.variables ?? []) as Json[]).map((variable) => String(variable?.id ?? variable?.name ?? "")));
	const modelled = await ask('Generate Workshop variables as {"variables":[{"name":string,"type":string}]} for this request.', input);
	const candidates: Json[] = Array.isArray(modelled?.variables)
		? modelled.variables.filter((variable: Json) => typeof variable?.name === "string")
		: phrases(prompt).map((phrase) => ({ name: title(phrase), type: variableType(phrase) }));
	const seen = new Set<string>();
	const variables = candidates.flatMap((candidate) => {
		const id = camel(String(candidate.name));
		if (!id || seen.has(id) || existing.has(id)) return [];
		seen.add(id);
		return [{ id, name: String(candidate.name), type: candidate.type ?? variableType(String(candidate.name)), description: `Generated from: ${prompt}` }];
	});
	return json({ variables });
};

const widgetFor = (type: string, subject: string, variableIds: string[]) => ({
	id: `${type}-${camel(subject) || "widget"}`,
	type,
	title: title(subject || type),
	variableIds: variableIds.filter((id) => words(subject).some((word) => id.toLowerCase().includes(word))),
});

const generateWidgets = async (input: Json) => {
	const prompt = promptOf(input);
	if (!prompt) return invalid("prompt");
	const variableIds = ((input.variables ?? []) as Json[]).map((variable) => String(variable?.id ?? variable?.name ?? variable)).filter(Boolean);
	const modelled = await ask('Generate Workshop widgets as {"widgets":[{"type":string,"title":string}]} for this request.', input);
	if (Array.isArray(modelled?.widgets) && modelled.widgets.length)
		return json({ widgets: modelled.widgets.map((widget: Json) => widgetFor(String(widget.type ?? "text"), String(widget.title ?? widget.type ?? ""), variableIds)) });
	const kinds = kindsIn(prompt);
	const subject = keywords(prompt).filter((word) => !widgetKinds.some((kind) => kind.hints.includes(word.replace(/s$/, "")))).slice(0, 3).join(" ");
	const widgets = (kinds.length ? kinds : ["text"]).map((type) => widgetFor(type, subject || type, variableIds));
	return json({ widgets });
};

const updateWidgets = async (input: Json) => {
	const prompt = promptOf(input);
	const widget = input.widget ?? (Array.isArray(input.widgets) ? input.widgets[0] : undefined);
	if (!prompt) return invalid("prompt");
	if (!widget || typeof widget !== "object") return invalid("widget");
	const modelled = await ask('Update this Workshop widget as {"widget":{...}} following the request.', input);
	if (modelled?.widget && typeof modelled.widget === "object") return json({ widget: { ...widget, ...modelled.widget }, widgets: [{ ...widget, ...modelled.widget }] });
	const updated: Json = { ...widget };
	const rename = /\b(?:rename|retitle|call|title)\b[^"'`]*?(?:to|as)?\s*["'`]([^"'`]+)["'`]/i.exec(prompt) ?? /\b(?:rename|retitle)\b.*?\bto\s+(.+)$/i.exec(prompt);
	if (rename) updated.title = rename[1].trim();
	const kinds = kindsIn(prompt.replace(/\b(?:rename|retitle)\b.*$/i, ""));
	if (/\b(?:make|turn|convert|change)\b/i.test(prompt) && kinds[0]) updated.type = kinds[0];
	updated.updatedFromPrompt = prompt;
	return json({ widget: updated, widgets: [updated] });
};

const select = async (input: Json) => {
	const prompt = promptOf(input);
	const options: Json[] = (input.options ?? input.choices ?? input.candidates ?? []).map((option: unknown) =>
		typeof option === "string" ? { id: option, description: option } : (option as Json),
	);
	if (!prompt) return invalid("prompt");
	if (!options.length) return invalid("options");
	const idOf = (option: Json) => String(option.id ?? option.name ?? option.rid ?? "");
	const modelled = await ask('Pick the best option as {"selected":string} where selected is an option id.', input);
	const chosen = options.find((option) => idOf(option) === modelled?.selected);
	if (chosen) return json({ selected: idOf(chosen), selectedOption: chosen, scores: [] });
	const wanted = new Set(keywords(prompt));
	const scores = options
		.map((option) => {
			const tokens = new Set(keywords(`${idOf(option)} ${option.name ?? ""} ${option.description ?? ""} ${option.title ?? ""}`));
			const overlap = [...wanted].filter((word) => tokens.has(word)).length;
			return { id: idOf(option), score: wanted.size ? overlap / wanted.size : 0 };
		})
		.sort((a, b) => b.score - a.score);
	const best = options.find((option) => idOf(option) === scores[0].id) as Json;
	return json({ selected: scores[0].id, selectedOption: best, scores });
};

export default {
	name: "workshop-llm",
	prefix,
	async handle({ path, method, body }) {
		if (method !== "POST") return undefined;
		const route = path.slice(prefix.length);
		const handlers: Record<string, (input: Json) => Promise<Response>> = {
			"/generateVariables": generateVariables,
			"/generateWidgets": generateWidgets,
			"/updateWidgets": updateWidgets,
			"/select": select,
		};
		const handler = handlers[route];
		if (!handler) return undefined;
		const input = await body();
		if (!input || typeof input !== "object" || Array.isArray(input)) return invalid("body");
		return handler(input);
	},
} satisfies Service;
