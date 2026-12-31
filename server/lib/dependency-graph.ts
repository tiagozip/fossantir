import { kvGet, kvSet } from "../db";

export type Edge = {
	dependent: string;
	dependency: string;
	tag?: string;
	dependencyVersion?: string;
};

const stored = await kvGet<Edge[]>("fossantir", "dependency-graph");
const edges: Edge[] = Array.isArray(stored) ? stored : [];

const same = (a: Edge, b: Edge) =>
	a.dependent === b.dependent &&
	a.dependency === b.dependency &&
	a.tag === b.tag &&
	a.dependencyVersion === b.dependencyVersion;

export const explicitEdges = () => edges;

export const setDependencies = async (
	dependent: string,
	dependencies: { rid: string; tag?: string; dependencyVersion?: string }[],
) => {
	for (let i = edges.length - 1; i >= 0; i--)
		if (edges[i].dependent === dependent) edges.splice(i, 1);
	for (const { rid, tag, dependencyVersion } of dependencies) {
		const edge = { dependent, dependency: rid, tag, dependencyVersion };
		if (!edges.some((existing) => same(existing, edge))) edges.push(edge);
	}
	await kvSet("fossantir", "dependency-graph", edges);
};
