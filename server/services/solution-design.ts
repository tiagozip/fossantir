import { demoData, onDemoPurge } from "../lib/demo-data";
import { conjureErrorResponse } from "../lib/conjure";
import { kvGet, kvWriter } from "../db";
import { byRid, me, now, resources } from "../lib/store";
import { json, type Service } from "../router";
import { viewedResources } from "./people";

const prefix = "/solution-design/api";

type DiagramVersion = {
	version: number;
	diagram: { rid: string; diagramMetadata: Record<string, unknown> };
	createdBy: string;
	createdAt: string;
};

type WorkstateEntry = {
	rid: string;
	workstateDiagram: Record<string, unknown>;
	baseVersion: number;
	updatedBy: string;
	updatedAt: string;
};

type PatternEntry = {
	rid: string;
	patternRid: string;
	name: string;
	description: string;
	category: string;
	diagramMetadata: Record<string, unknown>;
	pattern: {
		rid: string;
		name: string;
		description: string;
		diagramMetadata: Record<string, unknown>;
	};
	createdBy: string;
	createdAt: string;
};

type PersistedState = {
	diagrams: Record<string, DiagramVersion[]>;
	workstates: Record<string, WorkstateEntry>;
	patterns: Record<string, PatternEntry>;
	marketplaceDiagrams: Record<string, Record<string, unknown>[]>;
	parents: Record<string, string>;
};

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const diagramMetadata = (value: unknown): Record<string, unknown> | undefined =>
	isObject(value) && isObject(value.diagramMetadata)
		? value.diagramMetadata
		: isObject(value) &&
				isObject(value.diagram) &&
				isObject(value.diagram.diagramMetadata)
			? value.diagram.diagramMetadata
			: isObject(value) &&
					isObject(value.workstateDiagram) &&
					isObject(value.workstateDiagram.diagramMetadata)
				? value.workstateDiagram.diagramMetadata
				: isObject(value) && typeof value.name === "string"
					? value
					: undefined;

const diagramRid = () => `ri.solution-design.main.diagram.${crypto.randomUUID()}`;
const patternRid = () => `ri.solution-design.main.pattern.${crypto.randomUUID()}`;

const defaultDiagramSettings = () => ({
	edgeValidity: true,
	edgeLabels: true,
	edgeFlowAnimation: true,
	showIconsOnly: false,
	minimap: true,
	turnOnAipArchitect: false,
	enableLlmGeneration: false,
	darkMode: false,
});

const componentNode = (
	id: string,
	dataModelNodeType: string,
	name: string,
	description: string,
	x: number,
	y: number,
	groups: Record<string, unknown>[] = [],
) => ({
	id,
	nodeType: {
		type: "foundryComponentNodeType",
		foundryComponentNodeType: {
			dataModelNodeType,
			name,
			description,
			attributes: { groups },
		},
	},
	position: { x, y },
	size: { width: 320, height: 128 },
	tags: [],
});

const groupNode = (
	id: string,
	name: string,
	color: string,
	x: number,
	y: number,
	width: number,
	height: number,
) => ({
	id,
	nodeType: {
		type: "groupNodeType",
		groupNodeType: { name, color },
	},
	position: { x, y },
	size: { width, height },
	zIndex: -1,
	tags: [],
});

const commentNode = (
	id: string,
	description: string,
	x: number,
	y: number,
) => ({
	id,
	nodeType: {
		type: "commentNodeType",
		commentNodeType: { description: `<p>${description}</p>`, color: "#FFF3CD" },
	},
	position: { x, y },
	size: { width: 280, height: 112 },
	tags: [],
});

const labeledEdge = (
	id: string,
	sourceNodeId: string,
	targetNodeId: string,
	label?: string,
) => ({
	id,
	edgeType: {
		type: "labeledEdge",
		labeledEdge: label ? { label } : {},
	},
	sourceNodeId,
	targetNodeId,
});

const alertingMetadataV1 = (): Record<string, unknown> => ({
	name: "Enterprise Ontology & Alerting Architecture",
	description:
		"Initial data pipeline connecting ERP source datasets to Ontology object types.",
	tags: ["ontology", "alerting"],
	backgroundColor: null,
	diagramSettings: defaultDiagramSettings(),
	nodes: [
		componentNode(
			"ri.solution-design.main.node.dataset.10000000-0000-4000-8000-000000000001",
			"dataset",
			"Raw ERP Orders",
			"Ingested order and shipment records from ERP source tables.",
			120,
			220,
		),
		componentNode(
			"ri.solution-design.main.node.builder.10000000-0000-4000-8000-000000000002",
			"builder",
			"Order Normalization Pipeline",
			"Cleanses, deduplicates, and joins raw order feeds.",
			540,
			220,
		),
		componentNode(
			"ri.solution-design.main.node.object.10000000-0000-4000-8000-000000000003",
			"object",
			"Order Alert Object",
			"Ontology object representing high-priority order exceptions.",
			960,
			220,
		),
	],
	edges: [
		labeledEdge(
			"ri.solution-design.main.edge.standard.20000000-0000-4000-8000-000000000001",
			"ri.solution-design.main.node.dataset.10000000-0000-4000-8000-000000000001",
			"ri.solution-design.main.node.builder.10000000-0000-4000-8000-000000000002",
			"Raw feed",
		),
		labeledEdge(
			"ri.solution-design.main.edge.standard.20000000-0000-4000-8000-000000000002",
			"ri.solution-design.main.node.builder.10000000-0000-4000-8000-000000000002",
			"ri.solution-design.main.node.object.10000000-0000-4000-8000-000000000003",
			"Materializes",
		),
	],
});

const alertingMetadataV2 = (): Record<string, unknown> => ({
	name: "Enterprise Ontology & Alerting Architecture",
	description:
		"End-to-end architecture connecting raw operational datasets, Pipeline Builder transforms, Ontology object types, Foundry Rules, and Workshop alerting applications.",
	tags: ["ontology", "alerting", "workshop"],
	backgroundColor: null,
	diagramSettings: defaultDiagramSettings(),
	nodes: [
		groupNode(
			"ri.solution-design.main.node.customGroup.10000000-0000-4000-8000-000000000010",
			"Ingestion & Transformation Layer",
			"#EBF1F5",
			80,
			140,
			840,
			300,
		),
		componentNode(
			"ri.solution-design.main.node.dataset.10000000-0000-4000-8000-000000000001",
			"dataset",
			"Raw ERP Orders",
			"Ingested order and shipment records from ERP source tables.",
			120,
			220,
		),
		componentNode(
			"ri.solution-design.main.node.builder.10000000-0000-4000-8000-000000000002",
			"builder",
			"Order Normalization Pipeline",
			"Cleanses, deduplicates, and joins raw order feeds.",
			540,
			220,
		),
		componentNode(
			"ri.solution-design.main.node.rule_engine.10000000-0000-4000-8000-000000000004",
			"rule_engine",
			"SLA Breach Rule Engine",
			"Evaluates business rules to detect delayed shipments.",
			980,
			120,
		),
		componentNode(
			"ri.solution-design.main.node.object.10000000-0000-4000-8000-000000000003",
			"object",
			"Order Alert Object",
			"Ontology object representing high-priority order exceptions.",
			980,
			320,
		),
		componentNode(
			"ri.solution-design.main.node.action.10000000-0000-4000-8000-000000000005",
			"action",
			"Resolve & Reassign Alert",
			"Writeback action updating alert status, assignee, and resolution notes.",
			1400,
			120,
		),
		componentNode(
			"ri.solution-design.main.node.workshop.10000000-0000-4000-8000-000000000006",
			"workshop",
			"Operations Triage Inbox",
			"Operational Workshop module for triaging and resolving SLA alerts.",
			1400,
			320,
		),
		commentNode(
			"ri.solution-design.main.node.comment.10000000-0000-4000-8000-000000000007",
			"Operators define custom threshold rules in Workshop and review triggered alerts in real time.",
			980,
			500,
		),
	],
	edges: [
		labeledEdge(
			"ri.solution-design.main.edge.standard.20000000-0000-4000-8000-000000000001",
			"ri.solution-design.main.node.dataset.10000000-0000-4000-8000-000000000001",
			"ri.solution-design.main.node.builder.10000000-0000-4000-8000-000000000002",
			"Raw feed",
		),
		labeledEdge(
			"ri.solution-design.main.edge.standard.20000000-0000-4000-8000-000000000002",
			"ri.solution-design.main.node.builder.10000000-0000-4000-8000-000000000002",
			"ri.solution-design.main.node.rule_engine.10000000-0000-4000-8000-000000000004",
			"Clean dataset",
		),
		labeledEdge(
			"ri.solution-design.main.edge.standard.20000000-0000-4000-8000-000000000003",
			"ri.solution-design.main.node.rule_engine.10000000-0000-4000-8000-000000000004",
			"ri.solution-design.main.node.object.10000000-0000-4000-8000-000000000003",
			"Generates alerts",
		),
		labeledEdge(
			"ri.solution-design.main.edge.standard.20000000-0000-4000-8000-000000000004",
			"ri.solution-design.main.node.object.10000000-0000-4000-8000-000000000003",
			"ri.solution-design.main.node.workshop.10000000-0000-4000-8000-000000000006",
			"Binds object set",
		),
		labeledEdge(
			"ri.solution-design.main.edge.standard.20000000-0000-4000-8000-000000000005",
			"ri.solution-design.main.node.action.10000000-0000-4000-8000-000000000005",
			"ri.solution-design.main.node.object.10000000-0000-4000-8000-000000000003",
			"Mutates state",
		),
		labeledEdge(
			"ri.solution-design.main.edge.standard.20000000-0000-4000-8000-000000000006",
			"ri.solution-design.main.node.workshop.10000000-0000-4000-8000-000000000006",
			"ri.solution-design.main.node.action.10000000-0000-4000-8000-000000000005",
			"Invokes action",
		),
	],
});

const supplyChainMetadata = (): Record<string, unknown> => ({
	name: "Supply Chain Digital Twin Architecture",
	description:
		"Real-time ERP and IoT sensor ingestion feeding supply chain ontology objects, Contour analytics, and automated disruption workflows.",
	tags: ["supply-chain", "digital-twin"],
	backgroundColor: null,
	diagramSettings: defaultDiagramSettings(),
	nodes: [
		componentNode(
			"ri.solution-design.main.node.magritte.30000000-0000-4000-8000-000000000001",
			"magritte",
			"ERP & Carrier Data Connection",
			" JDBC and REST syncs from warehouse and carrier systems.",
			100,
			200,
		),
		componentNode(
			"ri.solution-design.main.node.dataset.30000000-0000-4000-8000-000000000002",
			"dataset",
			"Shipment Telemetry Dataset",
			"Canonical table of active shipments, routes, and ETAs.",
			520,
			200,
		),
		componentNode(
			"ri.solution-design.main.node.object.30000000-0000-4000-8000-000000000003",
			"object",
			"Shipment & Facility Objects",
			"Linked Ontology objects modeling the network topology.",
			940,
			120,
		),
		componentNode(
			"ri.solution-design.main.node.contour.30000000-0000-4000-8000-000000000004",
			"contour",
			"Lead-Time Variance Analysis",
			"Interactive Contour board analyzing carrier performance.",
			940,
			300,
		),
		componentNode(
			"ri.solution-design.main.node.workshop.30000000-0000-4000-8000-000000000005",
			"workshop",
			"Control Tower Application",
			"Supply chain command center for rerouting delayed shipments.",
			1360,
			120,
		),
	],
	edges: [
		labeledEdge(
			"ri.solution-design.main.edge.standard.40000000-0000-4000-8000-000000000001",
			"ri.solution-design.main.node.magritte.30000000-0000-4000-8000-000000000001",
			"ri.solution-design.main.node.dataset.30000000-0000-4000-8000-000000000002",
			"Ingests",
		),
		labeledEdge(
			"ri.solution-design.main.edge.standard.40000000-0000-4000-8000-000000000002",
			"ri.solution-design.main.node.dataset.30000000-0000-4000-8000-000000000002",
			"ri.solution-design.main.node.object.30000000-0000-4000-8000-000000000003",
			"Backs object",
		),
		labeledEdge(
			"ri.solution-design.main.edge.standard.40000000-0000-4000-8000-000000000003",
			"ri.solution-design.main.node.dataset.30000000-0000-4000-8000-000000000002",
			"ri.solution-design.main.node.contour.30000000-0000-4000-8000-000000000004",
			"Explores",
		),
		labeledEdge(
			"ri.solution-design.main.edge.standard.40000000-0000-4000-8000-000000000004",
			"ri.solution-design.main.node.object.30000000-0000-4000-8000-000000000003",
			"ri.solution-design.main.node.workshop.30000000-0000-4000-8000-000000000005",
			"Powers UI",
		),
	],
});

const buildPattern = (
	input: Record<string, unknown>,
	rid = patternRid(),
): PatternEntry => {
	const name =
		(typeof input.name === "string" && input.name.trim()) ||
		(typeof input.workflowDescription === "string" &&
			input.workflowDescription.trim()) ||
		(typeof input.prompt === "string" && input.prompt.trim()) ||
		(typeof input.description === "string" && input.description.trim()) ||
		(isObject(input.diagramMetadata) &&
		typeof input.diagramMetadata.name === "string" &&
		input.diagramMetadata.name.trim()
			? input.diagramMetadata.name.trim()
			: "Generated Pattern");
	const description =
		typeof input.description === "string"
			? input.description
			: typeof input.workflowDescription === "string"
				? input.workflowDescription
				: typeof input.prompt === "string"
					? input.prompt
					: "";
	const sourceNodeId =
		"ri.solution-design.main.node.dataset.50000000-0000-4000-8000-000000000001";
	const transformNodeId =
		"ri.solution-design.main.node.builder.50000000-0000-4000-8000-000000000002";
	const objectNodeId =
		"ri.solution-design.main.node.object.50000000-0000-4000-8000-000000000003";
	const workshopNodeId =
		"ri.solution-design.main.node.workshop.50000000-0000-4000-8000-000000000004";
	const metadata: Record<string, unknown> = isObject(input.diagramMetadata)
		? { ...input.diagramMetadata }
		: {
				name,
				description,
				tags: [],
				backgroundColor: null,
				diagramSettings: defaultDiagramSettings(),
				nodes: Array.isArray(input.nodes)
					? input.nodes
					: [
							componentNode(
								sourceNodeId,
								"dataset",
								"Source Dataset",
								"Raw operational data ingested into Foundry.",
								120,
								200,
							),
							componentNode(
								transformNodeId,
								"builder",
								"Transform Pipeline",
								"Cleanses and joins source records.",
								520,
								200,
							),
							componentNode(
								objectNodeId,
								"object",
								"Ontology Object",
								"Core operational object type.",
								920,
								200,
							),
							componentNode(
								workshopNodeId,
								"workshop",
								"Operational Application",
								"Interactive Workshop module for end users.",
								1320,
								200,
							),
						],
				edges: Array.isArray(input.edges)
					? input.edges
					: [
							labeledEdge(
								"ri.solution-design.main.edge.standard.60000000-0000-4000-8000-000000000001",
								sourceNodeId,
								transformNodeId,
								"Transforms",
							),
							labeledEdge(
								"ri.solution-design.main.edge.standard.60000000-0000-4000-8000-000000000002",
								transformNodeId,
								objectNodeId,
								"Materializes",
							),
							labeledEdge(
								"ri.solution-design.main.edge.standard.60000000-0000-4000-8000-000000000003",
								objectNodeId,
								workshopNodeId,
								"Displays",
							),
						],
			};
	return {
		rid,
		patternRid: rid,
		name,
		description,
		category:
			typeof input.category === "string" ? input.category : "WORKFLOW",
		diagramMetadata: metadata,
		pattern: { rid, name, description, diagramMetadata: metadata },
		createdBy: me.id,
		createdAt: now(),
	};
};

const defaultParentRid = () =>
	byRid("ri.compass.main.folder.proj-demo")?.rid ??
	byRid("ri.compass.main.folder.home")?.rid ??
	resources.find(
		(resource) =>
			resource.type === "compass-project" || resource.type === "compass-folder",
	)?.rid ??
	"ri.compass.main.folder.root";

const diagrams = new Map<string, DiagramVersion[]>();
const workstates = new Map<string, WorkstateEntry>();
const patterns = new Map<string, PatternEntry>();
const marketplaceDiagrams = new Map<string, Record<string, unknown>[]>();
const diagramParents = new Map<string, string>();

const syncCompassResource = (
	rid: string,
	metadata: Record<string, unknown>,
	parentRid?: string,
	createdAt = now(),
	updatedAt = createdAt,
) => {
	const name =
		typeof metadata.name === "string" && metadata.name.trim()
			? metadata.name.trim()
			: "Untitled Diagram";
	const description =
		typeof metadata.description === "string" ? metadata.description : "";
	const resolvedParent =
		parentRid && byRid(parentRid)
			? parentRid
			: diagramParents.get(rid) && byRid(diagramParents.get(rid))
				? (diagramParents.get(rid) as string)
				: defaultParentRid();
	diagramParents.set(rid, resolvedParent);
	const existing = byRid(rid);
	if (existing) {
		existing.name = name;
		existing.description = description;
		existing.updatedAt = updatedAt;
		if (parentRid && byRid(parentRid)) existing.parent = parentRid;
	} else {
		resources.push({
			rid,
			name,
			description,
			type: "solution-design-diagram",
			parent: resolvedParent,
			createdBy: me.id,
			createdAt,
			updatedAt,
		});
	}
	viewedResources.set(rid, updatedAt);
};

const savedState = await kvGet<PersistedState>("solution-design", "state");
if (savedState) {
	for (const [rid, versions] of Object.entries(savedState.diagrams ?? {}))
		diagrams.set(rid, versions);
	for (const [rid, workstate] of Object.entries(savedState.workstates ?? {}))
		workstates.set(rid, workstate);
	for (const [rid, pattern] of Object.entries(savedState.patterns ?? {}))
		patterns.set(rid, pattern);
	for (const [key, list] of Object.entries(
		savedState.marketplaceDiagrams ?? {},
	))
		marketplaceDiagrams.set(key, list);
	for (const [rid, parent] of Object.entries(savedState.parents ?? {}))
		diagramParents.set(rid, parent);
}

const DEFAULT_DIAGRAM_RID =
	"ri.solution-design.main.diagram.00000000-0000-4000-8000-000000000001";
const SUPPLY_CHAIN_DIAGRAM_RID =
	"ri.solution-design.main.diagram.00000000-0000-4000-8000-000000000002";
const LEGACY_DEFAULT_RID = "ri.solution-design.main.diagram.default";

const seedDiagramsAndPatterns = () => {
	const t1 = "2025-01-15T10:00:00.000Z";
	const t2 = "2025-01-15T14:30:00.000Z";
	for (const rid of [DEFAULT_DIAGRAM_RID, LEGACY_DEFAULT_RID]) {
		if (!diagrams.has(rid)) {
			diagrams.set(rid, [
				{
					version: 1,
					diagram: { rid, diagramMetadata: alertingMetadataV1() },
					createdBy: me.id,
					createdAt: t1,
				},
				{
					version: 2,
					diagram: { rid, diagramMetadata: alertingMetadataV2() },
					createdBy: me.id,
					createdAt: t2,
				},
			]);
			diagramParents.set(rid, defaultParentRid());
		}
	}

	if (!diagrams.has(SUPPLY_CHAIN_DIAGRAM_RID)) {
		const tSupply = "2025-01-16T09:15:00.000Z";
		diagrams.set(SUPPLY_CHAIN_DIAGRAM_RID, [
			{
				version: 1,
				diagram: {
					rid: SUPPLY_CHAIN_DIAGRAM_RID,
					diagramMetadata: supplyChainMetadata(),
				},
				createdBy: me.id,
				createdAt: tSupply,
			},
		]);
		diagramParents.set(
			SUPPLY_CHAIN_DIAGRAM_RID,
			byRid("ri.compass.main.folder.home")?.rid ?? defaultParentRid(),
		);
	}

	for (const [rid, versions] of diagrams.entries()) {
		if (rid === LEGACY_DEFAULT_RID) continue;
		const first = versions[0];
		const last = versions[versions.length - 1];
		if (!last) continue;
		syncCompassResource(
			rid,
			last.diagram.diagramMetadata,
			diagramParents.get(rid),
			first?.createdAt ?? last.createdAt,
			last.createdAt,
		);
	}

	const seedPatterns: Array<{
		rid: string;
		name: string;
		description: string;
		category: string;
		diagramMetadata: Record<string, unknown>;
	}> = [
		{
			rid: "ri.solution-design.main.pattern.alerting-pipeline",
			name: "Alerting Pipeline",
			description:
				"Data pipeline using Foundry Rules defined by business users in a Workshop module, feeding data into an alert object type.",
			category: "WORKFLOW",
			diagramMetadata: alertingMetadataV2(),
		},
		{
			rid: "ri.solution-design.main.pattern.ontology-data-pipeline",
			name: "Supply Chain Digital Twin",
			description:
				"End-to-end ingestion from external ERP systems through Pipeline Builder into Ontology object types and operational applications.",
			category: "INDUSTRY",
			diagramMetadata: supplyChainMetadata(),
		},
		{
			rid: "ri.solution-design.main.pattern.aip-operational-workflow",
			name: "AIP Operational Triage Workflow",
			description:
				"Combines Ontology objects with AIP Logic functions and Action types to automate exception triage in Workshop.",
			category: "TECHNICAL",
			diagramMetadata: {
				...alertingMetadataV1(),
				name: "AIP Operational Triage Workflow",
				description:
					"Combines Ontology objects with AIP Logic functions and Action types to automate exception triage in Workshop.",
			},
		},
	];

	for (const item of seedPatterns) {
		if (!patterns.has(item.rid)) {
			patterns.set(
				item.rid,
				buildPattern(
					{
						name: item.name,
						description: item.description,
						category: item.category,
						diagramMetadata: item.diagramMetadata,
					},
					item.rid,
				),
			);
		}
	}
};

if (demoData()) seedDiagramsAndPatterns();

const scheduleSave = kvWriter<PersistedState>("solution-design", "state", () => ({
	diagrams: Object.fromEntries(diagrams),
	workstates: Object.fromEntries(workstates),
	patterns: Object.fromEntries(patterns),
	marketplaceDiagrams: Object.fromEntries(marketplaceDiagrams),
	parents: Object.fromEntries(diagramParents),
}));

const latest = (rid: string): DiagramVersion | undefined => {
	const versions = diagrams.get(rid);
	return versions?.[versions.length - 1];
};

const toVersionResponse = (entry: DiagramVersion) => {
	const compassResource = byRid(entry.diagram.rid);
	const versions = diagrams.get(entry.diagram.rid);
	const isLatest =
		versions && versions[versions.length - 1]?.version === entry.version;
	if (
		isLatest &&
		compassResource?.name &&
		entry.diagram.diagramMetadata.name !== compassResource.name
	) {
		entry.diagram.diagramMetadata.name = compassResource.name;
		scheduleSave();
	}
	return {
		diagram: entry.diagram,
		versionMetadata: {
			version: entry.version,
			createdBy: entry.createdBy,
			createdAt: entry.createdAt,
		},
		version: entry.version,
		createdBy: entry.createdBy,
		createdAt: entry.createdAt,
	};
};

export default {
	name: "solution-design",
	prefix,
	async handle({ path, method, url, body }) {
		const route = path.slice(prefix.length);

		if (method === "GET" && route === "/patterns") {
			const persisted = await kvGet<PersistedState>("solution-design", "state");
			const values = persisted?.patterns
				? Object.values(persisted.patterns)
				: [...patterns.values()];
			return json({ values, nextPageToken: null });
		}
		const pattern = route.match(/^\/pattern\/([^/]+)$/);
		if (method === "GET" && pattern) {
			const found = patterns.get(decodeURIComponent(pattern[1]));
			return found
				? json(found)
				: conjureErrorResponse("NOT_FOUND");
		}
		if (
			method === "POST" &&
			(route === "/pattern/generate" || route === "/diagram/generate")
		) {
			const input = await body();
			if (
				route === "/pattern/generate" &&
				!diagramMetadata(input) &&
				typeof input?.prompt !== "string" &&
				typeof input?.workflowDescription !== "string" &&
				typeof input?.description !== "string"
			)
				return conjureErrorResponse("INVALID_ARGUMENT");
			const generated = buildPattern(isObject(input) ? input : {});
			if (route === "/diagram/generate") return json(generated);
			patterns.set(generated.rid, generated);
			scheduleSave();
			return json(generated);
		}

		if (method === "POST" && route === "/diagram/create") {
			const input = await body();
			const metadata = diagramMetadata(input);
			if (
				!metadata ||
				(typeof input.compassParentRid === "string" &&
					!byRid(input.compassParentRid))
			)
				return conjureErrorResponse("INVALID_ARGUMENT");
			const rid = diagramRid();
			const createdAt = now();
			const entry: DiagramVersion = {
				version: 1,
				diagram: { rid, diagramMetadata: metadata },
				createdBy: me.id,
				createdAt,
			};
			diagrams.set(rid, [entry]);
			syncCompassResource(
				rid,
				metadata,
				typeof input.compassParentRid === "string"
					? input.compassParentRid
					: undefined,
				createdAt,
				createdAt,
			);
			scheduleSave();
			return json({
				createdDiagramRid: rid,
				diagram: entry.diagram,
				versionMetadata: {
					version: entry.version,
					createdBy: entry.createdBy,
					createdAt: entry.createdAt,
				},
				version: entry.version,
			});
		}

		if (method === "POST" && route === "/diagram/update") {
			const input = await body();
			const rid =
				isObject(input?.diagram) && typeof input.diagram.rid === "string"
					? input.diagram.rid
					: typeof input?.diagramRid === "string"
						? input.diagramRid
						: typeof input?.rid === "string"
							? input.rid
							: "";
			const metadata = diagramMetadata(input);
			const versions = diagrams.get(rid);
			if (!rid || !metadata || !versions)
				return json(
					{ errorCode: versions ? "INVALID_ARGUMENT" : "NOT_FOUND" },
					{ status: versions ? 400 : 404 },
				);
			const nextVersion = (versions[versions.length - 1]?.version ?? 0) + 1;
			const createdAt = now();
			const entry: DiagramVersion = {
				version: nextVersion,
				diagram: { rid, diagramMetadata: metadata },
				createdBy: me.id,
				createdAt,
			};
			versions.push(entry);
			syncCompassResource(
				rid,
				metadata,
				undefined,
				versions[0]?.createdAt ?? createdAt,
				createdAt,
			);
			scheduleSave();
			return json({
				newDiagramVersion: nextVersion,
				version: nextVersion,
				diagram: entry.diagram,
				versionMetadata: {
					version: entry.version,
					createdBy: entry.createdBy,
					createdAt: entry.createdAt,
				},
			});
		}

		const marketplace = route.match(
			/^\/diagram\/marketplace\/([^/]+)\/productVersionId\/([^/]+)$/,
		);
		if (method === "GET" && marketplace) {
			const [, marketplaceRid, productVersionId] = marketplace.map(
				decodeURIComponent,
			);
			const key = `${marketplaceRid}:${productVersionId}`;
			const persisted = await kvGet<PersistedState>("solution-design", "state");
			return json(persisted?.marketplaceDiagrams?.[key] ?? marketplaceDiagrams.get(key) ?? []);
		}

		const versions = route.match(/^\/diagram\/([^/]+)\/versions$/);
		if (method === "GET" && versions) {
			const list = diagrams.get(decodeURIComponent(versions[1]));
			if (!list) return conjureErrorResponse("NOT_FOUND");
			return json(
				[...list]
					.reverse()
					.map((entry) => ({
						version: entry.version,
						createdBy: entry.createdBy,
						createdAt: entry.createdAt,
					})),
			);
		}

		const diagramVersion = route.match(/^\/diagram\/([^/]+)\/([^/]+)$/);
		if (method === "GET" && diagramVersion) {
			const [, rid, version] = diagramVersion.map(decodeURIComponent);
			const found = diagrams
				.get(rid)
				?.find((item) => String(item.version) === version);
			return found
				? json(toVersionResponse(found))
				: conjureErrorResponse("NOT_FOUND");
		}

		const diagram = route.match(/^\/diagram\/([^/]+)$/);
		if (method === "GET" && diagram) {
			const rid = decodeURIComponent(diagram[1]);
			const found = latest(rid);
			if (!found) return conjureErrorResponse("NOT_FOUND");
			viewedResources.set(rid, now());
			return json(toVersionResponse(found));
		}

		const workstate = route.match(/^\/diagram-workstate\/([^/]+)$/);
		if (workstate && method === "POST") {
			const rid = decodeURIComponent(workstate[1]);
			const input = await body();
			if (!diagramMetadata(input))
				return conjureErrorResponse("INVALID_ARGUMENT");
			const latestVersion = latest(rid)?.version ?? 1;
			const saved: WorkstateEntry = {
				rid,
				workstateDiagram: isObject(input.workstateDiagram)
					? input.workstateDiagram
					: isObject(input.diagram)
						? input.diagram
						: { rid, diagramMetadata: diagramMetadata(input) },
				baseVersion:
					typeof input.baseVersion === "number" && input.baseVersion > 0
						? input.baseVersion
						: latestVersion,
				updatedBy: me.id,
				updatedAt: now(),
			};
			workstates.set(rid, saved);
			scheduleSave();
			return json({ ...saved, success: true });
		}
		if (workstate && method === "GET") {
			const rid = decodeURIComponent(workstate[1]);
			const saved = workstates.get(rid);
			return json(
				saved ?? {
					rid,
					workstateDiagram: null,
					baseVersion: null,
				},
			);
		}
		if (workstate && method === "DELETE") {
			workstates.delete(decodeURIComponent(workstate[1]));
			scheduleSave();
			return new Response(null, { status: 204 });
		}

		return undefined;
	},
} satisfies Service;

onDemoPurge(() => {
	const seeded = [DEFAULT_DIAGRAM_RID, SUPPLY_CHAIN_DIAGRAM_RID, LEGACY_DEFAULT_RID];
	const removed = [...seeded.map((rid) => diagrams.delete(rid)), ...["ri.solution-design.main.pattern.alerting-pipeline", "ri.solution-design.main.pattern.ontology-data-pipeline", "ri.solution-design.main.pattern.aip-operational-workflow"].map((rid) => patterns.delete(rid))];
	if (removed.some(Boolean)) return scheduleSave();
});
