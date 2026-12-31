export const orderDate = (value: unknown, days = 0) => {
	const time = Date.parse(String(value));
	const date = new Date(time + days * 86400000);
	return Number.isFinite(date.getTime()) ? date.toISOString() : "";
};

export const isLate = (eta: string, stage: string, deliveredAt?: string, now = Date.now()) => {
	const due = Date.parse(eta);
	if (!Number.isFinite(due)) return false;
	if (stage !== "Delivered") return now > due;
	const delivered = Date.parse(deliveredAt ?? "");
	return Number.isFinite(delivered) && delivered > due;
};

export const shipmentDate = (value: string, compact = false) => {
	const date = new Date(value);
	if (!Number.isFinite(date.getTime())) return "Unknown";
	return date.toLocaleDateString(undefined, compact ? { month: "short", day: "numeric" } : undefined);
};
