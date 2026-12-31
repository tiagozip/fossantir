import { expect, test } from "bun:test";
import { isLate, orderDate, shipmentDate } from "../../web/gotham/logx-dates";

test("shipment dates tolerate missing or malformed order timestamps", () => {
	expect(orderDate("2026-01-01T00:00:00Z", 5)).toBe("2026-01-06T00:00:00.000Z");
	expect(orderDate(undefined, 5)).toBe("");
	expect(orderDate("not-a-date", 5)).toBe("");
	expect(shipmentDate("")).toBe("Unknown");
	expect(shipmentDate("not-a-date", true)).toBe("Unknown");
});

test("delivery lateness compares instants across timezone offsets", () => {
	const eta = "2026-01-06T00:00:00.000Z";
	expect(isLate(eta, "Delivered", "2026-01-05T21:00:00-02:00")).toBe(false);
	expect(isLate(eta, "Delivered", "2026-01-05T21:00:00-04:00")).toBe(true);
	expect(isLate(eta, "Delivered", "not-a-date")).toBe(false);
	expect(isLate("", "Delivered", "2026-01-05T21:00:00-04:00")).toBe(false);
});
