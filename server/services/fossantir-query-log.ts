import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

const prefix = "/fossantir/api/query-log";
const entries: { sql: string; ts: string }[] = [];
const capacity = 1000;

const service: Service = {
	name: "fossantir-query-log",
	prefix,
	handle: async ({ path, method, url, body }) => {
		if (!currentUser().isAdmin)
			return json({ error: "only admins can call this api" }, { status: 403 });
		if (path !== prefix && path !== `${prefix}/`) return undefined;

		if (method === "GET") {
			const rawLimit = url.searchParams.get("limit");
			const limit = rawLimit === null ? 100 : Number(rawLimit);
			if (!Number.isInteger(limit) || limit < 1 || limit > capacity)
				return json(
					{ error: "limit must be an integer from 1 to 1000" },
					{ status: 400 },
				);
			return json(entries.slice(-limit).reverse());
		}

		if (method === "POST") {
			const input = await body();
			if (typeof input?.sql !== "string" || !input.sql.trim())
				return json(
					{ error: "sql must be a nonempty string" },
					{ status: 400 },
				);
			if (input.sql.length > 100_000)
				return json(
					{ error: "sql must not exceed 100000 characters" },
					{ status: 413 },
				);
			const entry = { sql: input.sql, ts: new Date().toISOString() };
			entries.push(entry);
			if (entries.length > capacity) entries.shift();
			return json(entry, { status: 201 });
		}

		return json(
			{ error: "method not allowed" },
			{ status: 405, headers: { Allow: "GET, POST" } },
		);
	},
};

export default service;
