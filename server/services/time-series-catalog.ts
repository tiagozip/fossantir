import { randomUUID } from "node:crypto";
import { kvGet, kvSet } from "../db";
import { AccessDeniedError, authorize, claim, type Decision, READ, WRITE } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { json, type Ctx, type Service } from "../router";

export type Series = {
	seriesIdentifier: string;
	name: string;
	description?: string;
	units: string[];
	customProperties: Record<string, string>;
	node: unknown;
	analysisRid: string | null;
	createdBy: string;
	createdAt: string;
	updatedAt: string;
};

export const seriesAccess = async (
	seriesId: string,
	operation: string,
	user = currentUser(),
): Promise<Decision> => {
	if (operation === WRITE) claim(seriesId, "time-series", user);
	return authorize(seriesId, operation, user);
};

const readable = async (seriesId: string) =>
	(await seriesAccess(seriesId, READ)).allowed;

const namespace = "time-series-catalog";
const defaultPageSize = 100;
const maxPageSize = 1000;

let queue: Promise<unknown> = Promise.resolve();

const exclusive = <T>(task: () => Promise<T>) => {
	const next = queue.then(task, task);
	queue = next.catch(() => undefined);
	return next;
};

const readAll = async () =>
	(await kvGet<Record<string, Series>>(namespace, "series")) ?? {};

const error = (
	status: number,
	errorCode: string,
	errorName: string,
	parameters: Record<string, unknown>,
) =>
	json(
		{ errorCode, errorName, errorInstanceId: randomUUID(), parameters },
		{ status },
	);

const notFound = (seriesId: string) =>
	error(404, "NOT_FOUND", "Default:NotFound", { seriesId });

const invalid = (message: string) =>
	error(400, "INVALID_ARGUMENT", "Default:InvalidArgument", { message });

const analysisOf = (url: URL) => url.searchParams.get("analysis") || null;

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const searchTextOf = (request: Record<string, unknown>) => {
	for (const key of ["searchText", "text", "query"]) {
		const value = request[key];
		if (typeof value === "string") return value;
		if (isRecord(value) && typeof value.text === "string") return value.text;
	}
	return "";
};

const matches = (series: Series, text: string) => {
	if (!text.trim()) return true;
	const haystack = [series.seriesIdentifier, series.name, series.description]
		.filter(Boolean)
		.join("\n")
		.toLowerCase();
	return text
		.toLowerCase()
		.split(/\s+/)
		.filter(Boolean)
		.every((term) => haystack.includes(term));
};

const search = async (
	request: Record<string, unknown>,
	analysis: string | null,
) => {
	const text = searchTextOf(request);
	const requested = Number(request.pageSize ?? request.limit);
	const pageSize =
		Number.isInteger(requested) && requested > 0
			? Math.min(requested, maxPageSize)
			: defaultPageSize;
	const offset = Number.parseInt(String(request.pageToken ?? "0"), 10);
	if (!Number.isInteger(offset) || offset < 0)
		return invalid("pageToken is invalid");
	const visible = new Set<string>();
	for (const series of Object.values(await readAll()))
		if (await readable(series.seriesIdentifier)) visible.add(series.seriesIdentifier);
	const all = Object.values(await readAll())
		.filter((series) => visible.has(series.seriesIdentifier))
		.filter((series) => !analysis || series.analysisRid === analysis)
		.filter((series) => matches(series, text))
		.sort(
			(a, b) =>
				a.name.localeCompare(b.name) ||
				a.seriesIdentifier.localeCompare(b.seriesIdentifier),
		);
	const results = all.slice(offset, offset + pageSize);
	const next = offset + pageSize;
	return json({
		results,
		nextPageToken: next < all.length ? String(next) : null,
	});
};

const batchFind = async (request: Record<string, unknown>) => {
	if (
		!Array.isArray(request.seriesIds) ||
		!request.seriesIds.every((id) => typeof id === "string")
	)
		return invalid("seriesIds must be a list of strings");
	const stored = await readAll();
	const results: Record<string, { result: Series }> = {};
	for (const id of request.seriesIds as string[]) {
		const series = stored[id];
		if (series && (await readable(id))) results[id] = { result: series };
	}
	return json({ results });
};

const upsert = async (request: Record<string, unknown>, analysis: string | null) => {
	if (typeof request.name !== "string" || !request.name.trim())
		return invalid("name is required");
	if (!isRecord(request.node)) return invalid("node is required");
	if (
		request.units !== undefined &&
		(!Array.isArray(request.units) ||
			!request.units.every((unit) => typeof unit === "string"))
	)
		return invalid("units must be a list of strings");
	const customProperties = request.customProperties ?? {};
	if (
		!isRecord(customProperties) ||
		!Object.values(customProperties).every((value) => typeof value === "string")
	)
		return invalid("customProperties must map strings to strings");
	const requestedId = request.seriesIdentifier;
	if (
		requestedId !== undefined &&
		requestedId !== null &&
		(typeof requestedId !== "string" || !requestedId)
	)
		return invalid("seriesIdentifier must be a non-empty string");
	const seriesIdentifier =
		(requestedId as string | null | undefined) ?? randomUUID();
	const decision = await seriesAccess(seriesIdentifier, WRITE);
	if (!decision.allowed) throw new AccessDeniedError(decision);
	return exclusive(async () => {
		const stored = await readAll();
		const existing = stored[seriesIdentifier];
		const now = new Date().toISOString();
		const series: Series = {
			seriesIdentifier,
			name: request.name as string,
			...(typeof request.description === "string"
				? { description: request.description }
				: {}),
			units: (request.units as string[] | undefined) ?? [],
			customProperties: customProperties as Record<string, string>,
			node: request.node,
			analysisRid: analysis ?? existing?.analysisRid ?? null,
			createdBy: existing?.createdBy ?? currentUser().id,
			createdAt: existing?.createdAt ?? now,
			updatedAt: now,
		};
		stored[seriesIdentifier] = series;
		await kvSet(namespace, "series", stored);
		return json(series);
	});
};

export const registerSyncedSeries = (seriesId: string) =>
	exclusive(async () => {
		const stored = await readAll();
		if (stored[seriesId]) return stored[seriesId];
		const now = new Date().toISOString();
		const series: Series = {
			seriesIdentifier: seriesId,
			name: seriesId,
			units: [],
			customProperties: {},
			node: { type: "raw", raw: { seriesId } },
			analysisRid: null,
			createdBy: currentUser().id,
			createdAt: now,
			updatedAt: now,
		};
		stored[seriesId] = series;
		await kvSet(namespace, "series", stored);
		return series;
	});

export const handleSeries = async (
	{ method, body, url }: Ctx,
	rest: string,
) => {
	const analysis = analysisOf(url);
	if (rest === "/searchFieldOptions" && method === "POST")
		return json({});
	if (rest === "/search" && method === "POST")
		return search(((await body()) ?? {}) as Record<string, unknown>, analysis);
	if (rest === "/batch-find" && method === "POST")
		return batchFind(((await body()) ?? {}) as Record<string, unknown>);
	if (rest === "/derived" && method === "POST")
		return upsert(((await body()) ?? {}) as Record<string, unknown>, analysis);
	const segments = rest.split("/").filter(Boolean);
	if (segments.length !== 1 || method !== "GET") return undefined;
	const seriesId = decodeURIComponent(segments[0]);
	const series = (await readAll())[seriesId];
	if (!series || !(await readable(seriesId))) return notFound(seriesId);
	if (analysis && series.analysisRid !== analysis) return notFound(seriesId);
	return json(series);
};

const quiverPrefix = "/quiver/api/series/v1";

export const quiverSeries: Service = {
	name: "quiverSeries",
	prefix: quiverPrefix,
	handle: (ctx) => handleSeries(ctx, ctx.path.slice(quiverPrefix.length)),
};

const prefix = "/time-series-catalog/api";

const svc: Service = {
	name: "timeSeriesCatalog",
	prefix,
	handle: (ctx) => {
		const rest = ctx.path.slice(prefix.length);
		if (!rest.startsWith("/series/v1/")) return undefined;
		return handleSeries(ctx, rest.slice("/series/v1".length));
	},
};

export default svc;
