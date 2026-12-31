export const logxStages = ["Ordered", "Packed", "In transit", "Delivered"] as const;
export type LogxStage = (typeof logxStages)[number];

export const shipmentStage = (override: unknown, status: unknown): LogxStage => {
	const stage = logxStages.find((stage) => stage === override);
	if (stage) return stage;
	if (status === "shipped") return "In transit";
	if (status === "delivered" || status === "returned") return "Delivered";
	return "Ordered";
};
