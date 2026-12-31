export const layerSettingsSignature = (names: Record<string, string>, descriptions: Record<string, string>, locks: ReadonlySet<string>): string => JSON.stringify([
	Object.entries(names).filter(([, value]) => !!value).sort(([a], [b]) => a.localeCompare(b)),
	Object.entries(descriptions).filter(([, value]) => !!value).sort(([a], [b]) => a.localeCompare(b)),
	[...locks].sort(),
]);
