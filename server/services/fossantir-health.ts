import { readdirSync } from "node:fs";
import { resources } from "../lib/store";
import { type Ctx, json, type Service } from "../router";

export default {
	name: "fossantir-health",
	prefix: "/fossantir/api/health",
	handle({ path, method }: Ctx) {
		if (path !== this.prefix && path !== `${this.prefix}/`)
			return json({ error: "not found" }, { status: 404 });
		if (method !== "GET")
			return json(
				{ error: "method not allowed" },
				{ status: 405, headers: { Allow: "GET" } },
			);
		return json(
			{
				status: "ok",
				datasets: resources.filter((resource) => resource.type === "dataset")
					.length,
				services: readdirSync(import.meta.dir)
					.filter(
						(name) =>
							name.endsWith(".ts") &&
							!name.startsWith("_") &&
							!name.endsWith(".test.ts"),
					)
					.map((name) => name.slice(0, -3))
					.sort(),
				uptimeSeconds: Math.floor(process.uptime()),
			},
			{ headers: { "cache-control": "no-store" } },
		);
	},
} satisfies Service;
