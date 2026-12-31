import "./code-seed";

import { pipelineGraphs } from "../services/eddie";
import { allLinkTypes, allObjectTypes } from "../services/ontology-metadata";
import { readabilityFor } from "./access";
import { filesOf } from "./code-repo";
import { explicitEdges } from "./dependency-graph";
import { byRid, isDataset, objectTypeDefs, resources } from "./store";

export type Edge = {
	from: string;
	to: string;
	kind: "pipeline" | "code" | "ontology" | "backing" | "explicit";
	linkId?: string;
};

const datasetPath = (rid: string) => {
	const names: string[] = [];
	let current = byRid(rid);
	while (current?.parent) {
		names.unshift(current.name);
		current = byRid(current.parent);
	}
	return `/${names.join("/")}`;
};

export const resolveDataset = (reference: string) => {
	if (isDataset(reference)) return reference;
	const wanted = `/${reference.replace(/^\/+|\/+$/g, "")}`;
	const datasets = resources.filter((item) => item.type === "dataset");
	return datasets.find(
		(item) =>
			datasetPath(item.rid) === wanted ||
			`/Foundry${datasetPath(item.rid)}` === wanted,
	)?.rid;
};

const pipelineEdges = (): Edge[] =>
	pipelineGraphs().flatMap(({ snapshot }) => {
		const transforms = new Map<string, Record<string, unknown>>();
		for (const item of Array.isArray(snapshot.transforms)
			? snapshot.transforms
			: [])
			if (item && typeof item.id === "string") transforms.set(item.id, item);
		const targets = Array.isArray(snapshot.targets) ? snapshot.targets : [];
		return targets.flatMap((target) => {
			if (
				!target ||
				typeof target.datasetRid !== "string" ||
				typeof target.input !== "string" ||
				!isDataset(target.datasetRid)
			)
				return [];
			const sources = new Set<string>();
			const seen = new Set<string>();
			const visit = (ref: unknown) => {
				if (typeof ref !== "string" || seen.has(ref)) return;
				seen.add(ref);
				const transform = transforms.get(ref);
				if (!transform) {
					if (isDataset(ref)) sources.add(ref);
					return;
				}
				visit(transform.input);
				visit(transform.left);
				visit(transform.right);
			};
			visit(target.input);
			return [...sources].map((from) => ({
				from,
				to: target.datasetRid as string,
				kind: "pipeline" as const,
			}));
		});
	});

const argument = (kind: "Input" | "Output", text: string) => {
	const found: string[] = [];
	for (const match of text.matchAll(
		new RegExp(`\\b${kind}\\(\\s*(?:\\w+\\s*=\\s*)?["']([^"']+)["']`, "g"),
	))
		found.push(match[1]);
	return found;
};

const codeEdges = (): Edge[] =>
	resources
		.filter((item) => item.type === "code-repository")
		.flatMap((repository) =>
			[...filesOf(repository.rid)]
				.filter(([path]) => path.endsWith(".py"))
				.flatMap(([, content]) =>
					content
						.split(/^(?=@transform)/m)
						.filter((block) => block.startsWith("@transform"))
						.flatMap((block) => {
							const head = block.split(/^def /m)[0];
							const inputs = argument("Input", head)
								.map(resolveDataset)
								.filter((rid): rid is string => !!rid);
							const outputs = argument("Output", head)
								.map(resolveDataset)
								.filter((rid): rid is string => !!rid);
							return inputs.flatMap((from) =>
								outputs.map((to) => ({ from, to, kind: "code" as const })),
							);
						}),
				),
		);

const ontologyEdges = (): Edge[] => {
	const objects = allObjectTypes();
	const known = new Set(objects.map((object) => object.rid));
	const backing = objects
		.filter(
			(object) =>
				isDataset(object.datasetRid) &&
				objectTypeDefs.some((def) => def.datasetRid === object.datasetRid),
		)
		.map((object) => ({
			from: object.datasetRid,
			to: object.rid,
			kind: "backing" as const,
		}));
	const links = allLinkTypes().flatMap((link) => {
		const definition = (
			link as {
				rid: string;
				definition?: {
					oneToMany?: {
						objectTypeRidOneSide: string;
						objectTypeRidManySide: string;
					};
				};
			}
		).definition?.oneToMany;
		if (
			!definition ||
			!known.has(definition.objectTypeRidOneSide) ||
			!known.has(definition.objectTypeRidManySide)
		)
			return [];
		return [
			{
				from: definition.objectTypeRidOneSide,
				to: definition.objectTypeRidManySide,
				kind: "ontology" as const,
				linkId: (link as { rid: string }).rid,
			},
		];
	});
	return [...backing, ...links];
};

const registeredEdges = (): Edge[] =>
	explicitEdges().map((edge) => ({
		from: edge.dependency,
		to: edge.dependent,
		kind: "explicit" as const,
	}));

export const isOntologyRid = (rid: string) =>
	allObjectTypes().some((object) => object.rid === rid);

export const isKnownRid = (rid: string) =>
	!!byRid(rid) || isOntologyRid(rid);

export const lineageEdges = (): Edge[] => {
	const seen = new Set<string>();
	return [
		...pipelineEdges(),
		...codeEdges(),
		...registeredEdges(),
		...ontologyEdges(),
	].filter((edge) => {
		const key = `${edge.from}>${edge.to}`;
		if (edge.from === edge.to || seen.has(key)) return false;
		seen.add(key);
		return true;
	});
};

export const visibleLineageEdges = async (): Promise<Edge[]> => {
	const readable = await readabilityFor();
	return lineageEdges().filter(
		(edge) => readable(edge.from) && readable(edge.to),
	);
};

const adjacency = (edges: Edge[], direction: "up" | "down") => {
	const map = new Map<string, string[]>();
	for (const edge of edges) {
		if (edge.kind === "ontology") continue;
		const [key, value] =
			direction === "down" ? [edge.from, edge.to] : [edge.to, edge.from];
		map.set(key, [...(map.get(key) ?? []), value]);
	}
	return map;
};

export const depths = (
	edges: Edge[],
	roots: string[],
	direction: "up" | "down",
) => {
	const next = adjacency(edges, direction);
	const result = new Map<string, number>(roots.map((rid) => [rid, 0]));
	let frontier = [...roots];
	while (frontier.length) {
		const following: string[] = [];
		for (const rid of frontier)
			for (const neighbour of next.get(rid) ?? []) {
				if (result.has(neighbour)) continue;
				result.set(neighbour, (result.get(rid) ?? 0) + 1);
				following.push(neighbour);
			}
		frontier = following;
	}
	return result;
};

const linkOf = (edge: Edge, own: string) => {
	const other = edge.from === own ? edge.to : edge.from;
	if (edge.kind === "ontology")
		return {
			type: "ontologyLinkV2",
			ontologyLinkV2: {
				objectTypeId: other,
				linkDirection: "UNDIRECTED",
				linkId: edge.linkId,
			},
		};
	return {
		type: "datasetLink",
		datasetLink: {
			resourceIdentifier: other,
			linkDirection: edge.to === own ? "INCOMING" : "OUTGOING",
		},
	};
};

export const linksOf = (edges: Edge[], rid: string) => [
	...edges.filter((edge) => edge.to === rid).map((edge) => linkOf(edge, rid)),
	...edges.filter((edge) => edge.from === rid).map((edge) => linkOf(edge, rid)),
];

export const intersection = (
	edges: Edge[],
	roots: string[],
	type: "BETWEEN" | "ANCESTORS" | "DESCENDANTS",
) => {
	if (type === "ANCESTORS") return [...depths(edges, roots, "up").keys()];
	if (type === "DESCENDANTS") return [...depths(edges, roots, "down").keys()];
	const between = new Set<string>();
	for (const root of roots) {
		const down = depths(edges, [root], "down");
		const others = roots.filter((other) => other !== root);
		const up = depths(edges, others, "up");
		for (const rid of down.keys()) if (up.has(rid)) between.add(rid);
	}
	return [...between];
};
