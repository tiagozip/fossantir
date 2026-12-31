import { byRid, org } from "../lib/store";

type Tagged = { type?: string; [key: string]: any };
type Target = { kind: string; values: Set<string> };
type Matcher = { kind: string; value: string; include: boolean };

const orgScope = { type: "organizationRid", organizationRid: org.rid };

const asRecord = (value: unknown): Tagged =>
	value && typeof value === "object" ? (value as Tagged) : {};

const ancestorsOf = (rid: string) => {
	const chain = new Set<string>([rid]);
	let current = byRid(rid);
	while (current?.parent && !chain.has(current.parent)) {
		chain.add(current.parent);
		current = byRid(current.parent);
	}
	return chain;
};

const principalIdOf = (value: unknown) =>
	typeof value === "string" ? value : asRecord(value).principalId;

export const targetOf = (item: unknown): Target | undefined => {
	if (typeof item === "string")
		return { kind: "location", values: ancestorsOf(item) };
	const id = asRecord(item);
	if (id.type === "checkpointedResourceRid")
		return {
			kind: "location",
			values: ancestorsOf(String(id.checkpointedResourceRid)),
		};
	if (id.type === "checkpointedMarkingId")
		return {
			kind: "marking",
			values: new Set([String(id.checkpointedMarkingId)]),
		};
	if (id.type === "checkpointedPrincipalId") {
		const principal = principalIdOf(id.checkpointedPrincipalId);
		return principal
			? { kind: "principal", values: new Set([String(principal)]) }
			: undefined;
	}
	if (id.type === "checkpointedActionTypeRid")
		return {
			kind: "actionType",
			values: new Set([String(id.checkpointedActionTypeRid)]),
		};
	return undefined;
};

const matcherOf = (raw: unknown): Matcher | undefined => {
	const matcher = asRecord(raw);
	if (matcher.resourceMatcher) {
		const inner = asRecord(matcher.resourceMatcher);
		const include = matcher.matcherType !== "EXCLUDE";
		if (
			inner.type === "compassMatcher" ||
			inner.type === "compassLocationMatcher"
		)
			return {
				kind: "location",
				value: String(asRecord(inner[inner.type]).resourceRid),
				include,
			};
		if (inner.type === "markingMatcher")
			return {
				kind: "marking",
				value: String(asRecord(inner.markingMatcher).markingId),
				include,
			};
		return undefined;
	}
	const body = asRecord(matcher[String(matcher.type)]);
	if (matcher.type === "locationMatcher")
		return { kind: "location", value: String(body.rid), include: true };
	if (matcher.type === "markingMatcher")
		return { kind: "marking", value: String(body.markingId), include: true };
	if (matcher.type === "principalMatcher")
		return {
			kind: "principal",
			value: String(body.principalId),
			include: true,
		};
	if (matcher.type === "selectedPrincipalMatcher")
		return {
			kind: "principal",
			value: String(body.selectedPrincipalId),
			include: true,
		};
	if (matcher.type === "actionTypeMatcher")
		return {
			kind: "actionType",
			value: String(asRecord(body.rid).rid ?? body.rid),
			include: true,
		};
	return undefined;
};

const matchersOf = (raw: unknown) =>
	(Array.isArray(raw) ? raw : []).map(matcherOf);

const hits = (matchers: (Matcher | undefined)[], target: Target) =>
	matchers.some(
		(matcher) =>
			matcher !== undefined &&
			matcher.kind === target.kind &&
			target.values.has(matcher.value),
	);

export const appliesToItems = (
	config: Record<string, unknown>,
	items: unknown[],
) => {
	const declared = matchersOf(config.matchers);
	const includes = declared.filter((matcher) => matcher?.include !== false);
	const excludes = [
		...declared.filter((matcher) => matcher?.include === false),
		...matchersOf(config.exemptionMatchers),
	];
	return items.some((item) => {
		const target = targetOf(item);
		if (!target) return declared.length === 0;
		if (hits(excludes, target)) return false;
		return declared.length === 0 || hits(includes, target);
	});
};

export const inScope = (config: Record<string, unknown>, scope: unknown) => {
	if (scope === undefined || scope === null) return true;
	const own = asRecord(config.scopeRid ?? orgScope);
	const wanted = asRecord(scope);
	if (typeof scope === "string") return own[String(own.type)] === scope;
	return (
		own.type === wanted.type &&
		own[String(own.type)] === wanted[String(wanted.type)]
	);
};

export const itemsOf = (body: Tagged) => {
	const items: unknown[] = [];
	if (body.checkpointedItem != null) items.push(body.checkpointedItem);
	if (Array.isArray(body.checkpointedItems))
		for (const entry of body.checkpointedItems)
			items.push(asRecord(entry).checkpointedItemId ?? entry);
	return items;
};

export const hasType = (config: Record<string, unknown>, wanted: unknown) => {
	if (!wanted) return true;
	const own = config.checkpointType;
	if (typeof own === "string") return own === wanted;
	const set = asRecord(own).typeInSet;
	return Array.isArray(set) && set.includes(wanted);
};

type Record = { [key: string]: unknown };
type Filter = Tagged;

const asList = (value: unknown) => (Array.isArray(value) ? value : []);

const sameItem = (a: unknown, b: unknown) =>
	JSON.stringify(a) === JSON.stringify(b);

const recordItems = (record: Record) => asList(record.checkpointedItemIds);

const scopeNamespace = (config: Record | undefined) => {
	const scope = asRecord(config?.scopeRid);
	return scope.type === "namespaceRid" ? scope.namespaceRid : undefined;
};

export const knownFilters = new Set([
	"organization",
	"namespaceRid",
	"checkpointedItem",
	"checkpointType",
	"actingUser",
	"timestamp",
	"interactionRid",
]);

export const filtersOf = (body: Tagged) => {
	const filters = body.filters ?? [];
	if (!Array.isArray(filters)) return undefined;
	const parsed = filters.map(asRecord) as Filter[];
	return parsed.every((filter) => knownFilters.has(String(filter.type)))
		? parsed
		: undefined;
};

export const matchesFilter = (
	record: Record,
	filter: Filter,
	configs: Map<string, Record>,
) => {
	const body = asRecord(filter[String(filter.type)]);
	switch (filter.type) {
		case "organization":
			return asList(body.organizationRids).includes(record.organizationRid);
		case "namespaceRid": {
			const config = configs.get(String(record.checkpointConfigRid));
			const namespace = record.namespaceRid ?? scopeNamespace(config);
			return asList(body.namespaceRids).includes(namespace);
		}
		case "checkpointedItem":
			return asList(body.checkpointedItemIds).some((wanted) =>
				recordItems(record).some((item) => sameItem(item, wanted)),
			);
		case "checkpointType":
			return asList(body.types).includes(record.type);
		case "actingUser":
			return asList(body.userIds).includes(record.createdBy);
		case "timestamp": {
			const at = Date.parse(String(record.createdAt));
			const start = body.startTime ? Date.parse(String(body.startTime)) : null;
			const end = body.endTime ? Date.parse(String(body.endTime)) : null;
			return (start === null || at >= start) && (end === null || at <= end);
		}
		case "interactionRid":
			return asList(body.rids).includes(record.interactionRid);
		default:
			return false;
	}
};
