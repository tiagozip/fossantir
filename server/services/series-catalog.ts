import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { kvGet, kvSet } from "../db";
import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { json, type Ctx, type Service } from "../router";

type Json = Record<string, unknown>;
type CatalogSeries = Json & { seriesIdentifier: string; createdBy: string; createdAt: string; updatedAt: string };
type Locator = Json & { locatorId: string };
type Derived = Json & { derivedSeriesId: string; derivedSeriesUuid: string; qualified: boolean; createdAt: string; createdBy: string };
type State = { series: Record<string, CatalogSeries>; locators: Record<string, Locator[]>; derived: Record<string, Derived> };

const namespace = "time-series-catalog";
const prefix = "/time-series-catalog/api/catalog/series";

let queue: Promise<unknown> = Promise.resolve();
const exclusive = <T>(task: () => Promise<T>) => {
	const next = queue.then(task, task);
	queue = next.catch(() => undefined);
	return next;
};

const load = async (): Promise<State> => {
	const stored = await kvGet<Partial<State>>(namespace, "catalog");
	return { series: stored?.series ?? {}, locators: stored?.locators ?? {}, derived: stored?.derived ?? {} };
};
const save = (state: State) => kvSet(namespace, "catalog", state);

const isRecord = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const noContent = () => new Response(null, { status: 204 });
const seriesMissing = (seriesIdentifier: string) => resourceNotFound("Default:NotFound", { seriesIdentifier });
const derivedMissing = (seriesId: string) => resourceNotFound("Default:NotFound", { seriesId });
const invalid = (message: string) => invalidArgument("Default:InvalidArgument", { message });
const denied = (seriesIdentifier: string) => permissionDenied("Default:PermissionDenied", { seriesIdentifier });
const owns = (item?: { createdBy: string }) => !item || currentUser().isAdmin || item.createdBy === currentUser().id;

const idsOf = (input: unknown): string[] => {
	if (Array.isArray(input)) return input.map((item) => (isRecord(item) ? String(item.seriesIdentifier ?? item.seriesId ?? "") : String(item))).filter(Boolean);
	if (!isRecord(input)) return [];
	for (const key of ["seriesIdentifiers", "seriesIds", "derivedSeriesIds", "ids"])
		if (Array.isArray(input[key])) return idsOf(input[key]);
	return [];
};

const specsOf = (input: unknown): Array<[string, Json]> => {
	if (Array.isArray(input))
		return input.filter(isRecord).flatMap((item) => (typeof item.seriesIdentifier === "string" ? [[item.seriesIdentifier, item] as [string, Json]] : []));
	if (!isRecord(input)) return [];
	if (Array.isArray(input.series)) return specsOf(input.series);
	if (isRecord(input.series)) return specsOf(input.series);
	return Object.entries(input).filter((entry): entry is [string, Json] => isRecord(entry[1]));
};

const build = (seriesIdentifier: string, spec: Json, existing?: CatalogSeries): CatalogSeries => {
	const now = new Date().toISOString();
	return {
		...spec,
		seriesIdentifier,
		createdBy: existing?.createdBy ?? currentUser().id,
		createdAt: existing?.createdAt ?? now,
		updatedAt: now,
	};
};

const filterLocators = (locators: Locator[], filter: unknown) => {
	if (!isRecord(filter)) return locators;
	const criteria = isRecord(filter.filter) ? filter.filter : filter;
	const entries = Object.entries(criteria).filter(([key]) => criteria !== filter || !["seriesIdentifiers", "seriesIds", "ids"].includes(key));
	return locators.filter((locator) => entries.every(([key, value]) => isDeepStrictEqual(locator[key], value)));
};

const asLocators = (input: unknown): Json[] => {
	if (Array.isArray(input)) return input.filter(isRecord);
	if (!isRecord(input)) return [];
	if (Array.isArray(input.dataLocators)) return input.dataLocators.filter(isRecord);
	if (isRecord(input.dataLocator)) return [input.dataLocator];
	return [input];
};

const withLocatorIds = (locators: Json[]): Locator[] =>
	locators.map((locator) => ({ ...locator, locatorId: typeof locator.locatorId === "string" ? locator.locatorId : randomUUID() }));

const createDerived = (state: State, spec: Json, qualified: boolean) => {
	const derivedSeriesUuid = randomUUID();
	const derivedSeriesId = typeof spec.derivedSeriesId === "string" ? spec.derivedSeriesId : `ri.time-series-catalog.main.derived-series.${derivedSeriesUuid}`;
	if (!owns(state.derived[derivedSeriesId])) return undefined;
	const derived: Derived = { ...spec, derivedSeriesId, derivedSeriesUuid, qualified, createdAt: new Date().toISOString(), createdBy: currentUser().id };
	state.derived[derivedSeriesId] = derived;
	return derived;
};

const pick = <T>(record: Record<string, T>, ids: string[]) =>
	Object.fromEntries(ids.flatMap((id) => (record[id] ? [[id, record[id]]] : [])));

const handle = async ({ path, method, body }: Ctx) => {
	const parts = path.slice(prefix.length).split("/").filter(Boolean).map(decodeURIComponent);
	const [a, b] = parts;
	const input = method === "GET" ? undefined : await body();

	if (method === "POST" && parts.length === 1) {
		if (a === "batch-get") return json(pick((await load()).series, idsOf(input)));
		if (a === "read-series-permission") {
			const { series } = await load();
			return json(Object.fromEntries(idsOf(input).map((id) => [id, Boolean(series[id])])));
		}
		if (a === "data-locators-filtered") {
			const { locators } = await load();
			const ids = idsOf(input);
			return json(Object.fromEntries(ids.map((id) => [id, filterLocators(locators[id] ?? [], input)])));
		}
		if (a === "batch-create-if-not-exists" || a === "batch-upsert")
			return exclusive(async () => {
				const state = await load();
				const specs = specsOf(input);
				if (!specs.length) return invalid("expected series keyed by seriesIdentifier");
				const foreign = a === "batch-upsert" ? specs.find(([id]) => !owns(state.series[id])) : undefined;
				if (foreign) return denied(foreign[0]);
				const touched: Record<string, CatalogSeries> = {};
				for (const [id, spec] of specs) {
					const existing = state.series[id];
					if (existing && a === "batch-create-if-not-exists") {
						touched[id] = existing;
						continue;
					}
					touched[id] = build(id, spec, existing);
					state.series[id] = touched[id];
				}
				await save(state);
				return json(touched);
			});
		if (a === "batch-delete")
			return exclusive(async () => {
				const state = await load();
				const foreign = idsOf(input).find((id) => !owns(state.series[id]));
				if (foreign) return denied(foreign);
				for (const id of idsOf(input)) {
					delete state.series[id];
					delete state.locators[id];
				}
				await save(state);
				return noContent();
			});
		if (a === "derived" || a === "qualified-derived")
			return exclusive(async () => {
				if (!isRecord(input)) return invalid("expected a derived series definition");
				const state = await load();
				const derived = createDerived(state, input, a === "qualified-derived");
				if (!derived) return denied(String(input.derivedSeriesId));
				await save(state);
				return json(derived);
			});
	}

	if (a === "data-locators" && method === "POST" && parts.length === 2)
		return exclusive(async () => {
			const state = await load();
			if (b === "batch-put") {
				const entries = isRecord(input) ? Object.entries(isRecord(input.dataLocators) ? input.dataLocators : input) : [];
				for (const [id] of entries) {
					if (!state.series[id]) return seriesMissing(id);
					if (!owns(state.series[id])) return denied(id);
				}
				for (const [id, value] of entries) {
					state.locators[id] = [...(state.locators[id] ?? []), ...withLocatorIds(asLocators(value))];
				}
				await save(state);
				return noContent();
			}
			if (b === "batch-delete" || b === "batch-delete-filtered") {
				const foreign = idsOf(input).find((id) => !owns(state.series[id]));
				if (foreign) return denied(foreign);
				for (const id of idsOf(input))
					state.locators[id] = b === "batch-delete" ? [] : (state.locators[id] ?? []).filter((locator) => !filterLocators([locator], input).length);
				await save(state);
				return noContent();
			}
			return undefined;
		});

	if ((a === "derived" || a === "qualified-derived") && method === "POST" && parts.length === 2)
		return exclusive(async () => {
			const state = await load();
			if (a === "derived" && b === "batch") {
				const specs = Array.isArray(input) ? input : isRecord(input) && Array.isArray(input.derivedSeries) ? input.derivedSeries : [];
				const created = specs.filter(isRecord).map((spec) => createDerived(state, spec, false));
				if (created.some((item) => !item)) return denied("derived");
				await save(state);
				return json(created);
			}
			if (a === "derived" && b === "batch-get") return json(pick(state.derived, idsOf(input)));
			if (b !== "batch-delete") return undefined;
			const foreign = idsOf(input).find((id) => !owns(state.derived[id]));
			if (foreign) return denied(foreign);
			for (const id of idsOf(input)) if (state.derived[id]?.qualified === (a === "qualified-derived")) delete state.derived[id];
			await save(state);
			return noContent();
		});

	if (a === "derived" && method === "GET" && parts.length === 2) {
		const derived = (await load()).derived[b];
		return derived ? json(derived) : derivedMissing(b);
	}

	if (a === "derived-series-id-from-uuid" && method === "GET" && parts.length === 2) {
		const derived = Object.values((await load()).derived).find((item) => item.derivedSeriesUuid === b);
		return derived ? json(derived.derivedSeriesId) : derivedMissing(b);
	}

	if (!a || parts.length > 2) return undefined;

	if (parts.length === 1 && method === "GET") {
		const series = (await load()).series[a];
		return series ? json(series) : seriesMissing(a);
	}
	if (parts.length === 1 && method === "PUT")
		return exclusive(async () => {
			if (!isRecord(input)) return invalid("expected a series definition");
			const state = await load();
			if (!owns(state.series[a])) return denied(a);
			state.series[a] = build(a, input, state.series[a]);
			await save(state);
			return json(state.series[a]);
		});

	if (b === "data-locators" && method === "PUT")
		return exclusive(async () => {
			const state = await load();
			if (!state.series[a]) return seriesMissing(a);
			if (!owns(state.series[a])) return denied(a);
			state.locators[a] = [...(state.locators[a] ?? []), ...withLocatorIds(asLocators(input))];
			await save(state);
			return json(state.locators[a]);
		});
	if (b === "data-locators-filtered" && method === "POST") {
		const state = await load();
		if (!state.series[a]) return seriesMissing(a);
		return json(filterLocators(state.locators[a] ?? [], input));
	}
	return undefined;
};

export default { name: "seriesCatalog", prefix, handle } satisfies Service;
