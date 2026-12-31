import { deniedResponse, rawReadAllowed } from "../lib/access";
import { byRid, filesOf } from "../lib/store";
import { type Ctx, json, type Service } from "../router";

export default {
	name: "fossantir-export",
	prefix: "/fossantir/api/export",
	handle({ path, method, url }: Ctx) {
		if (method !== "GET")
			return json(
				{ error: "method not allowed" },
				{ status: 405, headers: { Allow: "GET" } },
			);
		const rid = path.slice(this.prefix.length + 1);
		const dataset = byRid(rid);
		if (dataset?.type !== "dataset")
			return json({ error: "dataset not found" }, { status: 404 });
		if (!rawReadAllowed(rid))
			return deniedResponse({ allowed: false, resource: rid, operation: "foundry:read-data", reason: "role" });
		const format = url.searchParams.get("format") ?? "csv";
		if (format !== "csv" && format !== "json")
			return json({ error: "format must be csv or json" }, { status: 400 });
		const dataFiles = filesOf(rid);
		if (dataFiles.length !== 1 || !dataFiles[0].path.endsWith(".csv"))
			return json(
				{ error: "export requires a dataset with exactly one CSV file" },
				{ status: 422 },
			);
		const content = dataFiles[0].content;
		const filename = dataset.name.replace(/[^a-zA-Z0-9._-]/g, "_") || "dataset";
		const headers = {
			"content-type":
				format === "csv"
					? "text/csv; charset=utf-8"
					: "application/json; charset=utf-8",
			"content-disposition": `attachment; filename="${filename}.${format}"`,
			"cache-control": "no-store",
			"x-content-type-options": "nosniff",
		};
		if (format === "csv") return new Response(content, { headers });
		const records: string[][] = [];
		let row: string[] = [];
		let field = "";
		let quoted = false;
		for (let index = 0; index < content.length; index++) {
			const char = content[index];
			if (quoted) {
				if (char !== '"') {
					field += char;
					continue;
				}
				if (content[index + 1] === '"') {
					field += '"';
					index++;
					continue;
				}
				quoted = false;
				continue;
			}
			if (char === '"') {
				quoted = true;
				continue;
			}
			if (char === ",") {
				row.push(field);
				field = "";
				continue;
			}
			if (char === "\n" || char === "\r") {
				if (char === "\r" && content[index + 1] === "\n") index++;
				row.push(field);
				if (row.length > 1 || row[0] !== "") records.push(row);
				row = [];
				field = "";
				continue;
			}
			field += char;
		}
		if (quoted)
			return json({ error: "unterminated CSV quote" }, { status: 422 });
		if (field !== "" || row.length) {
			row.push(field);
			records.push(row);
		}
		const columns = records.shift() ?? [];
		if (new Set(columns).size !== columns.length)
			return json({ error: "duplicate CSV column names" }, { status: 422 });
		if (records.some((record) => record.length > columns.length))
			return json(
				{ error: "CSV row has more cells than columns" },
				{ status: 422 },
			);
		return new Response(
			JSON.stringify(
				records.map((record) =>
					Object.fromEntries(
						columns.map((column, index) => [column, record[index] ?? ""]),
					),
				),
			),
			{ headers },
		);
	},
} satisfies Service;
