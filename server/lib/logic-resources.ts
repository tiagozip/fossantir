import { readabilityFor } from "./access";

export type LogicFunctionContent = {
	definition?: { id?: string };
	implementation?: { transforms?: unknown[] };
};

type FunctionSource = { logicRid: string; content: LogicFunctionContent };

const ridPattern = /^ri\.[a-z0-9-]+\.[a-z0-9-]*\.[a-z0-9-]+\.[\w.-]+$/;

const mapStrings = (value: unknown, change: (text: string) => string): unknown => {
	if (typeof value === "string") return change(value);
	if (Array.isArray(value)) return value.map((item) => mapStrings(item, change));
	if (!value || typeof value !== "object") return value;
	return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mapStrings(item, change)]));
};

export const referencedRids = (value: unknown) => {
	const found = new Set<string>();
	mapStrings(value, (text) => {
		if (ridPattern.test(text)) found.add(text);
		return text;
	});
	return [...found];
};

export const isModelRid = (rid: string) => rid.startsWith("ri.language-model-service.");

export const replaceRids = <T>(value: T, replacements: Map<string, string>) =>
	mapStrings(value, (text) => replacements.get(text) ?? text) as T;

export const logicFunctionResources = async (
	content: LogicFunctionContent,
	directOnly: boolean,
	sourceOf: (functionRid: string) => FunctionSource | undefined,
) => {
	const readable = await readabilityFor();
	const directDependencies = referencedRids(content).filter(readable);
	const seen = new Set(directDependencies);
	const queue = directOnly ? [] : [...directDependencies];
	for (const rid of queue) {
		const source = sourceOf(rid);
		if (!source || !readable(source.logicRid)) continue;
		for (const next of referencedRids(source.content).filter(readable)) {
			if (seen.has(next)) continue;
			seen.add(next);
			queue.push(next);
		}
	}
	return {
		resources: [...seen],
		directDependencies,
		transitiveDependencies: [...seen].filter((rid) => !directDependencies.includes(rid)),
	};
};
