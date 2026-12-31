import type { PopperModifierOverrides } from "@blueprintjs/core";

export const popoverModifiers: PopperModifierOverrides = {
	flip: { options: { fallbackPlacements: ["top-start", "top-end", "bottom-start", "bottom-end"] } },
	preventOverflow: { options: { altAxis: true, tether: false, padding: 4 } },
};
