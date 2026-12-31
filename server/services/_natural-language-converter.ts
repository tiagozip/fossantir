import { catalog, loadProviders } from "../lib/llm-providers";
import { functionCatalog } from "../lib/pbx-expressions";
import { listPublishedFunctions } from "./function-registry";

type Node = { id?: string; transformId?: string; name?: string; displayName?: string; arguments?: unknown };
type Snapshot = { transforms?: Node[]; targets?: Node[] };
type Request = {
	query?: string | { query?: string };
	timestamps?: string[];
	pipeline?: Snapshot;
	snapshot?: Snapshot;
	oldSnapshot?: Snapshot;
	newSnapshot?: Snapshot;
	nodeToExplain?: { transform?: { id?: string }; pipelineTarget?: { id?: string } };
	userProposal?: string;
	name?: string;
	limitResultLength?: number;
};

const success = (value: unknown) => ({ type: "success", success: value });
const failure = (message: string) => ({ type: "error", error: { type: "generic", generic: { message } } });
const queryOf = (request: Request) => (typeof request.query === "string" ? request.query : request.query?.query ?? "").trim();
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const timestampPatterns: [RegExp, string][] = [
	[/^\d{4}-\d{2}-\d{2}$/, "yyyy-MM-dd"],
	[/^\d{4}\/\d{2}\/\d{2}$/, "yyyy/MM/dd"],
	[/^\d{2}\/\d{2}\/\d{4}$/, "MM/dd/yyyy"],
	[/^\d{2}\/\d{2}\/\d{4}$/, "dd/MM/yyyy"],
	[/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/, "yyyy-MM-dd HH:mm:ss"],
	[/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/, "yyyy-MM-dd'T'HH:mm:ssX"],
	[/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/, "yyyy-MM-dd'T'HH:mm:ss.SSSX"],
];

export const naturalLanguage = async (operation: string, request: Request) => {
	const query = queryOf(request);
	if (operation === "aip-enabled") {
		await loadProviders();
		return { aipEnabled: catalog().length > 0, enabledFeatures: ["proposalDescription", "suggestions"], disabledFeatures: ["generatePipeline"] };
	}
	if (operation === "get-timestamp-formats") {
		const samples = request.timestamps ?? [];
		const formats = timestampPatterns.filter(([pattern]) => samples.length > 0 && samples.every((sample) => pattern.test(sample))).map(([, format]) => format);
		return formats.length ? success({ formats }) : failure("No supported timestamp format matches every sample");
	}
	if (operation === "get-regex") {
		const literal = query.match(/^(starts? with|ends? with|contains|exactly)\s+["']?(.*?)["']?$/i);
		if (literal) {
			const mode = literal[1].toLowerCase();
			const text = escaped(literal[2]);
			return success({
				regex: `${mode.startsWith("start") || mode === "exactly" ? "^" : ""}${text}${mode.startsWith("end") || mode === "exactly" ? "$" : ""}`,
				explanation: `Matches text that ${mode === "exactly" ? "is exactly" : mode} ${JSON.stringify(literal[2])}.`,
			});
		}
		if (/^(only )?(digits|numbers)( only)?$/i.test(query))
			return success({ regex: "^\\d+$", explanation: "Matches one or more digits and nothing else." });
		if (/^(only )?(letters|alphabetic)( only)?$/i.test(query))
			return success({ regex: "^[A-Za-z]+$", explanation: "Matches one or more ASCII letters and nothing else." });
		if (/^email( addresses?)?$/i.test(query))
			return success({
				regex: "^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$",
				explanation: "Matches an email-like string with an @ sign and a dotted domain, without whitespace.",
			});
		return failure("Supported requests: starts with, ends with, contains, exactly, digits, letters, email");
	}
	if (operation === "get-coordinate-reference-system") {
		const known = /(?:EPSG\s*:?\s*)?(4326)\b|WGS\s*84|latitude.*longitude/i.test(query) ? "EPSG:4326"
			: /(?:EPSG\s*:?\s*)?(3857)\b|web mercator|pseudo.mercator/i.test(query) ? "EPSG:3857" : undefined;
		return known ? success({ crs: known }) : failure("Unknown coordinate reference system; use an EPSG code or WGS84/Web Mercator");
	}
	if (operation === "search-expressions") {
		const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
		return { results: functionCatalog().filter((entry) => terms.every((term) => `${entry.name} ${entry.category}`.toLowerCase().includes(term))) };
	}
	if (operation === "search-functions") return { results: listPublishedFunctions(query) };
	if (operation === "search-pipeline") {
		const snapshot = request.snapshot ?? {};
		const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
		const match = (node: Node) => terms.length > 0 && terms.every((term) => JSON.stringify(node).toLowerCase().includes(term));
		return { matches: [
			...(snapshot.transforms ?? []).filter(match).map((node) => ({ nodeId: { type: "transform", transform: { id: node.id } } })),
			...(snapshot.targets ?? []).filter(match).map((node) => ({ nodeId: { type: "pipelineTarget", pipelineTarget: { id: node.id } } })),
		] };
	}
	if (operation === "explain-v2") {
		const id = request.nodeToExplain?.transform?.id;
		const nodes = (request.pipeline?.transforms ?? []).filter((node) => !id || node.id === id);
		const explanation = nodes.map((node) => `${node.name ?? node.id}: apply ${node.transformId ?? "transform"} with ${Object.keys(node.arguments ?? {}).join(", ") || "no arguments"}.`).join(" ");
		return { explanation: request.limitResultLength ? explanation.split(/\s+/).slice(0, request.limitResultLength).join(" ") : explanation };
	}
	if (operation === "proposal-description") {
		const before = new Map((request.oldSnapshot?.transforms ?? []).map((node) => [node.id, node]));
		const after = new Map((request.newSnapshot?.transforms ?? []).map((node) => [node.id, node]));
		const added = [...after.keys()].filter((id) => !before.has(id)).length;
		const removed = [...before.keys()].filter((id) => !after.has(id)).length;
		const changed = [...after].filter(([id, node]) => before.has(id) && JSON.stringify(node) !== JSON.stringify(before.get(id))).length;
		const description = `${request.userProposal ?? request.name ?? "Pipeline changes"}: add ${added}, remove ${removed}, modify ${changed} transforms.`;
		return { proposalDescription: description, description };
	}
	return undefined;
};
