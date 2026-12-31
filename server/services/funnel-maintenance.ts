import { aiFdeMaintenance } from "../lib/ai-fde-maintenance";
import type { Service } from "../router";

export default {
	name: "funnel-maintenance",
	prefix: "/objects-data-funnel/api/maintenance",
	handle: aiFdeMaintenance,
} satisfies Service;
