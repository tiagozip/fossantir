import { expect, test } from "bun:test";
import { popoverModifiers } from "../../web/gotham/workbench-popover";

test("Workbench menu placement can move beyond its anchor to stay within the viewport", () => {
	expect(popoverModifiers.flip?.options?.fallbackPlacements).toEqual(["top-start", "top-end", "bottom-start", "bottom-end"]);
	expect(popoverModifiers.preventOverflow?.options).toEqual({ altAxis: true, tether: false, padding: 4 });
});
