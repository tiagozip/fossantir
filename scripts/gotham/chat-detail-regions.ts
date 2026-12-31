export type DetailRegion = {
	name: string;
	x: number;
	y: number;
	width: number;
	height: number;
};

export const chatDetailRegions: DetailRegion[] = [
	{ name: "transcript", x: 274, y: 245, width: 340, height: 35 },
	{ name: "body", x: 305, y: 264, width: 320, height: 20 },
	{ name: "download", x: 305, y: 287, width: 260, height: 22 },
	{ name: "room-title", x: 274, y: 53, width: 265, height: 50 },
	{ name: "channel-row", x: 0, y: 174, width: 200, height: 34 },
	{ name: "channels-heading", x: 0, y: 145, width: 274, height: 27 },
	{ name: "intro", x: 274, y: 104, width: 420, height: 86 },
	{ name: "files-header", x: 832, y: 52, width: 262, height: 46 },
	{ name: "files-subtitle", x: 840, y: 74, width: 150, height: 14 },
	{ name: "file-card", x: 836, y: 120, width: 248, height: 70 },
	{ name: "close", x: 1054, y: 58, width: 40, height: 32 },
	{ name: "search", x: 0, y: 109, width: 274, height: 32 },
];

export const nativeChatReferenceSize = { width: 1094, height: 667 } as const;

export const assertNativeReferenceSize = (image: { width: number; height: number }) => {
	if (image.width !== nativeChatReferenceSize.width || image.height !== nativeChatReferenceSize.height)
		throw new Error(`Expected a 1094×667 native Chat reference, got ${image.width}×${image.height}`);
};

export const assertRegionInside = (
	region: DetailRegion,
	image: { width: number; height: number },
) => {
	const dimensions = [region.x, region.y, region.width, region.height];
	if (!dimensions.every(Number.isInteger)) throw new Error("Region coordinates must be integers");
	if (region.x < 0 || region.y < 0 || region.width < 1 || region.height < 1)
		throw new Error("Region coordinates must be nonnegative with positive dimensions");
	if (region.x + region.width > image.width || region.y + region.height > image.height)
		throw new Error(`Region ${region.name} extends beyond the image`);
};
