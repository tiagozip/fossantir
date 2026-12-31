import { expect, test } from "bun:test";
import { visibleSelection } from "../../web/gotham/logx-selection";

test("selected shipment follows the visible filtered result set", () => {
	const all = [
		{ orderId: "hidden", storeId: "west" },
		{ orderId: "shown", storeId: "east" },
	];
	const visible = all.filter((shipment) => shipment.storeId === "east");

	expect(visibleSelection(all, "hidden")?.orderId).toBe("hidden");
	expect(visibleSelection(visible, "hidden")).toBeUndefined();
	expect(visibleSelection(visible, "shown")?.orderId).toBe("shown");
});
