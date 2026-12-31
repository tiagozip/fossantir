import { createInterface } from "node:readline";
import { call, configFromEnv, deployDir } from "./client";

const config = configFromEnv();
const ont = () => `/api/v2/ontologies/${encodeURIComponent(config.ontology)}`;
const enc = encodeURIComponent;

type Tool = {
	name: string;
	description: string;
	inputSchema: Record<string, unknown>;
	run: (args: any) => Promise<unknown>;
};

const object = (
	properties: Record<string, unknown>,
	required: string[] = [],
) => ({ type: "object", properties, required, additionalProperties: false });

const tools: Tool[] = [
	{
		name: "search_ontology",
		description:
			"Find object types, action types and query types whose api name, display name or description contains the text. An empty query lists everything.",
		inputSchema: object({ query: { type: "string" } }),
		run: async ({ query }) => {
			const q = String(query ?? "").toLowerCase();
			const [objects, actions, queries] = await Promise.all(
				["objectTypes", "actionTypes", "queryTypes"].map((kind) =>
					call(config, "GET", `${ont()}/${kind}`),
				),
			);
			const match = (x: any) =>
				[x.apiName, x.displayName, x.description].some((v) =>
					String(v ?? "")
						.toLowerCase()
						.includes(q),
				);
			const brief = (x: any) => ({
				apiName: x.apiName,
				displayName: x.displayName,
				description: x.description ?? null,
			});
			return {
				objectTypes: objects.data.filter(match).map(brief),
				actionTypes: actions.data.filter(match).map(brief),
				queryTypes: queries.data.filter(match).map(brief),
			};
		},
	},
	{
		name: "get_object_type",
		description:
			"Get the schema of an object type: primary key, title property, properties with data types and outgoing link types.",
		inputSchema: object({ objectType: { type: "string" } }, ["objectType"]),
		run: ({ objectType }) =>
			call(config, "GET", `${ont()}/objectTypes/${enc(objectType)}/fullMetadata`),
	},
	{
		name: "search_objects",
		description:
			'Search objects of one type. where uses the Ontology API v2 filter grammar, for example {"type":"eq","field":"origin","value":"LIS"}.',
		inputSchema: object(
			{
				objectType: { type: "string" },
				where: { type: "object" },
				pageSize: { type: "number" },
				pageToken: { type: "string" },
			},
			["objectType"],
		),
		run: ({ objectType, where, pageSize, pageToken }) =>
			call(config, "POST", `${ont()}/objects/${enc(objectType)}/search`, {
				...(where ? { where } : {}),
				pageSize: pageSize ?? 20,
				...(pageToken ? { pageToken } : {}),
			}),
	},
	{
		name: "get_query_type",
		description: "Get the parameters and output type of a query function.",
		inputSchema: object({ query: { type: "string" } }, ["query"]),
		run: ({ query }) => call(config, "GET", `${ont()}/queryTypes/${enc(query)}`),
	},
	{
		name: "execute_query",
		description: "Run a query function with its parameters and return its value.",
		inputSchema: object(
			{ query: { type: "string" }, parameters: { type: "object" } },
			["query"],
		),
		run: ({ query, parameters }) =>
			call(config, "POST", `${ont()}/queries/${enc(query)}/execute`, {
				parameters: parameters ?? {},
			}),
	},
	{
		name: "get_action_type",
		description: "Get the parameters of an action type.",
		inputSchema: object({ action: { type: "string" } }, ["action"]),
		run: ({ action }) =>
			call(config, "GET", `${ont()}/actionTypes/${enc(action)}`),
	},
	{
		name: "apply_action",
		description:
			"Apply an action with its parameters. Set validateOnly to check the parameters without writing anything.",
		inputSchema: object(
			{
				action: { type: "string" },
				parameters: { type: "object" },
				validateOnly: { type: "boolean" },
			},
			["action"],
		),
		run: ({ action, parameters, validateOnly }) =>
			call(
				config,
				"POST",
				`${ont()}/actions/${enc(action)}/${validateOnly ? "validate" : "apply"}`,
				{
					parameters: parameters ?? {},
					...(validateOnly
						? {}
						: { options: { returnEdits: "ALL" } }),
				},
			),
	},
	{
		name: "deploy_app",
		description:
			"Upload a built static app folder (it must contain index.html) and host it at /fossantir/apps/<name>/. Returns the url and version.",
		inputSchema: object(
			{ name: { type: "string" }, dir: { type: "string" } },
			["name", "dir"],
		),
		run: ({ name, dir }) => deployDir(config, name, dir),
	},
	{
		name: "list_apps",
		description: "List the apps hosted on this fossantir instance.",
		inputSchema: object({}),
		run: () => call(config, "GET", "/fossantir/apps/api"),
	},
];

const reply = (message: unknown) =>
	process.stdout.write(`${JSON.stringify(message)}\n`);

const handle = async (msg: any) => {
	if (msg?.id === undefined || msg?.id === null) return;
	const ok = (result: unknown) => reply({ jsonrpc: "2.0", id: msg.id, result });
	const fail = (code: number, message: string) =>
		reply({ jsonrpc: "2.0", id: msg.id, error: { code, message } });
	if (msg.method === "initialize")
		return ok({
			protocolVersion: msg.params?.protocolVersion ?? "2025-03-26",
			capabilities: { tools: { listChanged: false } },
			serverInfo: { name: "fossantir-apps", version: "0.1.0" },
		});
	if (msg.method === "ping") return ok({});
	if (msg.method === "tools/list")
		return ok({
			tools: tools.map(({ name, description, inputSchema }) => ({
				name,
				description,
				inputSchema,
			})),
		});
	if (msg.method !== "tools/call")
		return fail(-32601, `method not found: ${msg.method}`);
	const tool = tools.find((t) => t.name === msg.params?.name);
	if (!tool) return fail(-32602, `unknown tool: ${msg.params?.name}`);
	try {
		const value = await tool.run(msg.params?.arguments ?? {});
		return ok({
			content: [{ type: "text", text: JSON.stringify(value, null, 2) }],
		});
	} catch (error) {
		return ok({
			content: [{ type: "text", text: (error as Error).message }],
			isError: true,
		});
	}
};

createInterface({ input: process.stdin }).on("line", (line) => {
	if (!line.trim()) return;
	const parsed = (() => {
		try {
			return JSON.parse(line);
		} catch {
			return undefined;
		}
	})();
	if (parsed === undefined)
		return reply({
			jsonrpc: "2.0",
			id: null,
			error: { code: -32700, message: "parse error" },
		});
	handle(parsed);
});
