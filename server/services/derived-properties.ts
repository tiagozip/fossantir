import { AccessDeniedError } from "../lib/access";
import { invalidArgument } from "../lib/conjure";
import { MarkingAccessError } from "../lib/markings-enforce";
import { linkTypeDefs, objectTypeDefs } from "../lib/store";
import { json, type Ctx, type Service } from "../router";
import objectSets, { pageObjectSet } from "./object-set-service";

type Json = Record<string, any>;
const record = (value: unknown): value is Json => !!value && typeof value === "object" && !Array.isArray(value);
const plain = (value: any): any => record(value) && typeof value.type === "string" ? value[value.type] : value;
const propertyId = (value: any): string => typeof value === "string" ? value : value?.property ?? value?.derivedProperty ?? value?.propertyId;
const property = (object: Json, id: any) => {
	const key = propertyId(id);
	return object.derivedProperties?.[key] ?? object.properties?.[key];
};
const locator = (object: Json) => ({ objectTypeRid: object.objectTypeRid, objectPrimaryKey: object.primaryKey });
const objectRidOf = (value: Json): string | undefined => {
	if (typeof value.objectRid === "string") return value.objectRid;
	const type = objectTypeDefs.find((entry) => entry.rid === value.objectTypeRid);
	const typeId = type?.id ?? (typeof value.objectTypeRid === "string" ? value.objectTypeRid.split(".").pop() : undefined);
	if (!typeId || !record(value.objectPrimaryKey)) return undefined;
	const pk = type ? value.objectPrimaryKey[`ri.ontology.main.property.${type.id}.${type.primaryKey}`] ?? value.objectPrimaryKey[type.primaryKey] : Object.values(value.objectPrimaryKey)[0];
	return pk !== undefined ? `ri.phonograph2-objects.main.object.${typeId}.${encodeURIComponent(String(plain(pk)))}` : undefined;
};
const translate = (value: any): any => {
	if (Array.isArray(value)) return value.map(translate);
	if (!record(value)) return value;
	if (value.type === "derivedProperty") throw new Error("derived-property filters require materialization");
	if (value.type === "static" && value.static?.objectLocators)
		return { type: "static", static: { objectRids: value.static.objectLocators.map(objectRidOf).filter(Boolean) } };
	return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, key === "propertyId" && record(item) && item.type === "property" ? item.property : translate(item)]));
};
const numberValue = (value: number | null) => value === null || !Number.isFinite(value) ? { type: "null", null: {} } : { type: "double", double: value };
const calculation = (node: Json, object: Json, depth = 0): any => {
	if (depth > 50) throw new Error("calculation exceeds depth limit");
	if (node.type === "literal") return node.literal;
	if (node.type === "property") return property(object, node.property) ?? { type: "null", null: {} };
	if (node.type !== "operation") throw new Error(`unsupported calculation ${node.type}`);
	const op = node.operation;
	const args = op[op.type];
	const a = plain(calculation(args.node ?? args.node1, object, depth + 1));
	const b = args.node2 ? plain(calculation(args.node2, object, depth + 1)) : undefined;
	if (a == null || (args.node2 && b == null)) return numberValue(null);
	if (typeof a !== "number" || (args.node2 && typeof b !== "number")) throw new Error("calculation requires numeric operands");
	switch (op.type) {
		case "add": return numberValue(a + b);
		case "subtract": return numberValue(a - b);
		case "multiply": return numberValue(a * b);
		case "divide": return numberValue(b === 0 ? null : a / b);
		case "negate": return numberValue(-a);
		case "absolute": return numberValue(Math.abs(a));
		default: throw new Error(`unsupported operation ${op.type}`);
	}
};
const metric = (objects: Json[], spec: Json): number | null => {
	if (spec.type === "count") return objects.length;
	const values = objects.map((object) => plain(property(object, spec[spec.type]?.propertyId))).filter((value) => value != null);
	if (spec.type === "cardinality") return new Set(values.map((value) => JSON.stringify(value))).size;
	if (!values.length) return null;
	if (values.some((value) => typeof value !== "number" && !Number.isFinite(Number(value)))) throw new Error("metric requires numeric values");
	const numbers = values.map(Number);
	const total = numbers.reduce((sum, value) => sum + value, 0);
	switch (spec.type) {
		case "sum": return total;
		case "avg": return total / numbers.length;
		case "min": return Math.min(...numbers);
		case "max": return Math.max(...numbers);
		default: throw new Error(`unsupported metric ${spec.type}`);
	}
};
const foundryObject = async (object: Json | null, definitions: Json): Promise<Json | null> => {
	if (!object) return null;
	const result: Json = { objectLocator: locator(object), properties: object.properties, derivedProperties: {} };
	const pending = new Set<string>();
	const resolve = async (id: string): Promise<void> => {
		if (id in result.derivedProperties) return;
		if (pending.has(id)) throw new Error("cyclic derived properties");
		const spec = definitions[id];
		if (!spec || spec.objectTypeRid !== object.objectTypeRid) return;
		pending.add(id);
		const definition = spec.definition;
		const inner = definition[definition.type];
		if (definition.type === "calculatedProperty") {
			const dependencies = (node: any): string[] => {
				if (!record(node)) return [];
				if (node.type === "derivedProperty") return [node.derivedProperty];
				return Object.values(node).flatMap(dependencies);
			};
			for (const dependency of dependencies(inner.calculation)) await resolve(dependency);
			result.derivedProperties[id] = calculation(inner.calculation, result);
		} else if (definition.type === "linkedObjectProperty" || definition.type === "linkedObjectsAggregationProperty") {
			const link = linkTypeDefs.find((entry) => entry.rid === inner.linkTypeRid || entry.id === inner.linkTypeRid);
			if (!link) throw new Error("unknown link type");
			const forward = inner.linkDirection === "FORWARD";
			const source = forward ? link.fromObjectType : link.toObjectType;
			const target = forward ? link.toObjectType : link.fromObjectType;
			const sourceKey = forward ? link.fromKey : link.toKey;
			const targetKey = forward ? link.toKey : link.fromKey;
			if (source !== object.objectTypeId) throw new Error("link direction does not match object type");
			const value = object.properties[`ri.ontology.main.property.${source}.${sourceKey}`];
			let set: Json = { type: "filtered", filtered: { objectSet: { type: "base", base: { objectTypeId: target } }, filter: { type: "exactMatch", exactMatch: { propertyId: targetKey, terms: [value] } } } };
			if (inner.filter) set = { type: "filtered", filtered: { objectSet: set, filter: translate(inner.filter) } };
			const page = value ? await pageObjectSet(set, [], 10000) : { objects: [], total: 0 };
			if (page.total > 10000) throw new Error("linked aggregation exceeds local row limit");
			result.derivedProperties[id] = definition.type === "linkedObjectProperty" ? page.objects[0]?.properties[inner.targetPropertyRid] ?? { type: "null", null: {} } : numberValue(metric(page.objects, inner.metric));
		} else throw new Error(`unsupported derived property ${definition.type}`);
		pending.delete(id);
	};
	for (const id of Object.keys(definitions)) await resolve(id);
	return result;
};
const aggregate = (objects: Json[], aggregation: Json, metrics = aggregation.metrics ?? {}, depth = 0): Json => {
	if (depth > 10) throw new Error("aggregation exceeds depth limit");
	const values = Object.fromEntries(Object.entries(metrics).map(([key, spec]) => [key, metric(objects, spec as Json)]));
	const sub = aggregation.subAggregation;
	if (!sub) return { metrics: values, subAggregation: null };
	if (sub.dimension?.type !== "propertyValue" || sub.dimension.propertyValue.bucketing?.type !== "exactValue") throw new Error("only exact-value property bucketing is supported");
	const groups = new Map<string, { key: any; rows: Json[] }>();
	for (const object of objects) {
		const key = plain(property(object, sub.dimension.propertyValue.propertyId));
		if (key == null) continue;
		const encoded = JSON.stringify(key);
		const group = groups.get(encoded) ?? { key, rows: [] };
		group.rows.push(object);
		groups.set(encoded, group);
	}
	const buckets = [...groups.values()].map(({ key, rows }) => ({ key, ...aggregate(rows, sub, metrics, depth + 1) }));
	for (const order of [...(sub.ordering ?? [])].reverse()) {
		const inner = order[order.type];
		buckets.sort((a, b) => {
			const left = order.type === "valueOrdering" ? a.metrics[inner.metricName] : a.key;
			const right = order.type === "valueOrdering" ? b.metrics[inner.metricName] : b.key;
			return (left < right ? -1 : left > right ? 1 : 0) * (inner.direction === "DESCENDING" ? -1 : 1);
		});
	}
	return { metrics: values, subAggregation: { buckets } };
};
export const derivedPropertiesRoute = async ({ path, method, url, body, req }: Ctx): Promise<Response | undefined> => {
	const rest = path.slice("/ai-fde/api".length);
	if (method !== "PUT" || !["/derivedProperties/objectSets/objects", "/derivedProperties/objects/load", "/derivedProperties/objectSets/aggregate"].includes(rest)) return undefined;
	const input = await body();
	try {
		if (!record(input)) throw new Error("expected object");
		const definitions = input.derivedProperties ?? {};
		if (!record(definitions)) throw new Error("derivedProperties must be keyed by id");
		if (rest === "/derivedProperties/objects/load") {
			if (!Array.isArray(input.objectLocators)) throw new Error("objectLocators are required");
			const ids = input.objectLocators.map((entry: unknown) => record(entry) ? objectRidOf(entry) : undefined);
			const loaded = await objectSets.handle({ req, url, path: `${objectSets.prefix}/objects/load`, method: "PUT", body: async () => ({ objectIdentifiers: ids }) });
			if (!loaded) return undefined;
			const result = await loaded.json() as { results: Array<Json | null> };
			return json({ results: await Promise.all(result.results.map((object) => foundryObject(object, definitions))) });
		}
		if (!record(input.objectSet)) throw new Error("objectSet is required");
		const isAggregate = rest.endsWith("aggregate");
		const page = await pageObjectSet(translate(input.objectSet), translate(input.sorts ?? []), isAggregate ? 10000 : Math.min(Math.max(Number(input.pageSize) || 100, 1), 10000), isAggregate ? null : input.pageToken ?? null);
		if (!isAggregate) return json({ objectLocators: page.objects.map(locator), totalResults: page.total, nextPageToken: page.next });
		if (!record(input.aggregation)) throw new Error("aggregation is required");
		if (page.total > 10000) throw new Error("aggregation exceeds local row limit");
		const objects = await Promise.all(page.objects.map((object) => foundryObject(object, definitions)));
		return json({ result: aggregate(objects.filter((object): object is Json => object !== null), input.aggregation) });
	} catch (error) {
		if (error instanceof AccessDeniedError || error instanceof MarkingAccessError) throw error;
		return invalidArgument("Default:InvalidArgument", { message: String(error instanceof Error ? error.message : error) });
	}
};
export default { name: "derived-properties", prefix: "/ai-fde/api/derivedProperties", handle: derivedPropertiesRoute } satisfies Service;
