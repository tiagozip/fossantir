import { type Obj, type ObjectType, propertiesOf } from "./api";
import { formatValue, humanize } from "./ui";

export type BrowserPreview = [label: string, value: string][];

const singleLine = (value: unknown) => formatValue(value).replace(/\s+/g, " ").trim();

export const objectPreview = (obj: Obj, type?: ObjectType): BrowserPreview =>
	propertiesOf(obj)
		.filter(([key]) => key !== type?.titleProperty && key !== type?.primaryKey)
		.slice(0, 2)
		.map(([key, value]) => [type?.properties[key]?.displayName ?? humanize(key), singleLine(value)]);

export const documentPreview = (body: string, preview?: BrowserPreview, hasSource = false): BrowserPreview => {
	if (preview) return preview;
	const lines = body.split("\n").filter((line) => line.trim());
	if (!hasSource) return [["Text", singleLine(lines[0] ?? "")]];
	return lines.slice(0, 2).map((line) => {
		const index = line.indexOf(": ");
		return index < 0 ? ["Text", singleLine(line)] : [line.slice(0, index), singleLine(line.slice(index + 2))];
	});
};
