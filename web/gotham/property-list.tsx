import type { Obj, ObjectType } from "./api";
import { formatValue, humanize } from "./ui";

export const PropertyList = ({ obj, type }: { obj: Obj; type?: ObjectType }) => (
	<dl className="gx-props">
		{Object.entries(obj)
			.filter(([key]) => !key.startsWith("__"))
			.map(([key, value]) => (
				<div key={key} className="gx-prop">
					<dt>{type?.properties[key]?.displayName ?? humanize(key)}</dt>
					<dd>{formatValue(value)}</dd>
				</div>
			))}
	</dl>
);
