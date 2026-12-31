import type { IconName } from "@blueprintjs/icons";

export const propertyIcon = (dataType: string): IconName => {
	switch (dataType.toLowerCase()) {
		case "integer":
		case "long":
		case "float":
		case "double":
		case "decimal":
		case "number":
			return "numerical";
		case "boolean":
			return "tick-circle";
		case "date":
			return "calendar";
		case "datetime":
		case "timestamp":
			return "time";
		case "geo-point":
		case "geopoint":
		case "geoshape":
			return "geolocation";
		case "array":
			return "numbered-list";
		default:
			return "font";
	}
};
