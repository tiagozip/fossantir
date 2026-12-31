import { isDataset, resources, schemaOf } from "../lib/store";
import { json, type Service } from "../router";

const prefix = "/fossantir/api/schema-export";

const service: Service = {
	name: "fossantir-schema-export",
	prefix,
	handle: ({ path, method }) => {
		if (method !== "GET")
			return json(
				{ error: "method not allowed" },
				{ status: 405, headers: { Allow: "GET" } },
			);

		const rest = path.slice(prefix.length);
		if (rest === "" || rest === "/")
			return json(
				resources
					.filter((resource) => resource.type === "dataset")
					.map((resource) => schemaOf(resource.rid))
					.filter((schema) => schema !== undefined),
			);

		const rid = rest.slice(1);
		if (rid.includes("/") || !isDataset(rid))
			return json({ error: "dataset not found" }, { status: 404 });

		const schema = schemaOf(rid);
		if (!schema) return json({ error: "schema not found" }, { status: 404 });
		return json(schema);
	},
};

export default service;
