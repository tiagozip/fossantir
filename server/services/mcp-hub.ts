import { defaultProjectRid, demoData } from "../lib/demo-data";
import { assertAccess, WRITE } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { explicitNull } from "../lib/gql-synth";
import { byRid, objectTypeDefs, type Resource, resources } from "../lib/store";
import { allActionTypes } from "./objects-writeback";

const cid = (s: string) => Buffer.from(`fossantir:${s}`).toString("base64");

export type McpThirdPartyAppRecord = {
	rid: string;
	name: string;
	description: string;
	parentProjectRid: string;
	clientId: string;
	clientType: "CONFIDENTIAL" | "PUBLIC";
	clientCredentialsGrantEnabled: boolean;
	authorizationCodeGrantEnabled: boolean;
	mcpDescription: string | null;
	operationsV2: string[];
	createdAt: string;
};

export type McpRegistrationRecord = {
	rid: string;
	name: string;
	description: string;
	parentRid: string;
	applicationRid: string;
	createdAt: string;
};

const defaultOperations = [
	"ONTOLOGY_MCP_READ",
	"ONTOLOGIES_READ",
	"ONTOLOGIES_WRITE",
	"READ_DATA",
	"WRITE_DATA",
	"MEDIASETS_READ",
	"SQL_QUERIES_EXECUTE",
];

export const mcpThirdPartyApps = new Map<string, McpThirdPartyAppRecord>(!demoData() ? [] : [
	[
		"ri.third-party-applications.main.application.ontology-mcp-app",
		{
			rid: "ri.third-party-applications.main.application.ontology-mcp-app",
			name: "Ontology Assistant MCP App",
			description:
				"Developer Console OAuth application backing Flight Operations Ontology MCP",
			parentProjectRid: "ri.compass.main.folder.proj-demo",
			clientId: "ffa01a2b3c4d5e6f7a8b9c0d1e2f3a4b",
			clientType: "PUBLIC",
			clientCredentialsGrantEnabled: false,
			authorizationCodeGrantEnabled: true,
			mcpDescription:
				"Query flight operations, airports, routes, and execute operational actions via Model Context Protocol.",
			operationsV2: [...defaultOperations],
			createdAt: "2026-11-01T09:00:00.000Z",
		},
	],
	[
		"ri.third-party-applications.main.application.demo-app",
		{
			rid: "ri.third-party-applications.main.application.demo-app",
			name: "Foundry Demo App",
			description: "Internal demo OAuth client",
			parentProjectRid: "ri.compass.main.folder.proj-demo",
			clientId: "ff7fb1e2a3c4d5e6f7a8b9c0d1e2f3a4",
			clientType: "CONFIDENTIAL",
			clientCredentialsGrantEnabled: true,
			authorizationCodeGrantEnabled: true,
			mcpDescription:
				"Foundry Demo App MCP server for exploring ontology object types and running actions.",
			operationsV2: [...defaultOperations],
			createdAt: "2026-11-01T09:00:00.000Z",
		},
	],
	[
		"ri.third-party-applications.main.application.ops-copilot-app",
		{
			rid: "ri.third-party-applications.main.application.ops-copilot-app",
			name: "Operations Copilot App",
			description:
				"Developer Console OAuth application for Operations Copilot",
			parentProjectRid: "ri.compass.main.folder.proj-demo",
			clientId: "ff99887766554433221100aabbccddee",
			clientType: "PUBLIC",
			clientCredentialsGrantEnabled: false,
			authorizationCodeGrantEnabled: true,
			mcpDescription: null,
			operationsV2: [...defaultOperations],
			createdAt: "2026-11-01T09:00:00.000Z",
		},
	],
]);

export const mcpRegistrations = new Map<string, McpRegistrationRecord>(!demoData() ? [] : [
	[
		"ri.mcp.main.ontology-mcp.flight-ops-mcp",
		{
			rid: "ri.mcp.main.ontology-mcp.flight-ops-mcp",
			name: "Flight Operations Ontology MCP",
			description:
				"Ontology MCP server exposing flight, airport, and maintenance object types, actions, and functions.",
			parentRid: "ri.compass.main.folder.proj-demo",
			applicationRid:
				"ri.third-party-applications.main.application.ontology-mcp-app",
			createdAt: "2026-11-01T09:00:00.000Z",
		},
	],
	[
		"ri.mcp.main.ontology-mcp.demo-app-mcp",
		{
			rid: "ri.mcp.main.ontology-mcp.demo-app-mcp",
			name: "Foundry Demo Ontology MCP",
			description: "Ontology MCP server for Foundry Demo App.",
			parentRid: "ri.compass.main.folder.proj-demo",
			applicationRid:
				"ri.third-party-applications.main.application.demo-app",
			createdAt: "2026-11-01T09:00:00.000Z",
		},
	],
]);

export const ensureMcpCompassResources = () => {
	const userId = currentUser().id;
	for (const app of mcpThirdPartyApps.values()) {
		if (!byRid(app.rid)) {
			resources.push({
				rid: app.rid,
				name: app.name,
				type: "third-party-application",
				parent: app.parentProjectRid,
				createdBy: userId,
				createdAt: app.createdAt,
				updatedAt: app.createdAt,
				description: app.description,
			});
		}
	}
	for (const reg of mcpRegistrations.values()) {
		if (!byRid(reg.rid)) {
			resources.push({
				rid: reg.rid,
				name: reg.name,
				type: "ontology-mcp",
				parent: reg.parentRid,
				createdBy: userId,
				createdAt: reg.createdAt,
				updatedAt: reg.createdAt,
				description: reg.description,
			});
		}
	}
	const pluginRepoRid = "ri.stemma.main.repository.repo-airline";
	if (!byRid(pluginRepoRid)) {
		resources.push({
			rid: pluginRepoRid,
			name: "Flight Operations Codex Plugin",
			type: "code-repository",
			parent: "ri.compass.main.folder.proj-demo",
			createdBy: userId,
			createdAt: "2026-11-01T09:00:00.000Z",
			updatedAt: "2026-11-01T09:00:00.000Z",
			description: "Codex plugin repository for Flight Operations Ontology MCP.",
		});
	}
};

const mcpToolsList = () => [
	{
		__typename: "McpTool",
		name: "list-object-types",
		title: "List Object Types",
		description:
			"List all ontology object types available in the application's Ontology data scope.",
		category: "list-object-types",
		inputSchema: {
			type: "object",
			properties: {
				pageSize: {
					type: "integer",
					description: "Maximum number of object types to return.",
				},
				pageToken: {
					type: "string",
					description: "Pagination token from a previous call.",
				},
			},
			required: [],
		},
		outputSchema: {
			type: "object",
			properties: {
				objectTypes: {
					type: "array",
					description: "Available object types.",
				},
			},
		},
		annotations: {
			__typename: "McpToolAnnotations",
			readOnlyHint: true,
			destructiveHint: false,
			idempotentHint: true,
			openWorldHint: false,
		},
	},
	{
		__typename: "McpTool",
		name: "get-object-type-details",
		title: "Get Object Type Details",
		description:
			"Retrieve properties, primary key, and link types for a specific Ontology object type.",
		category: "get-object-type-details",
		inputSchema: {
			type: "object",
			properties: {
				objectTypeApiName: {
					type: "string",
					description: "API name of the Ontology object type (e.g. Flight).",
				},
			},
			required: ["objectTypeApiName"],
		},
		outputSchema: {
			type: "object",
			properties: {
				apiName: { type: "string" },
				properties: { type: "object" },
			},
		},
		annotations: {
			__typename: "McpToolAnnotations",
			readOnlyHint: true,
			destructiveHint: false,
			idempotentHint: true,
			openWorldHint: false,
		},
	},
	{
		__typename: "McpTool",
		name: "ontology-sql",
		title: "Execute Ontology SQL",
		description:
			"Run a read-only SQL query over object types in the Ontology data scope.",
		category: "ontology-sql",
		inputSchema: {
			type: "object",
			properties: {
				sql: {
					type: "string",
					description: "SQL SELECT statement over ontology object tables.",
				},
				limit: {
					type: "integer",
					description: "Maximum number of rows to return.",
				},
			},
			required: ["sql"],
		},
		outputSchema: {
			type: "object",
			properties: {
				columns: { type: "array" },
				rows: { type: "array" },
			},
		},
		annotations: {
			__typename: "McpToolAnnotations",
			readOnlyHint: true,
			destructiveHint: false,
			idempotentHint: true,
			openWorldHint: false,
		},
	},
	{
		__typename: "McpTool",
		name: "semantic-search",
		title: "Semantic Search Objects",
		description:
			"Search across Ontology objects using natural language semantic similarity.",
		category: "semantic-search",
		inputSchema: {
			type: "object",
			properties: {
				objectTypeApiName: {
					type: "string",
					description: "API name of the object type to search.",
				},
				query: {
					type: "string",
					description: "Natural language search query.",
				},
				limit: {
					type: "integer",
					description: "Maximum number of matching objects to return.",
				},
			},
			required: ["objectTypeApiName", "query"],
		},
		outputSchema: {
			type: "object",
			properties: {
				objects: { type: "array" },
			},
		},
		annotations: {
			__typename: "McpToolAnnotations",
			readOnlyHint: true,
			destructiveHint: false,
			idempotentHint: true,
			openWorldHint: false,
		},
	},
	{
		__typename: "McpTool",
		name: "search-actions",
		title: "Search Action Types",
		description:
			"Search available Ontology action types exposed by this MCP server.",
		category: "action",
		inputSchema: {
			type: "object",
			properties: {
				query: {
					type: "string",
					description: "Optional filter string to match action type names.",
				},
			},
			required: [],
		},
		outputSchema: {
			type: "object",
			properties: {
				actions: { type: "array" },
			},
		},
		annotations: {
			__typename: "McpToolAnnotations",
			readOnlyHint: true,
			destructiveHint: false,
			idempotentHint: true,
			openWorldHint: false,
		},
	},
	{
		__typename: "McpTool",
		name: "get-action-details",
		title: "Get Action Details",
		description:
			"Get parameter schema and validation rules for a specific Ontology action type.",
		category: "action",
		inputSchema: {
			type: "object",
			properties: {
				actionTypeApiName: {
					type: "string",
					description: "API name of the Ontology action type.",
				},
			},
			required: ["actionTypeApiName"],
		},
		outputSchema: {
			type: "object",
			properties: {
				apiName: { type: "string" },
				parameters: { type: "object" },
			},
		},
		annotations: {
			__typename: "McpToolAnnotations",
			readOnlyHint: true,
			destructiveHint: false,
			idempotentHint: true,
			openWorldHint: false,
		},
	},
	{
		__typename: "McpTool",
		name: "execute-action",
		title: "Execute Ontology Action",
		description:
			"Apply an Ontology action with validated parameters to create, modify, or delete objects.",
		category: "action",
		inputSchema: {
			type: "object",
			properties: {
				actionTypeApiName: {
					type: "string",
					description: "API name of the Ontology action to execute.",
				},
				parameters: {
					type: "object",
					description: "Key-value map of action parameters.",
				},
			},
			required: ["actionTypeApiName", "parameters"],
		},
		outputSchema: {
			type: "object",
			properties: {
				edits: { type: "array" },
			},
		},
		annotations: {
			__typename: "McpToolAnnotations",
			readOnlyHint: false,
			destructiveHint: false,
			idempotentHint: false,
			openWorldHint: false,
		},
	},
	{
		__typename: "McpTool",
		name: "reroute-delayed-flight",
		title: "Reroute Delayed Flight",
		description:
			"Custom Ontology action tool to assign an alternate destination airport and update flight status.",
		category: "action",
		inputSchema: {
			type: "object",
			properties: {
				flightId: {
					type: "string",
					description: "Primary key of the flight object to reroute.",
				},
				destinationAirportCode: {
					type: "string",
					description: "IATA code of the new destination airport.",
				},
				reason: {
					type: "string",
					description: "Operational reason for rerouting the flight.",
				},
			},
			required: ["flightId", "destinationAirportCode"],
		},
		outputSchema: {
			type: "object",
			properties: {
				updatedFlightId: { type: "string" },
				status: { type: "string" },
			},
		},
		annotations: {
			__typename: "McpToolAnnotations",
			readOnlyHint: false,
			destructiveHint: false,
			idempotentHint: true,
			openWorldHint: false,
		},
	},
	{
		__typename: "McpTool",
		name: "calculate-flight-delay-impact",
		title: "Calculate Flight Delay Impact",
		description:
			"Custom Ontology function tool that computes downstream crew and gate impact for a delayed flight.",
		category: "query",
		inputSchema: {
			type: "object",
			properties: {
				flightId: {
					type: "string",
					description: "Primary key of the delayed flight object.",
				},
				delayMinutes: {
					type: "integer",
					description: "Projected delay duration in minutes.",
				},
			},
			required: ["flightId", "delayMinutes"],
		},
		outputSchema: {
			type: "object",
			properties: {
				affectedFlightsCount: { type: "integer" },
				estimatedCostUsd: { type: "number" },
			},
		},
		annotations: {
			__typename: "McpToolAnnotations",
			readOnlyHint: true,
			destructiveHint: false,
			idempotentHint: true,
			openWorldHint: false,
		},
	},
];

type MetadataFn = (
	resource: Resource,
	withRelations?: boolean,
) => Record<string, unknown>;
type OrgFn = () => Record<string, unknown>;

export const buildThirdPartyApplicationNode = (
	app: McpThirdPartyAppRecord,
	resourceMetadata: MetadataFn,
	organization: OrgFn,
) => {
	ensureMcpCompassResources();
	const res = byRid(app.rid) ?? {
		rid: app.rid,
		name: app.name,
		type: "third-party-application" as const,
		parent: app.parentProjectRid,
		createdBy: currentUser().id,
		createdAt: app.createdAt,
		updatedAt: app.createdAt,
		description: app.description,
	};
	const objectTypesList = objectTypeDefs.map((def) => {
		const version = {
			__typename: "ObjectTypeVersion",
			_id: cid(`ObjectTypeVersion:${def.rid}`),
			displayName: def.displayName,
			apiName: def.apiName,
			links: [],
		};
		return {
			__typename: "ThirdPartyApplicationObjectTypeScopeEntry",
			_id: cid(`ThirdPartyApplicationObjectTypeScopeEntry:${app.rid}:${def.rid}`),
			objectTypeRid: def.rid,
			objectTypeBranch: {
				__typename: "ObjectTypeBranch",
				_id: cid(`ObjectTypeBranch:${def.rid}`),
				latest: version,
			},
			objectType: {
				__typename: "ObjectType",
				_id: cid(`ObjectType:${def.rid}`),
				rid: def.rid,
				latest: version,
				storage: {
					__typename: "ObjectTypeStorageV2",
					_id: cid(`ObjectTypeStorageV2:${def.rid}`),
				},
			},
		};
	});
	const dataScope = {
		__typename: "ThirdPartyApplicationOntologyDataScope",
		_id: cid(`ThirdPartyApplicationOntologyDataScope:${app.rid}`),
		objectTypeCount: Math.max(2, objectTypesList.length),
		actionTypeCount: Math.max(1, allActionTypes().length),
		functionCount: 2,
		objectTypesV2: objectTypesList,
		actionTypesV2: [],
		functionsV2: [],
		linkTypesV2: [],
		interfaceTypes: [],
		sdkPackages: [],
	};
	const authScope = {
		__typename: "ThirdPartyApplicationOntologyAuthScope",
		_id: cid(`ThirdPartyApplicationOntologyAuthScope:${app.rid}`),
		objectTypes: [],
		linkTypes: [],
		actionTypes: [],
		functions: [],
		interfaceTypes: [],
		ontologyPackages: [],
	};
	const clientSpecification =
		app.clientType === "CONFIDENTIAL"
			? {
					__typename: "ThirdPartyApplicationConfidentialClient",
					clientCredentialsGrantEnabled: app.clientCredentialsGrantEnabled,
					authorizationCodeGrant: app.authorizationCodeGrantEnabled
						? {
								__typename:
									"ThirdPartyApplicationAuthorizationCodeGrantConfiguration",
							}
						: explicitNull,
				}
			: {
					__typename: "ThirdPartyApplicationPublicClient",
					refreshTokenGrantEnabled: true,
					authorizationCodeGrant: app.authorizationCodeGrantEnabled
						? {
								__typename:
									"ThirdPartyApplicationAuthorizationCodeGrantConfiguration",
								redirectUrls: [
									"http://127.0.0.1:5555/callback/1JEYYCKqFoiV",
									"http://127.0.0.1:5555/callback/YTmRsOgNlHBq",
									"http://127.0.0.1:5555/callback/3ONSqFvKSEkA",
									"http://127.0.0.1:5555/callback/8HqSo9CEfCIQ",
									"http://127.0.0.1:5555/callback/n6znJtox5MZ9",
									"http://127.0.0.1:5555/callback/2Te1Y_BinASC",
									"http://127.0.0.1:5555/callback/PLz8iqBd3g6G",
									"http://127.0.0.1:5555/callback/Oio003xLnNOK",
									"http://127.0.0.1:38427/oauth/callback",
									"http://localhost:8080/callback",
								],
							}
						: explicitNull,
				};
	const userAttribution = {
		__typename: "Attribution",
		time: app.createdAt,
		user: {
			__typename: "User",
			_id: cid(`User:${currentUser().id}`),
			id: currentUser().id,
			username: currentUser().username,
			displayName: currentUser().displayName,
			firstName: currentUser().displayName,
			fullName: currentUser().displayName,
		},
	};
	const versionNode = {
		__typename: "ThirdPartyApplicationVersion",
		_id: cid(`ThirdPartyApplicationVersion:${app.rid}`),
		created: userAttribution,
		logoUri: null,
		mcpSettings:
			app.mcpDescription != null
				? {
						__typename: "ThirdPartyApplicationMcpSettings",
						description: app.mcpDescription,
						_id: cid(`ThirdPartyApplicationMcpSettings:${app.rid}`),
					}
				: explicitNull,
		clientAllowedOperationsV2: {
			__typename: "ThirdPartyApplicationClientAllowedOperationsV2",
			operationsV2: app.operationsV2,
			version: "V1",
		},
		clientSpecification,
		scopes: {
			__typename: "ThirdPartyApplicationScopes",
			dataScope,
			authScope,
		},
	};
	return {
		__typename: "ThirdPartyApplication",
		_id: cid(`ThirdPartyApplication:${app.rid}`),
		rid: app.rid,
		isPassEnabled: true,
		organizationV2: organization(),
		metadata: resourceMetadata(res),
		clientStateV2: {
			__typename: "CreatedThirdPartyApplicationClientState",
			clientId: app.clientId,
		},
		permissions: {
			__typename: "ThirdPartyApplicationPermissions",
			canEditMcpSettings: true,
			canEditApplicationScopes: true,
			canEditApplicationClientConfig: true,
			canMigrateToCompass: false,
		},
		firstVersion: versionNode,
		versionV2: versionNode,
		latestVersionV3: versionNode,
		mcpRuntimeVersion: versionNode,
	};
};

export const buildMcpRegistrationNode = (
	reg: McpRegistrationRecord,
	resourceMetadata: MetadataFn,
	organization: OrgFn,
) => {
	ensureMcpCompassResources();
	const regRes = byRid(reg.rid) ?? {
		rid: reg.rid,
		name: reg.name,
		type: "ontology-mcp" as const,
		parent: reg.parentRid,
		createdBy: currentUser().id,
		createdAt: reg.createdAt,
		updatedAt: reg.createdAt,
		description: reg.description,
	};
	const app =
		mcpThirdPartyApps.get(reg.applicationRid) ??
		[...mcpThirdPartyApps.values()][0];
	const appRes = byRid(app.rid) ?? {
		rid: app.rid,
		name: app.name,
		type: "third-party-application" as const,
		parent: app.parentProjectRid,
		createdBy: currentUser().id,
		createdAt: app.createdAt,
		updatedAt: app.createdAt,
		description: app.description,
	};
	return {
		__typename: "McpServerRegistration",
		_id: cid(`McpServerRegistration:${reg.rid}`),
		rid: reg.rid,
		description: reg.description,
		permissions: {
			__typename: "McpServerRegistrationPermissions",
			canEdit: true,
		},
		metadata: resourceMetadata(regRes),
		backingResourceReference: {
			__typename: "McpThirdPartyApplicationReference",
			_id: cid(`McpThirdPartyApplicationReference:${reg.rid}`),
			metadata: resourceMetadata(appRes),
			application: buildThirdPartyApplicationNode(
				app,
				resourceMetadata,
				organization,
			),
		},
	};
};

export const buildMcpServerNode = (
	rid: string,
	resourceMetadata: MetadataFn,
	organization: OrgFn,
) => {
	ensureMcpCompassResources();
	const reg = mcpRegistrations.get(rid);
	const appRid = reg ? reg.applicationRid : rid;
	const app = mcpThirdPartyApps.get(appRid);
	if (!app) return undefined;
	return {
		__typename: "McpServer",
		_id: cid(`McpServer:${rid}`),
		rid,
		backingResource: buildThirdPartyApplicationNode(
			app,
			resourceMetadata,
			organization,
		),
		tools: mcpToolsList(),
	};
};

export const mcpHubResolvers = (
	resourceMetadata: MetadataFn,
	organization: OrgFn,
) => ({
	mcpServers: () => {
		ensureMcpCompassResources();
		return {
			__typename: "McpServerRegistrationPage",
			values: [...mcpRegistrations.values()].map((reg) =>
				buildMcpRegistrationNode(reg, resourceMetadata, organization),
			),
			nextPageToken: null,
		};
	},
	mcpServerRegistration: (args: Record<string, unknown>) => {
		ensureMcpCompassResources();
		const rid = String(args.rid ?? "");
		const reg =
			mcpRegistrations.get(rid) ??
			[...mcpRegistrations.values()].find((r) => r.applicationRid === rid);
		return reg
			? buildMcpRegistrationNode(reg, resourceMetadata, organization)
			: explicitNull;
	},
	mcpServerRegistrationByBackingResource: (args: Record<string, unknown>) => {
		ensureMcpCompassResources();
		const appRid = String(args.backingResourceRid ?? "");
		const reg = [...mcpRegistrations.values()].find(
			(r) => r.applicationRid === appRid,
		);
		return reg
			? buildMcpRegistrationNode(reg, resourceMetadata, organization)
			: explicitNull;
	},
	mcpServer: (args: Record<string, unknown>) => {
		ensureMcpCompassResources();
		const rid = String(args.rid ?? "");
		return buildMcpServerNode(rid, resourceMetadata, organization) ?? explicitNull;
	},
	thirdPartyApplication: (args: Record<string, unknown>) => {
		ensureMcpCompassResources();
		const rid = String(args.rid ?? "");
		const app = mcpThirdPartyApps.get(rid);
		return app
			? buildThirdPartyApplicationNode(app, resourceMetadata, organization)
			: explicitNull;
	},
	searchThirdPartyApplications: () => {
		ensureMcpCompassResources();
		const values = [...mcpThirdPartyApps.values()].map((app) =>
			buildThirdPartyApplicationNode(app, resourceMetadata, organization),
		);
		return {
			__typename: "ThirdPartyApplicationPage",
			values,
			totalNumberOfResults: values.length,
			nextPageToken: null,
		};
	},
	createMcpServer: (args: Record<string, unknown>) => {
		ensureMcpCompassResources();
		const backing = (args.backingResource ?? {}) as Record<string, unknown>;
		const appRid = String(
			backing.thirdPartyApplicationRid ??
				"ri.third-party-applications.main.application.ops-copilot-app",
		);
		const parentRid = String(
			args.parentProjectRid ?? defaultProjectRid(),
		);
		const name = String(args.name ?? "New Ontology MCP");
		const slug =
			name
				.toLowerCase()
				.replace(/[^a-z0-9]+/g, "-")
				.replace(/^-|-$/g, "") || `mcp-${Date.now()}`;
		const rid = `ri.mcp.main.ontology-mcp.${slug}`;
		const now = new Date().toISOString();
		const reg: McpRegistrationRecord = {
			rid,
			name,
			description: `Ontology MCP server for ${name}.`,
			parentRid,
			applicationRid: appRid,
			createdAt: now,
		};
		mcpRegistrations.set(rid, reg);
		const app = mcpThirdPartyApps.get(appRid);
		if (app && app.mcpDescription === null) {
			app.mcpDescription = reg.description;
		}
		if (!byRid(rid)) {
			resources.push({
				rid,
				name,
				type: "ontology-mcp",
				parent: parentRid,
				createdBy: currentUser().id,
				createdAt: now,
				updatedAt: now,
				description: reg.description,
			});
		}
		return buildMcpRegistrationNode(reg, resourceMetadata, organization);
	},
	updateMcpServerRegistration: async (args: Record<string, unknown>) => {
		ensureMcpCompassResources();
		const rid = String(args.mcpServerRid ?? "");
		const instructions = String(args.instructions ?? "");
		const reg = mcpRegistrations.get(rid);
		if (!reg) return explicitNull;
		await assertAccess(reg.rid, WRITE);
		reg.description = instructions;
		const res = byRid(reg.rid);
		if (res) {
			res.description = instructions;
			res.updatedAt = new Date().toISOString();
		}
		return buildMcpRegistrationNode(reg, resourceMetadata, organization);
	},
	updateThirdPartyApplicationMcpSettings: async (args: Record<string, unknown>) => {
		ensureMcpCompassResources();
		const rid = String(args.applicationRid ?? "");
		const app = mcpThirdPartyApps.get(rid);
		if (!app) return explicitNull;
		await assertAccess(app.rid, WRITE);
		const settings = (args.mcpSettings ?? {}) as Record<string, unknown>;
		if ("value" in settings) {
			const val = settings.value as Record<string, unknown> | null;
			app.mcpDescription = val ? String(val.description ?? "") : null;
		} else if (typeof settings.description === "string") {
			app.mcpDescription = settings.description;
		}
		return {
			__typename: "UpdateThirdPartyApplicationMcpSettingsResult_Success",
			application: buildThirdPartyApplicationNode(
				app,
				resourceMetadata,
				organization,
			),
		};
	},
	updateThirdPartyApplicationScopesV2: async (args: Record<string, unknown>) => {
		ensureMcpCompassResources();
		const rid = String(args.applicationRid ?? "");
		const app = mcpThirdPartyApps.get(rid);
		if (!app) return explicitNull;
		await assertAccess(app.rid, WRITE);
		if (Array.isArray(args.clientAllowedOperations)) {
			app.operationsV2 = args.clientAllowedOperations.map(String);
		}
		return {
			__typename: "UpdateThirdPartyApplicationScopesResult_Success",
			application: buildThirdPartyApplicationNode(
				app,
				resourceMetadata,
				organization,
			),
		};
	},
});

