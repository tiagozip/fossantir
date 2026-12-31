import type { PopperCustomModifier } from "@blueprintjs/core";

export const fitBelowTrigger = (property: string, minimum = 96, margin = 8): PopperCustomModifier => ({
	name: `graphFit:${property}`,
	enabled: true,
	phase: "beforeWrite",
	requiresIfExists: ["offset", "preventOverflow", "flip"],
	fn: ({ state }) => {
		const top = state.modifiersData.popperOffsets?.y ?? 0;
		const available = window.innerHeight - top - margin;
		state.elements.popper.style.setProperty(property, `${Math.max(minimum, available)}px`);
	},
});
