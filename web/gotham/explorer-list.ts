export const maxExplorationSteps = 50;
export const explorationPathError = (count: number) => count > maxExplorationSteps ? `Reduce the filter path to ${maxExplorationSteps} steps or fewer to save this exploration.` : "";
export const maxListObjects = 5000;
export const maxListKeyLength = 299;

export const listSnapshotError = (keys: string[]) => {
	if (keys.length > maxListObjects) return "Select 5,000 objects or fewer to save a list.";
	if (keys.some((key) => key.length > maxListKeyLength)) return "An object ID is too long to save in a list.";
	return "";
};
