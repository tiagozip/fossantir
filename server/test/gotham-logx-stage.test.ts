import { expect, test } from "bun:test";
import { shipmentStage } from "../../web/gotham/logx-stage";

test("unknown saved shipment stages fall back to the source status", () => {
	expect(shipmentStage("Packed", "delivered")).toBe("Packed");
	expect(shipmentStage("unexpected", "shipped")).toBe("In transit");
	expect(shipmentStage("unexpected", "delivered")).toBe("Delivered");
	expect(shipmentStage(null, "toString")).toBe("Ordered");
	expect(shipmentStage(undefined, "placed")).toBe("Ordered");
});
