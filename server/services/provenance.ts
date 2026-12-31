import { assertAccess, READ, readabilityFor, WRITE } from "../lib/access";
import { depths, lineageEdges } from "../lib/dataset-lineage";
import { explicitEdges, setDependencies } from "../lib/dependency-graph";
import { persistentMap } from "../lib/persistent-state";
import { byRid } from "../lib/store";
import { type Ctx, json, type Service } from "../router";
import foundryDependencyService from "./foundry-dependency-service";

type Locator = {
	resourceId: string;
	containerRid?: string;
	metadata?: unknown;
};

const { map: locators, save } = await persistentMap<string, Locator>(
	"provenance",
	"locators",
);

const prefix = "/provenance/api";
const directions = {
	downstreamRequest: ["down"],
	upstreamRequest: ["up"],
	bidirectionalRequest: ["up", "down"],
} as const;

const graphOf = (roots: string[], type: keyof typeof directions, depth?: number) => {
	const reached = new Set(roots);
	for (const direction of directions[type])
		for (const [rid, distance] of depths(lineageEdges(), roots, direction))
			if (depth === undefined || distance <= depth) reached.add(rid);
	const edges = lineageEdges()
		.filter(
			(edge) =>
				edge.kind !== "ontology" &&
				reached.has(edge.from) &&
				reached.has(edge.to),
		)
		.map((edge) => ({ dependency: edge.from, dependent: edge.to }));
	return { reached, edges };
};

const lookup = (id: string): Locator | undefined =>
	locators.get(id) ??
	(byRid(id) ? { resourceId: id, containerRid: id } : undefined);
const missing = () =>
	json(
		{ errorCode: "NOT_FOUND", errorName: "Provenance:ResourceNotFound" },
		{ status: 404 },
	);
const invalid = () =>
	json(
		{ errorCode: "INVALID_ARGUMENT", errorName: "Provenance:InvalidRequest" },
		{ status: 400 },
	);

export default {
	name: "provenance",
	prefix,
	async handle(ctx: Ctx) {
		if (ctx.path.startsWith(`${prefix}/dependencies/`))
			return foundryDependencyService.handle(ctx);
		const path = ctx.path.slice(prefix.length);
		const readable = await readabilityFor();
		const requireRead = async (...ids: string[]) => {
			for (const id of ids) await assertAccess(id, READ);
		};
		const requireWriteTo = async (...ids: string[]) => {
			for (const id of ids) await assertAccess(id, WRITE);
		};
		if (ctx.method === "POST" && path === "/provenance/containers/graph") {
			const body = await ctx.body();
			const request = body?.[body?.type];
			if (!request?.rootContainer) return invalid();
			if (!byRid(request.rootContainer)) return missing();
			await requireRead(request.rootContainer);
			return json({ ancestorContainers: [], descendantContainers: [] });
		}
		if (ctx.method === "POST" && path === "/provenance/resources/graph") {
			const body = await ctx.body();
			const request = body?.[body?.type];
			if (
				!(body?.type in directions) ||
				!Array.isArray(request?.rootResources) ||
				(request.depth !== undefined &&
					(!Number.isSafeInteger(request.depth) || request.depth < 0)) ||
				!request.rootResources.every((id: unknown) => typeof id === "string")
			)
				return invalid();
			const roots = request.rootResources as string[];
			if (roots.some((id) => !lookup(id))) return missing();
			await requireRead(...roots);
			const { reached, edges } = graphOf(roots, body.type, request.depth);
			return json({
				locators: Object.fromEntries(
					[...reached]
						.filter((id) => lookup(id) && readable(id))
						.map((id) => [id, lookup(id)]),
				),
				edges: edges.filter(
					(edge) => readable(edge.dependency) && readable(edge.dependent),
				),
			});
		}
		if (
			ctx.method === "POST" &&
			(path === "/provenance/resources/register" ||
				path === "/provenance/batch/resources/register")
		) {
			const body = await ctx.body();
			const entries = path.includes("/batch/") ? body : [body];
			if (
				!Array.isArray(entries) ||
				entries.some(
					(entry) =>
						!entry ||
						typeof entry.resourceId !== "string" ||
						!entry.resourceId ||
						(entry.containerRid !== undefined &&
							typeof entry.containerRid !== "string"),
				)
			)
				return invalid();
			if (
				entries.some(
					(entry) => entry.containerRid && !byRid(entry.containerRid),
				)
			)
				return missing();
			await requireWriteTo(
				...entries.flatMap((entry) =>
					entry.containerRid
						? [entry.resourceId, entry.containerRid]
						: [entry.resourceId],
				),
			);
			for (const entry of entries) locators.set(entry.resourceId, { ...entry });
			save();
			return new Response(null, { status: 204 });
		}
		if (ctx.method === "POST" && path === "/provenance/batch/resources") {
			const body = await ctx.body();
			if (!Array.isArray(body) || body.some((id) => typeof id !== "string"))
				return invalid();
			return json(
				Object.fromEntries(
					body
						.filter((id) => lookup(id) && readable(id))
						.map((id) => [id, lookup(id)]),
				),
			);
		}
		if (
			ctx.method === "POST" &&
			(path === "/provenance/dependencies/register" ||
				path === "/provenance/batch/dependencies/register")
		) {
			const body = await ctx.body();
			const entries = path.includes("/batch/") ? body : [body];
			if (
				!Array.isArray(entries) ||
				entries.some(
					(entry) =>
						typeof entry?.resourceId !== "string" ||
						!Array.isArray(entry.dependencies),
				)
			)
				return invalid();
			await requireWriteTo(...entries.map((entry) => entry.resourceId));
			await requireRead(
				...entries.flatMap((entry) =>
					entry.dependencies.flatMap(
						(dependency: { resourceId?: string } | string) => {
							const id =
								typeof dependency === "string"
									? dependency
									: dependency?.resourceId;
							return typeof id === "string" ? [id] : [];
						},
					),
				),
			);
			for (const entry of entries)
				await setDependencies(
					entry.resourceId,
					entry.dependencies.map(
						(
							dependency:
								| { resourceId?: string; dependencyVersion?: string }
								| string,
						) => ({
							rid:
								typeof dependency === "string"
									? dependency
									: dependency.resourceId,
							dependencyVersion:
								typeof dependency === "string"
									? undefined
									: dependency.dependencyVersion,
						}),
					),
				);
			return new Response(null, { status: 204 });
		}
		const listed = (id: string) => ({
			resourceId: id,
			dependencies: explicitEdges()
				.filter((edge) => edge.dependent === id && readable(edge.dependency))
				.map((edge) => ({
					resourceId: edge.dependency,
					assumedMarkingIds: [],
					dependencyType: "SECURED",
				})),
		});
		if (ctx.method === "POST" && path === "/provenance/batch/dependencies") {
			const body = await ctx.body();
			if (!Array.isArray(body) || body.some((id) => typeof id !== "string"))
				return invalid();
			return json(
				Object.fromEntries(
					body
						.filter(
							(id) =>
								readable(id) &&
								explicitEdges().some((edge) => edge.dependent === id),
						)
						.map((id) => [id, listed(id)]),
				),
			);
		}
		const single = path.match(/^\/provenance\/dependencies\/([^/]+)$/);
		if (ctx.method === "GET" && single && single[1] !== "register") {
			await requireRead(decodeURIComponent(single[1]));
			return json(listed(decodeURIComponent(single[1])));
		}
		if (
			ctx.method === "POST" &&
			(path === "/provenance/containers/resources" ||
				path === "/provenance/batch/containers/resources")
		) {
			const body = await ctx.body();
			const containers = Array.isArray(body)
				? body
				: (body?.containerRids ?? []);
			if (
				!Array.isArray(containers) ||
				containers.some((id) => typeof id !== "string")
			)
				return invalid();
			const result = Object.fromEntries(containers.map((id) => [id, []]));
			return path.includes("/batch/") ? json(result) : json({ resources: [] });
		}
		const match = path.match(
			/^\/provenance\/resources\/([^/]+)(?:\/(metadata|container))?$/,
		);
		if (!match) return undefined;
		if (ctx.method !== (match[2] ? "POST" : "GET")) return undefined;
		const id = decodeURIComponent(match[1]);
		const locator = lookup(id);
		if (!locator) return missing();
		if (!match[2]) {
			await requireRead(id);
			return json(locator);
		}
		await requireWriteTo(id);
		const body = await ctx.body();
		if (match[2] === "metadata") {
			locators.set(id, { ...locator, metadata: body });
			save();
			return new Response(null, { status: 204 });
		}
		if (typeof body !== "string") return invalid();
		if (!byRid(body)) return missing();
		await requireWriteTo(body);
		locators.set(id, { ...locator, containerRid: body });
		save();
		return new Response(null, { status: 204 });
	},
} satisfies Service;
