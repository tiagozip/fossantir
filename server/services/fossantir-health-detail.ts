import { currentUser } from "../lib/current-user";
import { resources } from "../lib/store";
import { json, type Service, serviceCount } from "../router";

const service: Service = {
	name: "fossantir-health-detail",
	prefix: "/fossantir/api/health-detail",
	handle: ({ path, method }) => {
		if (!currentUser().isAdmin)
			return json({ error: "only admins can call this api" }, { status: 403 });
		if (path !== service.prefix && path !== `${service.prefix}/`) return;
		if (method !== "GET") {
			return json(
				{ error: "Method not allowed" },
				{ status: 405, headers: { Allow: "GET" } },
			);
		}

		return json({
			serviceCount: serviceCount(),
			seededDatasetCount: resources.filter(
				(resource) => resource.type === "dataset",
			).length,
			uptimeSeconds: process.uptime(),
			memoryUsageBytes: process.memoryUsage(),
		});
	},
};

export default service;
