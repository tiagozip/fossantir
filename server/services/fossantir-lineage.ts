import { resources } from "../lib/store";
import { json, type Service } from "../router";

const prefix = "/fossantir/api/lineage";

export default {
	name: "fossantir-lineage",
	prefix,
	handle: ({ method, path }) => {
		if (method !== "GET") {
			return json(
				{ error: "Method not allowed" },
				{
					status: 405,
					headers: { allow: "GET" },
				},
			);
		}

		const nodes = resources
			.filter((resource) => resource.type === "dataset")
			.map(({ rid, name }) => ({ rid, name }));
		const airports = nodes.find(
			(node) => node.rid === "ri.foundry.main.dataset.airports",
		);
		const flights = nodes.find(
			(node) => node.rid === "ri.foundry.main.dataset.flights",
		);
		const edges =
			airports && flights
				? [{ source: airports.rid, target: flights.rid }]
				: [];
		const suffix = path.slice(prefix.length).replace(/\/$/, "");

		if (!suffix) return json({ nodes, edges, synthetic: true });
		if (!suffix.startsWith("/") || suffix.slice(1).includes("/")) {
			return json({ error: "Not found" }, { status: 404 });
		}

		let rid: string;
		try {
			rid = decodeURIComponent(suffix.slice(1));
		} catch {
			return json({ error: "Invalid dataset rid" }, { status: 400 });
		}

		const dataset = nodes.find((node) => node.rid === rid);
		if (!dataset) {
			return json({ error: "Dataset not found", rid }, { status: 404 });
		}

		const upstream = nodes.filter((node) =>
			edges.some((edge) => edge.source === node.rid && edge.target === rid),
		);
		const downstream = nodes.filter((node) =>
			edges.some((edge) => edge.source === rid && edge.target === node.rid),
		);

		return json({
			...dataset,
			upstream,
			downstream,
			edges: edges.filter((edge) => edge.source === rid || edge.target === rid),
			synthetic: true,
		});
	},
} satisfies Service;
