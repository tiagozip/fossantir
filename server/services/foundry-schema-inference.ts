import { rawReadAllowed } from "../lib/access";
import { permissionDenied } from "../lib/conjure";
import { type Field, filesOf, schemaOf } from "../lib/store";
import { json, type Service } from "../router";

const readerClass = "com.palantir.foundry.spark.input.TextDataFrameReader";

const parserParams = {
	parser: "CSV_PARSER",
	charsetName: "UTF-8",
	fieldDelimiter: ",",
	recordDelimiter: "\n",
	quoteCharacter: '"',
	skipLines: 1,
};

const sniff = (values: string[]) => {
	const present = values.filter((v) => v !== "");
	const type = (() => {
		if (!present.length) return "STRING";
		if (present.every((v) => /^(true|false)$/i.test(v))) return "BOOLEAN";
		if (present.every((v) => /^-?\d+$/.test(v))) {
			return present.some((v) => v.length > 9) ? "LONG" : "INTEGER";
		}
		if (present.every((v) => !Number.isNaN(Number(v)))) return "DOUBLE";
		if (present.every((v) => /^\d{4}-\d{2}-\d{2}$/.test(v))) return "DATE";
		if (present.every((v) => /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/.test(v)))
			return "TIMESTAMP";
		return "STRING";
	})();
	return { type, nullable: present.length < values.length };
};

const svc: Service = {
	name: "foundry-schema-inference",
	prefix: "/foundry-schema-inference/api",
	handle: ({ path, method }) => {
		const rest = path.slice("/foundry-schema-inference/api".length);

		if (rest === "/ping") return json("pong");

		const m = rest.match(
			/^\/datasets\/([^/]+)\/branches\/([^/]+)\/(schema|validate)$/,
		);
		if (!m || method !== "POST") return undefined;
		const datasetRid = decodeURIComponent(m[1]);
		const branchId = decodeURIComponent(m[2]);
		if (!rawReadAllowed(datasetRid, branchId))
			return permissionDenied("Default:PermissionDenied", {
				resourceRid: datasetRid,
				reason: "row or column policies apply; read through a query instead",
			});

		const file = filesOf(datasetRid).find((f) => f.path.endsWith(".csv"));
		const lines = file?.content.split("\n").filter((l) => l !== "") ?? [];
		const header = lines[0]?.split(",") ?? [];
		const rows = lines.slice(1, 11).map((l) => l.split(","));

		const fields: Field[] = header.length
			? header.map((name, i) => ({
					name,
					...sniff(lines.slice(1).map((l) => l.split(",")[i] ?? "")),
				}))
			: (schemaOf(datasetRid, branchId)?.fields ?? []);

		if (!fields.length) {
			return json({
				status: "FAIL",
				message: "No files found to infer a schema from.",
				data: null,
			});
		}

		if (m[3] === "validate")
			return json({
				status: "SUCCESS",
				message: null,
				data: { rows, jaggedRows: [] },
			});

		return json({
			status: "SUCCESS",
			message: null,
			data: {
				foundrySchema: {
					fieldSchemaList: fields.map((f) => ({
						name: f.name,
						type: f.type,
						nullable: f.nullable,
						customMetadata: {},
					})),
					primaryKey: null,
					dataFrameReaderClass: readerClass,
					customMetadata: {
						format: "csv",
						options: { textParserParams: parserParams },
					},
				},
				rows,
				jaggedRows: [],
			},
		});
	},
};

export default svc;
