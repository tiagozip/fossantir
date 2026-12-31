import { readabilityFor } from "../lib/access";
import {
	branchesOf,
	byRid,
	filesOf,
	resources,
	schemaOf,
	txnsOf,
} from "../lib/store";
import { json, type Service } from "../router";
import { executeSqlQuery } from "./foundry-sql-server";

type Rpc = {
	jsonrpc?: string;
	id?: string | number | null;
	method?: string;
	params?: any;
};
type ToolResult = {
	content: Array<{ type: "text"; text: string }>;
	isError?: boolean;
};

const protocolVersion = "2025-03-26";
const maxRows = 1000;

const text = (value: unknown, isError = false): ToolResult => ({
	content: [
		{
			type: "text",
			text: typeof value === "string" ? value : JSON.stringify(value, null, 2),
		},
	],
	...(isError ? { isError: true } : {}),
});

const datasets = async () => {
	const readable = await readabilityFor();
	return resources.filter((x) => x.type === "dataset" && readable(x.rid));
};

const findDataset = async (ref: unknown) => {
	if (typeof ref !== "string") return undefined;
	const readable = await readabilityFor();
	const byId = byRid(ref);
	if (byId?.type === "dataset")
		return readable(byId.rid) ? byId : undefined;
	return (await datasets()).find((x) => x.name === ref);
};

type Tool = {
	name: string;
	description: string;
	inputSchema: Record<string, unknown>;
	run: (args: any) => ToolResult | Promise<ToolResult>;
};

const tools: Tool[] = [
	{
		name: "list_datasets",
		description:
			"List every dataset in the fossantir store with its rid, name, parent folder, branches and transaction count.",
		inputSchema: {
			type: "object",
			properties: {},
			additionalProperties: false,
		},
		run: async () =>
			text(
				(await datasets()).map((d) => ({
					rid: d.rid,
					name: d.name,
					parent: d.parent,
					description: d.description ?? null,
					updatedAt: d.updatedAt,
					branches: branchesOf(d.rid).map((b) => b.id),
					transactions: txnsOf(d.rid).length,
					files: filesOf(d.rid).map((f) => ({
						path: f.path,
						sizeBytes: f.sizeBytes,
					})),
				})),
			),
	},
	{
		name: "get_dataset_schema",
		description: "Get the column schema of a dataset, by rid or by name.",
		inputSchema: {
			type: "object",
			properties: {
				dataset: {
					type: "string",
					description: "dataset rid or name, for example flights",
				},
				branch: {
					type: "string",
					description: "branch id, defaults to master",
				},
			},
			required: ["dataset"],
			additionalProperties: false,
		},
		run: async (args) => {
			const ds = await findDataset(args?.dataset);
			if (!ds) return text(`unknown dataset: ${args?.dataset}`, true);
			const branch = typeof args?.branch === "string" ? args.branch : "master";
			const schema = schemaOf(ds.rid, branch);
			if (!schema)
				return text(`no schema for ${ds.name} on branch ${branch}`, true);
			return text({
				rid: ds.rid,
				name: ds.name,
				branch,
				fields: schema.fields,
			});
		},
	},
	{
		name: "query_sql",
		description: `Run a read-only SQL SELECT over the store datasets with the SQL console engine. Each dataset is a table named after the dataset, its rid or its quoted compass path, for example SELECT * FROM flights. Virtual datasets are queried on their connection, so every row is visible. Returns at most ${maxRows} rows.`,
		inputSchema: {
			type: "object",
			properties: {
				query: { type: "string", description: "a SELECT or WITH statement" },
			},
			required: ["query"],
			additionalProperties: false,
		},
		run: async (args) => {
			const query =
				typeof args?.query === "string"
					? args.query.trim().replace(/;+\s*$/, "")
					: "";
			if (!query) return text("query is required", true);
			if (!/^(select|with)\b/i.test(query) || query.includes(";"))
				return text("only a single SELECT or WITH statement is allowed", true);
			try {
				const result = await executeSqlQuery(query, maxRows + 1);
				const rows = result.rows.slice(0, maxRows);
				return text({
					columns: result.columns.map((column) => column.name),
					rows,
					rowCount: rows.length,
					truncated: result.rows.length > rows.length,
				});
			} catch (e) {
				return text((e as Error).message, true);
			}
		},
	},
	{
		name: "search_resources",
		description:
			"Search resources (folders, projects, datasets and others) by name or description, case-insensitive. Optionally filter by type.",
		inputSchema: {
			type: "object",
			properties: {
				query: {
					type: "string",
					description: "substring to match against name and description",
				},
				type: {
					type: "string",
					description: "resource type, for example dataset or compass-folder",
				},
			},
			required: ["query"],
			additionalProperties: false,
		},
		run: async (args) => {
			const q = typeof args?.query === "string" ? args.query.toLowerCase() : "";
			const type = typeof args?.type === "string" ? args.type : undefined;
			const readable = await readabilityFor();
			const hits = resources.filter(
				(x) =>
					(!type || x.type === type) &&
					readable(x.rid) &&
					(x.name.toLowerCase().includes(q) ||
						(x.description ?? "").toLowerCase().includes(q)),
			);
			return text(
				hits.map((x) => ({
					rid: x.rid,
					name: x.name,
					type: x.type,
					parent: x.parent,
					description: x.description ?? null,
				})),
			);
		},
	},
];

const ok = (id: Rpc["id"], result: unknown) =>
	json({ jsonrpc: "2.0", id: id ?? null, result });
const fail = (id: Rpc["id"], code: number, message: string) =>
	json({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

const respond = async (msg: Rpc): Promise<Response> => {
	if (msg?.jsonrpc !== "2.0" || typeof msg.method !== "string")
		return fail(msg?.id, -32600, "invalid request");
	if (msg.method === "initialize")
		return ok(msg.id, {
			protocolVersion:
				typeof msg.params?.protocolVersion === "string"
					? msg.params.protocolVersion
					: protocolVersion,
			capabilities: { tools: { listChanged: false } },
			serverInfo: { name: "fossantir", version: "0.1.0" },
		});
	if (msg.method === "ping") return ok(msg.id, {});
	if (msg.method === "tools/list")
		return ok(msg.id, {
			tools: tools.map(({ name, description, inputSchema }) => ({
				name,
				description,
				inputSchema,
			})),
		});
	if (msg.method === "tools/call") {
		const tool = tools.find((t) => t.name === msg.params?.name);
		if (!tool) return fail(msg.id, -32602, `unknown tool: ${msg.params?.name}`);
		try {
			return ok(msg.id, await tool.run(msg.params?.arguments ?? {}));
		} catch (e) {
			return ok(msg.id, text((e as Error).message, true));
		}
	}
	return fail(msg.id, -32601, `method not found: ${msg.method}`);
};

const svc: Service = {
	name: "mcp",
	prefix: "/fossantir/mcp",
	handle: async ({ req, method }) => {
		if (method === "GET" || method === "DELETE")
			return new Response(null, { status: 405, headers: { allow: "POST" } });
		if (method !== "POST") return undefined;
		const raw = await req.text().catch(() => "");
		const parsed = (() => {
			try {
				return JSON.parse(raw);
			} catch {
				return undefined;
			}
		})();
		if (parsed === undefined) return fail(null, -32700, "parse error");
		if (Array.isArray(parsed)) {
			const replies = await Promise.all(
				parsed
					.filter((m) => m?.id !== undefined)
					.map(async (m) => (await respond(m)).json()),
			);
			return replies.length
				? json(replies)
				: new Response(null, { status: 202 });
		}
		if (parsed?.id === undefined && typeof parsed?.method === "string")
			return new Response(null, { status: 202 });
		return respond(parsed);
	},
};

export default svc;
