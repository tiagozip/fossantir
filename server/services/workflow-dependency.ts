import { authorize } from "../lib/access";
import { lineageEdges } from "../lib/dataset-lineage";
import { json, type Service } from "../router";

type Node = { id: string; entity?: { type?: string; [key: string]: unknown } };
const ridOf = (node: Node) => {
	const entity = node.entity;
	if (!entity || typeof entity !== "object") return node.id;
	const value = entity[entity.type ?? ""];
	if (typeof value === "string") return value;
	if (value && typeof value === "object") {
		const record = value as Record<string, unknown>;
		return String(record.rid ?? record.datasetRid ?? node.id);
	}
	return node.id;
};

const prefix = "/flow/api/workflow-dependency";
export default {
	name: "workflow-dependency",
	prefix,
	async handle({ path, method, body }) {
		if (method !== "POST") return undefined;
		const rest = path.slice(prefix.length);
		if (rest !== "/nodeProvenance" && rest !== "/propertyProvenance") return undefined;
		const input = await body();
		const nodes: Node[] = rest === "/nodeProvenance" ? input.nodes : [input.node];
		if (!Array.isArray(nodes) || nodes.some((node) => !node || typeof node.id !== "string"))
			return json({ errorName: "Default:InvalidArgument", parameters: { message: "nodes must contain ids" } }, 400);
		const results = await Promise.all(lineageEdges().filter((edge) => nodes.some((node) => [edge.from, edge.to].includes(ridOf(node)))).map(async (edge) => {
			const decisions = await Promise.all([authorize(edge.from), authorize(edge.to)]);
			return decisions.every((decision) => decision.allowed) ? [{ dependency: edge.from, dependent: edge.to }] : [];
		}));
		const edges = results.flat();
		const dependencies: Record<string, unknown[]> = {};
		const dependents: Record<string, unknown[]> = {};
		for (const node of nodes) {
			const rid = ridOf(node);
			dependencies[node.id] = edges.filter((edge) => edge.dependent === rid).map((edge) => ({ dependency: { type: "unredacted", unredacted: { type: "dataset", dataset: { rid: edge.dependency } } }, dependent: { type: "unredacted", unredacted: { type: "dataset", dataset: { rid } } }, isHidden: false }));
			dependents[node.id] = edges.filter((edge) => edge.dependency === rid).map((edge) => ({ dependency: { type: "unredacted", unredacted: { type: "dataset", dataset: { rid } } }, dependent: { type: "unredacted", unredacted: { type: "dataset", dataset: { rid: edge.dependent } } }, isHidden: false }));
		}
		return json(rest === "/propertyProvenance" ? { dependents } : { dependencies, dependents, trashedResources: [] });
	},
} satisfies Service;
