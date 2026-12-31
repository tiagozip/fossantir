import { json, type Service } from "../router";

const prefix = "/fossantir/api/openapi";
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const response = (description: string, schema: object) => ({
	description,
	content: { "application/json": { schema } },
});
const error = (description: string) => response(description, ref("Error"));
const fieldList = { type: "array", items: ref("Field") };
const ridParameter = {
	name: "rid",
	in: "path",
	required: true,
	description: "resource identifier of a dataset created through the data API",
	schema: { type: "string" },
};
const document = {
	openapi: "3.1.0",
	info: {
		title: "fossantir API",
		version: "0.1.0",
		description:
			"data ingestion and read-only SQL over the shared dataset store. every endpoint requires a signed-in session or bearer token.",
	},
	servers: [{ url: "/" }],
	security: [],
	paths: {
		"/fossantir/api/data/datasets": {
			get: {
				operationId: "listIngestedDatasets",
				summary: "list datasets created through the data API",
				responses: {
					"200": response("created datasets, excluding seed datasets", {
						type: "object",
						required: ["datasets"],
						properties: {
							datasets: { type: "array", items: ref("IngestedDataset") },
						},
					}),
				},
			},
			post: {
				operationId: "createDataset",
				summary: "create an empty dataset on the master branch",
				requestBody: {
					required: true,
					content: {
						"application/json": {
							schema: {
								type: "object",
								required: ["name"],
								properties: {
									name: { type: "string", minLength: 1 },
									folderRid: {
										type: "string",
										default: "ri.compass.main.folder.datasets",
										description: "identifier of an existing folder or project",
									},
								},
							},
							example: { name: "observations" },
						},
					},
				},
				responses: {
					"201": response("created dataset", ref("IngestedDataset")),
					"400": error("missing name or invalid folderRid"),
					"409": error("dataset name already exists in the parent"),
				},
			},
		},
		"/fossantir/api/data/datasets/{rid}": {
			parameters: [ridParameter],
			get: {
				operationId: "getIngestedDataset",
				summary: "get a dataset created through the data API",
				responses: {
					"200": response("dataset summary", ref("IngestedDataset")),
					"404": error("dataset was not created through the data API"),
				},
			},
		},
		"/fossantir/api/data/datasets/{rid}/rows": {
			parameters: [ridParameter],
			post: {
				operationId: "appendDatasetRows",
				summary: "append JSON objects or CSV rows to a dataset",
				description:
					"accepts at most 20 MiB. CSV requires a header row. new columns are merged with existing columns, missing cells become empty strings, and the service infers the schema again after appending.",
				requestBody: {
					required: true,
					content: {
						"application/json": {
							schema: {
								oneOf: [
									{ type: "object", additionalProperties: true },
									{
										type: "array",
										items: { type: "object", additionalProperties: true },
									},
								],
							},
							example: [{ city: "Lisbon", count: 3 }],
						},
						"text/csv": {
							schema: { type: "string" },
							example: "city,count\nLisbon,3\n",
						},
					},
				},
				responses: {
					"200": response("append result", {
						type: "object",
						required: ["rid", "rowCount", "appended", "schema"],
						properties: {
							rid: { type: "string" },
							rowCount: { type: "integer", minimum: 0 },
							appended: { type: "integer", minimum: 0 },
							schema: fieldList,
						},
					}),
					"400": error(
						"empty body, invalid JSON, missing columns, or duplicate columns",
					),
					"404": error("dataset was not created through the data API"),
					"413": error("body exceeds 20 MiB"),
				},
			},
		},
		"/fossantir/api/ai/catalog": {
			get: {
				operationId: "getDatasetCatalog",
				summary: "list all datasets and their SQL table names and schemas",
				responses: {
					"200": response("dataset catalog including seed datasets", {
						type: "object",
						required: ["datasets"],
						properties: {
							datasets: { type: "array", items: ref("CatalogDataset") },
						},
					}),
				},
			},
		},
		"/fossantir/api/ai/sql": {
			post: {
				operationId: "runDatasetSql",
				summary: "run one read-only SQLite SELECT or WITH statement",
				description:
					"each dataset is a table named after the dataset. returns at most 1000 rows.",
				requestBody: {
					required: true,
					content: {
						"application/json": {
							schema: {
								type: "object",
								anyOf: [{ required: ["query"] }, { required: ["sql"] }],
								properties: {
									query: {
										type: "string",
										description: "takes precedence over sql when supplied",
									},
									sql: { type: "string", description: "alias for query" },
								},
							},
							example: { query: "SELECT * FROM flights" },
						},
					},
				},
				responses: {
					"200": response("query result", ref("SqlResult")),
					"400": error("missing, rejected, or invalid query"),
				},
			},
		},
		"/fossantir/api/ai/openapi.json": {
			get: {
				operationId: "getAiOpenApi",
				summary: "get the AI service's OpenAPI 3.0.3 document",
				responses: {
					"200": response("AI API description", { type: "object" }),
				},
			},
		},
		"/fossantir/api/ai/tools": {
			get: {
				operationId: "getAiTools",
				summary: "get the catalog and SQL tool manifest",
				responses: {
					"200": response("tool manifest", {
						type: "object",
						required: ["tools"],
						properties: { tools: { type: "array", items: { type: "object" } } },
					}),
				},
			},
		},
		[prefix]: {
			get: {
				operationId: "getFossantirOpenApi",
				summary: "get this OpenAPI 3.1 document",
				responses: { "200": response("API description", { type: "object" }) },
			},
		},
	},
	components: {
		schemas: {
			Error: {
				type: "object",
				required: ["error"],
				properties: { error: { type: "string" } },
			},
			Field: {
				type: "object",
				required: ["name", "type", "nullable"],
				properties: {
					name: { type: "string" },
					type: { type: "string" },
					nullable: { type: "boolean" },
				},
			},
			IngestedDataset: {
				type: "object",
				required: [
					"rid",
					"name",
					"parentRid",
					"rowCount",
					"createdAt",
					"schema",
				],
				properties: {
					rid: { type: "string" },
					name: { type: "string" },
					parentRid: { type: ["string", "null"] },
					rowCount: { type: "integer", minimum: 0 },
					createdAt: { type: "string", format: "date-time" },
					schema: fieldList,
				},
			},
			CatalogDataset: {
				type: "object",
				required: [
					"rid",
					"name",
					"description",
					"updatedAt",
					"branches",
					"transactions",
					"table",
					"schema",
				],
				properties: {
					rid: { type: "string" },
					name: { type: "string" },
					description: { type: ["string", "null"] },
					updatedAt: { type: "string", format: "date-time" },
					branches: { type: "array", items: { type: "string" } },
					transactions: { type: "integer", minimum: 0 },
					table: { type: "string" },
					schema: fieldList,
				},
			},
			SqlResult: {
				type: "object",
				required: ["columns", "rows", "rowCount", "truncated"],
				properties: {
					columns: { type: "array", items: { type: "string" } },
					rows: {
						type: "array",
						maxItems: 1000,
						items: { type: "object", additionalProperties: true },
					},
					rowCount: { type: "integer", minimum: 0, maximum: 1000 },
					truncated: { type: "boolean" },
				},
			},
		},
	},
};

export default {
	name: "fossantir-openapi",
	prefix,
	handle: ({ path, method }) => {
		if (path !== prefix && path !== `${prefix}/`) return undefined;
		if (method !== "GET") return undefined;
		return json(document);
	},
} satisfies Service;
