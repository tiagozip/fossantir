import { chainTo, getRef } from "./contour-paths";

type Parameter = Record<string, unknown>;

type RequiredRequest = {
	analysisRid?: string;
	refId?: { rid?: string } | string;
	nodeId?: string;
};

const idOf = (value: unknown): string | undefined => {
	if (typeof value === "string") return value;
	if (value !== null && typeof value === "object") {
		const id = (value as { id?: unknown }).id;
		return typeof id === "string" ? id : undefined;
	}
	return undefined;
};

export const parameterKey = idOf;

const collect = (
	value: unknown,
	ids: Set<string>,
	texts: string[],
	key?: string,
) => {
	if (typeof value === "string") {
		if (key === "expression") texts.push(value);
		return;
	}
	if (Array.isArray(value)) {
		for (const item of value) collect(item, ids, texts, key);
		return;
	}
	if (value === null || typeof value !== "object") return;
	for (const [name, child] of Object.entries(value)) {
		if (name === "parameterId") {
			const id = idOf(child);
			if (id) ids.add(id);
			continue;
		}
		if (name === "localParametersInfo" || name === "localParametersMap")
			continue;
		collect(child, ids, texts, name);
	}
};

export const requiredParameters = (
	parameters: Parameter[],
	request: RequiredRequest,
) => {
	const rid =
		typeof request.refId === "string" ? request.refId : request.refId?.rid;
	const ref = rid ? getRef(rid) : undefined;
	if (!ref || !request.nodeId) return [];
	const ids = new Set<string>();
	const texts: string[] = [];
	for (const node of chainTo(ref, request.nodeId)) {
		if (node.boardState && (node.boardState as { isDisabled?: boolean }).isDisabled)
			continue;
		collect(node.boardState, ids, texts);
	}
	const text = texts.join("\n");
	return parameters.filter((parameter) => {
		const id = idOf(parameter.id);
		if (id && ids.has(id)) return true;
		const name = parameter.name;
		if (typeof name !== "string" || name === "") return false;
		const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
		return new RegExp(`\\$${escaped}(?![A-Za-z0-9_])`).test(text);
	});
};

export const requiredParametersByNode = (
	parameters: Parameter[],
	requests: RequiredRequest[],
) => {
	const byNode: Record<string, Parameter[]> = {};
	for (const request of requests)
		if (request.nodeId)
			byNode[request.nodeId] = requiredParameters(parameters, request);
	return byNode;
};
