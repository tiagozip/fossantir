const singleRegions = [
	{ name: "side-head", x: 0, y: 52, width: 272, height: 46 },
	{ name: "side-upper-band", x: 0, y: 94, width: 272, height: 52 },
	{ name: "side-search", x: 0, y: 109, width: 272, height: 32 },
	{ name: "side-seam", x: 267, y: 98, width: 12, height: 562 },
	{ name: "panel-seam", x: 829, y: 52, width: 6, height: 615 },
	{ name: "panel-divider", x: 832, y: 98, width: 1, height: 515 },
	{ name: "room-header-divider", x: 272, y: 97, width: 560, height: 1 },
	{ name: "panel-header-divider", x: 833, y: 97, width: 261, height: 1 },
	{ name: "composer-band", x: 272, y: 612, width: 560, height: 55 },
];

const multiRegions = [
	{ name: "toolbar", x: 196, y: 24, width: 1007, height: 38 },
	{ name: "toolbar-leading-controls", x: 196, y: 24, width: 128, height: 38 },
	{ name: "sidebar", x: 0, y: 24, width: 196, height: 592 },
	{ name: "sidebar-top", x: 0, y: 24, width: 196, height: 38 },
	{ name: "search-chat", x: 0, y: 24, width: 196, height: 40 },
	{ name: "search-joined-channels", x: 0, y: 64, width: 196, height: 32 },
	{ name: "multi-view-location", x: 0, y: 96, width: 196, height: 32 },
	{ name: "sidebar-header", x: 0, y: 24, width: 196, height: 104 },
	{ name: "sidebar-list", x: 0, y: 128, width: 196, height: 488 },
	{ name: "columns", x: 196, y: 62, width: 1007, height: 554 },
	{ name: "toolbar-bottom-seam", x: 196, y: 61, width: 1007, height: 1 },
	{ name: "right-stack-seam", x: 612, y: 337, width: 591, height: 1 },
	{ name: "sidebar-seam", x: 195, y: 62, width: 1, height: 554 },
];

const europaRegions = [
	{ name: "composer-band", x: 274, y: 880, width: 1388, height: 72 },
	{ name: "composer-box", x: 290, y: 888, width: 1356, height: 58 },
	{ name: "sidebar-header", x: 0, y: 55, width: 274, height: 45 },
	{ name: "sidebar-search", x: 0, y: 100, width: 274, height: 45 },
	{ name: "search-enclosure", x: 16, y: 102, width: 244, height: 42 },
];

export const chatFrameRegions = (mode: string, scale: number, width: number, height: number) => {
	if (mode === "single" && scale === 1 && width === 1094 && height === 667) return singleRegions;
	if (mode === "multi" && scale === 0.75 && width === 1203 && height === 616) return multiRegions;
	if (mode === "europa" && scale === 1 && width === 1662 && height === 952) return europaRegions;
	return [];
};
