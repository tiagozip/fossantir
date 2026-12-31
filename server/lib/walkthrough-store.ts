import { demoData, onDemoPurge } from "./demo-data";
import { kvGet, kvWriter } from "../db";
import { currentUser } from "./current-user";
import { bare } from "./own-keys";
import { byRid, me, now, resources } from "./store";

export type WalkthroughIcon =
	| {
			type: "blueprint";
			blueprint: { color: string; locator: string };
	  }
	| {
			type: "custom";
			custom: { image?: string; base64Image?: string };
	  };

export type WalkthroughLinkedAsset =
	| {
			type: "rid";
			rid: {
				name?: string;
				rid: string;
				queryParams?: Record<string, string>;
				subPath?: string;
			};
	  }
	| {
			type: "app";
			app: { appId: string };
	  }
	| {
			type: "workshopModule";
			workshopModule: {
				workshopResource: {
					name?: string;
					rid: string;
					queryParams?: Record<string, string>;
					subPath?: string;
				};
				highlightedComponents: { internalId: string; type: "internalId" }[];
				workshopState: Record<string, unknown>;
				tasks: unknown[];
			};
	  }
	| {
			type: "solutionDesignDiagram";
			solutionDesignDiagram: {
				solutionDesignResource: {
					rid: string;
					queryParams?: Record<string, string>;
					subPath?: string;
				};
				highlightedNodes: string[];
			};
	  }
	| {
			type: "objectType";
			objectType: {
				applicationLink: string;
				rid: string;
			};
	  };

export type WalkthroughStep = {
	id: string;
	name: Record<string, string>;
	description: Record<string, string>;
	documentation?: Record<string, string>;
	linkedAssets: WalkthroughLinkedAsset[];
	relatedQuestions: Record<string, string>[];
};

export type WalkthroughDefinition = {
	name: Record<string, string>;
	description: Record<string, string>;
	overview?: Record<string, string>;
	linkedAssets: WalkthroughLinkedAsset[];
	settings: {
		defaultLocale: string;
		published: boolean;
		complianceSettings?: Record<string, unknown>;
	};
	steps: WalkthroughStep[];
	icon?: WalkthroughIcon;
	textReferencedAssets?: Record<string, unknown>;
};

export type WalkthroughStatusWire =
	| { __typename: "AipAssistWalkthroughNotStarted" }
	| { __typename: "AipAssistWalkthroughInProgress"; currentStepId: string }
	| { __typename: "AipAssistWalkthroughPaused"; currentStepId: string }
	| { __typename: "AipAssistWalkthroughQuit"; currentStepId: string }
	| { __typename: "AipAssistWalkthroughCompleted"; completedTime: string };

export type WalkthroughUserMetricEntry = {
	userId: string;
	startedTime: string | null;
	lastInteraction: string | null;
	hasAcknowledgedMetricsCompliance: boolean;
	status: WalkthroughStatusWire;
};

type State = {
	definitions: Record<string, WalkthroughDefinition>;
	metrics: Record<string, Record<string, WalkthroughUserMetricEntry>>;
};

export const WELCOME_WALKTHROUGH_RID = "ri.aip-assist.main.walkthrough.welcome";

const defaultWelcomeDefinition = (): WalkthroughDefinition => ({
	name: { en: "Welcome to fossantir" },
	description: {
		en: "Interactive onboarding walkthrough for datasets and flight operations.",
	},
	overview: {
		en: "Learn how to explore datasets, inspect flight schemas, and navigate applications in fossantir.",
	},
	linkedAssets: [
		{
			type: "rid",
			rid: {
				rid: "ri.foundry.main.dataset.flights",
				queryParams: {},
			},
		},
		{
			type: "rid",
			rid: {
				rid: "ri.foundry.main.dataset.airports",
				queryParams: {},
			},
		},
		{
			type: "app",
			app: { appId: "aip-assist-tutorials-app" },
		},
	],
	settings: {
		defaultLocale: "en",
		published: true,
		complianceSettings: {},
	},
	steps: [
		{
			id: "step-explore-flights",
			name: { en: "Explore the flights dataset" },
			description: {
				en: "Open the `flights` dataset in the Demo Project to inspect arrival and departure delays.",
			},
			documentation: {
				en: "The flights dataset contains flight_id, origin, dest, delay_min, and date columns.",
			},
			linkedAssets: [
				{
					type: "app",
					app: { appId: "aip-assist-tutorials-app" },
				},
				{
					type: "rid",
					rid: {
						rid: "ri.foundry.main.dataset.flights",
						queryParams: {},
					},
				},
			],
			relatedQuestions: [
				{ en: "How do I filter flights by delay?" },
			],
		},
		{
			id: "step-inspect-airports",
			name: { en: "Review airport reference data" },
			description: {
				en: "Check the `airports` dataset to see airport codes, cities, and coordinates.",
			},
			linkedAssets: [
				{
					type: "app",
					app: { appId: "aip-assist-tutorials-app" },
				},
				{
					type: "rid",
					rid: {
						rid: "ri.foundry.main.dataset.airports",
						queryParams: {},
					},
				},
			],
			relatedQuestions: [
				{ en: "Which airports are included in the demo dataset?" },
			],
		},
	],
	icon: {
		type: "blueprint",
		blueprint: { color: "#2d72d2", locator: "learning" },
	},
	textReferencedAssets: {},
});

const persisted: State = (await kvGet<State>("aip-assist", "walkthroughs")) ?? {
	definitions: {},
	metrics: {},
};

persisted.definitions = bare(persisted.definitions);
persisted.metrics = bare(persisted.metrics);
for (const key of Object.keys(persisted.metrics))
	persisted.metrics[key] = bare(persisted.metrics[key]);

if (demoData() && (
	!persisted.definitions["ri.aip-assist.main.walkthrough.welcome"] ||
	!Array.isArray(
		persisted.definitions["ri.aip-assist.main.walkthrough.welcome"]?.steps?.[0]
			?.relatedQuestions,
	) ||
	persisted.definitions["ri.aip-assist.main.walkthrough.welcome"]?.steps?.[0]
		?.linkedAssets?.[0]?.type !== "app")
) {
	persisted.definitions["ri.aip-assist.main.walkthrough.welcome"] =
		defaultWelcomeDefinition();
}

if (demoData() && !byRid("ri.aip-assist.main.walkthrough.welcome")) {
	const timestamp = now();
	resources.push({
		rid: "ri.aip-assist.main.walkthrough.welcome",
		name: "Welcome to fossantir",
		type: "aip-assist-walkthrough",
		parent: "ri.compass.main.folder.proj-demo",
		createdBy: me.id,
		createdAt: timestamp,
		updatedAt: timestamp,
		description:
			"Interactive onboarding walkthrough for datasets and flight operations.",
	});
}

export const saveWalkthroughState = kvWriter(
	"aip-assist",
	"walkthroughs",
	() => persisted,
);

const defaultDefinitionFor = (name: string, description = ""): WalkthroughDefinition => ({
	name: { en: name },
	description: description ? { en: description } : {},
	linkedAssets: [],
	settings: {
		defaultLocale: "en",
		published: false,
	},
	steps: [],
	icon: {
		type: "blueprint",
		blueprint: { color: "#2d72d2", locator: "learning" },
	},
	textReferencedAssets: {},
});

export const getWalkthroughDefinition = (
	rid: string,
): WalkthroughDefinition | undefined => {
	const existing = persisted.definitions[rid];
	if (existing) return existing;
	const res = byRid(rid);
	if (res?.type === "aip-assist-walkthrough") {
		const created = defaultDefinitionFor(res.name, res.description ?? "");
		persisted.definitions[rid] = created;
		saveWalkthroughState();
		return created;
	}
	return undefined;
};

export const loadWalkthroughDefinitions = async (
	rids: string[],
): Promise<Record<string, WalkthroughDefinition>> => {
	const stored = await kvGet<State>("aip-assist", "walkthroughs");
	const found: Record<string, WalkthroughDefinition> = {};
	for (const rid of rids) {
		const definition =
			stored?.definitions?.[rid] ?? getWalkthroughDefinition(rid);
		if (definition) found[rid] = definition;
	}
	return found;
};

export const flushWalkthroughState = () => saveWalkthroughState();

export const createWalkthroughEntry = (input: {
	definition?: Partial<WalkthroughDefinition>;
	resource?: { name?: string; parentRid?: string; description?: string };
}) => {
	const rid = `ri.aip-assist.main.walkthrough.${crypto.randomUUID()}`;
	const defaultLocale = input.definition?.settings?.defaultLocale ?? "en";
	const fallbackName =
		input.resource?.name?.trim() ||
		input.definition?.name?.[defaultLocale]?.trim() ||
		Object.values(input.definition?.name ?? {})[0]?.trim() ||
		"Untitled walkthrough";
	const parent = input.resource?.parentRid ?? "ri.compass.main.folder.proj-demo";
	const timestamp = now();
	const def: WalkthroughDefinition = {
		name: input.definition?.name ?? { [defaultLocale]: fallbackName },
		description: input.definition?.description ?? {},
		...(input.definition?.overview ? { overview: input.definition.overview } : {}),
		linkedAssets: input.definition?.linkedAssets ?? [],
		settings: {
			defaultLocale,
			published: input.definition?.settings?.published ?? false,
			...(input.definition?.settings?.complianceSettings
				? { complianceSettings: input.definition.settings.complianceSettings }
				: {}),
		},
		steps: input.definition?.steps ?? [],
		icon: input.definition?.icon ?? {
			type: "blueprint",
			blueprint: { color: "#2d72d2", locator: "learning" },
		},
		textReferencedAssets: input.definition?.textReferencedAssets ?? {},
	};
	persisted.definitions[rid] = def;
	const descText =
		def.description[defaultLocale] ??
		Object.values(def.description)[0] ??
		input.resource?.description ??
		"";
	const existing = byRid(rid);
	if (!existing) {
		resources.push({
			rid,
			name: fallbackName,
			type: "aip-assist-walkthrough",
			parent,
			createdBy: currentUser().id || me.id,
			createdAt: timestamp,
			updatedAt: timestamp,
			...(descText ? { description: descText } : {}),
		});
	}
	saveWalkthroughState();
	return { rid, definition: def };
};

export const updateWalkthroughEntry = (
	rid: string,
	definition: WalkthroughDefinition,
) => {
	persisted.definitions[rid] = definition;
	const res = byRid(rid);
	if (res) {
		const locale = definition.settings?.defaultLocale ?? "en";
		const newName =
			definition.name?.[locale] ?? Object.values(definition.name ?? {})[0];
		const newDesc =
			definition.description?.[locale] ??
			Object.values(definition.description ?? {})[0];
		if (newName?.trim()) res.name = newName.trim();
		if (typeof newDesc === "string") res.description = newDesc;
		res.updatedAt = now();
	}
	saveWalkthroughState();
	return definition;
};

const assetRefsResource = (
	asset: WalkthroughLinkedAsset,
	resourceRid: string,
): boolean => {
	switch (asset.type) {
		case "rid":
			return asset.rid?.rid === resourceRid;
		case "workshopModule":
			return asset.workshopModule?.workshopResource?.rid === resourceRid;
		case "solutionDesignDiagram":
			return (
				asset.solutionDesignDiagram?.solutionDesignResource?.rid === resourceRid
			);
		case "objectType":
			return asset.objectType?.rid === resourceRid;
		default:
			return false;
	}
};

const assetRefsApp = (
	asset: WalkthroughLinkedAsset,
	appId: string,
): boolean => asset.type === "app" && asset.app?.appId === appId;

export const walkthroughRidsForResource = (resourceRid: string): string[] => {
	const rids: string[] = [];
	for (const res of resources) {
		if (res.type !== "aip-assist-walkthrough") continue;
		const def = getWalkthroughDefinition(res.rid);
		if (!def) continue;
		const allAssets = [
			...(def.linkedAssets ?? []),
			...(def.steps ?? []).flatMap((s) => s.linkedAssets ?? []),
		];
		if (allAssets.some((a) => assetRefsResource(a, resourceRid))) {
			rids.push(res.rid);
		}
	}
	return rids;
};

export const walkthroughRidsForApplication = (
	appOrRid: string,
): string[] => {
	const appId = appOrRid.replace(/^ri\.workspace\.\.application\./, "");
	const rids: string[] = [];
	for (const res of resources) {
		if (res.type !== "aip-assist-walkthrough") continue;
		const def = getWalkthroughDefinition(res.rid);
		if (!def) continue;
		const allAssets = [
			...(def.linkedAssets ?? []),
			...(def.steps ?? []).flatMap((s) => s.linkedAssets ?? []),
		];
		if (
			allAssets.some((a) => assetRefsApp(a, appId)) ||
			(appId === "aip-assist-tutorials-app" &&
				res.rid === "ri.aip-assist.main.walkthrough.welcome")
		) {
			rids.push(res.rid);
		}
	}
	return rids;
};

export const getUserWalkthroughMetric = (
	walkthroughRid: string,
	userId = currentUser().id || me.id,
): WalkthroughUserMetricEntry => {
	const byWalkthrough = persisted.metrics[walkthroughRid] ?? {};
	return (
		byWalkthrough[userId] ?? {
			userId,
			startedTime: null,
			lastInteraction: null,
			hasAcknowledgedMetricsCompliance: true,
			status: { __typename: "AipAssistWalkthroughNotStarted" },
		}
	);
};

export const listWalkthroughMetrics = (
	walkthroughRid: string,
): WalkthroughUserMetricEntry[] => {
	const byWalkthrough = persisted.metrics[walkthroughRid] ?? {};
	return Object.values(byWalkthrough);
};

export const updateUserWalkthroughMetric = (
	request: Record<string, unknown>,
	userId = currentUser().id || me.id,
): WalkthroughUserMetricEntry => {
	const walkthroughRid = String(
		request.walkthroughRid ?? "ri.aip-assist.main.walkthrough.welcome",
	);
	persisted.metrics[walkthroughRid] ??= bare();
	const byWalkthrough = persisted.metrics[walkthroughRid];
	const previous = byWalkthrough[userId];
	const timestamp = now();
	const rawStatus = (request.status ?? {}) as Record<
		string,
		Record<string, unknown>
	>;
	let status: WalkthroughStatusWire = previous?.status ?? {
		__typename: "AipAssistWalkthroughNotStarted",
	};
	if (rawStatus.inProgress) {
		status = {
			__typename: "AipAssistWalkthroughInProgress",
			currentStepId: String(rawStatus.inProgress.currentStepId ?? ""),
		};
	} else if (rawStatus.paused) {
		status = {
			__typename: "AipAssistWalkthroughPaused",
			currentStepId: String(rawStatus.paused.currentStepId ?? ""),
		};
	} else if (rawStatus.quit) {
		status = {
			__typename: "AipAssistWalkthroughQuit",
			currentStepId: String(rawStatus.quit.currentStepId ?? ""),
		};
	} else if (rawStatus.completed) {
		status = {
			__typename: "AipAssistWalkthroughCompleted",
			completedTime: String(rawStatus.completed.completedTime ?? timestamp),
		};
	}
	const updated: WalkthroughUserMetricEntry = {
		userId,
		startedTime: previous?.startedTime ?? timestamp,
		lastInteraction: timestamp,
		hasAcknowledgedMetricsCompliance:
			typeof request.hasAcknowledgedMetricsCompliance === "boolean"
				? request.hasAcknowledgedMetricsCompliance
				: (previous?.hasAcknowledgedMetricsCompliance ?? true),
		status,
	};
	byWalkthrough[userId] = updated;
	saveWalkthroughState();
	return updated;
};

onDemoPurge(() => {
	const rid = "ri.aip-assist.main.walkthrough.welcome";
	if (!persisted.definitions[rid] && !persisted.metrics[rid]) return;
	delete persisted.definitions[rid];
	delete persisted.metrics[rid];
	return saveWalkthroughState();
});
