import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { kvGet, kvSet } from "../db";
import {
	autoAttributes,
	clusters,
	findDuplicates,
	type MatchAttribute,
	type MatchRecord,
} from "../lib/entity-match";
import { authorize, rawReadAllowed, readabilityFor } from "../lib/access";
import { json, type Service } from "../router";
import { objectTypes, rowsOfAsync } from "./phonograph2-objects";

type Ref = { type: string; pk: string };
type Proposal = {
	id: string;
	left: Ref;
	right: Ref;
	score: number | null;
	attributes: { name: string; score: number }[];
	status: "PENDING" | "ACCEPTED" | "REJECTED";
	survivor: Ref | null;
	note: string;
	createdAt: string;
	decidedAt: string | null;
};

const prefix = "/fossantir/api/entity-resolution";
const appFile = join(import.meta.dir, "../../examples/apps/resolve/index.html");
const maxRecords = 20_000;
const proposals = new Map<string, Proposal>();
let loaded = false;

const load = async () => {
	if (loaded) return;
	loaded = true;
	const stored = await kvGet<Proposal[]>("entity-resolution", "proposals").catch(
		() => undefined,
	);
	for (const proposal of stored ?? []) proposals.set(proposal.id, proposal);
};

const save = () =>
	kvSet("entity-resolution", "proposals", [...proposals.values()]).catch(
		() => undefined,
	);

const refKey = (ref: Ref) => `${ref.type}/${ref.pk}`;
const pairKey = (a: Ref, b: Ref) => [refKey(a), refKey(b)].sort().join("|");

const validRef = (value: unknown): value is Ref =>
	typeof (value as Ref)?.type === "string" &&
	typeof (value as Ref)?.pk === "string" &&
	!!(value as Ref).type &&
	!!(value as Ref).pk;

const validAttributes = (value: unknown): value is MatchAttribute[] =>
	Array.isArray(value) &&
	value.every(
		(attribute) =>
			typeof attribute?.name === "string" &&
			["text", "exact", "email", "phone"].includes(attribute?.kind) &&
			typeof attribute?.weight === "number" &&
			attribute.weight > 0 &&
			attribute?.fields &&
			typeof attribute.fields === "object",
	);

const readableTypes = async () => {
	const readable = await readabilityFor();
	const types = objectTypes().filter((type) => readable(type.datasetRid));
	const allowed = await Promise.all(
		types.map(async ({ datasetRid }) => rawReadAllowed(datasetRid) && (await authorize(datasetRid)).allowed),
	);
	return types.filter((_, index) => allowed[index]);
};

const typeSummaries = (types: ReturnType<typeof objectTypes>) =>
	types.map((type) => ({
		id: type.id,
		displayName: type.displayName,
		primaryKey: type.primaryKey,
		titleProperty: type.titleProperty,
		fields: type.fields.map((field) => field.name),
	}));

const loadRecords = async (typeIds: string[], readable: ReturnType<typeof objectTypes>) => {
	const types = readable.filter((type) => typeIds.includes(type.id));
	const records: MatchRecord[] = [];
	for (const type of types) {
		const rows = (await rowsOfAsync(type)) as Record<string, string>[];
		for (const row of rows.slice(0, maxRecords)) {
			const pk = row[type.primaryKey];
			if (pk) records.push({ type: type.id, pk, values: row });
		}
	}
	return records;
};

const titleOf = (record: MatchRecord, readable: ReturnType<typeof objectTypes>) => {
	const type = readable.find((candidate) => candidate.id === record.type);
	return (type?.titleProperty && record.values[type.titleProperty]) || record.pk;
};

const candidates = async (body: Record<string, unknown>) => {
	const inline = Array.isArray(body.records) ? (body.records as MatchRecord[]) : null;
	if (inline && !inline.every((record) => validRef(record) && record.values))
		return json({ error: "records need type, pk and values" }, { status: 400 });
	const readable = await readableTypes();
	const summaries = typeSummaries(readable);
	const typeIds = Array.isArray(body.objectTypes)
		? (body.objectTypes as string[])
		: inline
			? [...new Set(inline.map((record) => record.type))]
			: summaries.map((type) => type.id);
	const unknown = inline ? [] : typeIds.filter((id) => !summaries.some((type) => type.id === id));
	if (unknown.length)
		return json({ error: "unknown object types", objectTypes: unknown }, { status: 404 });
	if (body.attributes !== undefined && !validAttributes(body.attributes))
		return json({ error: "attributes need name, kind, weight and fields" }, { status: 400 });
	const threshold = typeof body.threshold === "number" ? body.threshold : 0.85;
	if (threshold < 0 || threshold > 1)
		return json({ error: "threshold must be between 0 and 1" }, { status: 400 });
	const records = inline ?? (await loadRecords(typeIds, readable));
	const attributes =
		(body.attributes as MatchAttribute[] | undefined) ??
		autoAttributes(
			inline
				? typeIds.map((id) => ({
						id,
						primaryKey: "",
						fields: [
							...new Set(
								inline
									.filter((record) => record.type === id)
									.flatMap((record) => Object.keys(record.values)),
							),
						],
					}))
				: summaries.filter((type) => typeIds.includes(type.id)),
		);
	const decided = new Map(
		[...proposals.values()]
			.filter((proposal) => usable(readable, proposal.left, proposal.right))
			.map((proposal) => [pairKey(proposal.left, proposal.right), proposal]),
	);
	const pairs = findDuplicates(records, attributes, threshold).map((pair) => {
		const left = { type: pair.left.type, pk: pair.left.pk };
		const right = { type: pair.right.type, pk: pair.right.pk };
		const proposal = decided.get(pairKey(left, right));
		return {
			left: { ...left, title: inline ? pair.left.pk : titleOf(pair.left, readable) },
			right: { ...right, title: inline ? pair.right.pk : titleOf(pair.right, readable) },
			crossType: left.type !== right.type,
			score: pair.score,
			attributes: pair.attributes,
			proposalId: proposal?.id ?? null,
			status: proposal?.status ?? null,
		};
	});
	return json({ attributes, threshold, recordCount: records.length, pairs });
};

const usable = (types: ReturnType<typeof objectTypes>, ...refs: Ref[]) =>
	refs.every((ref) => types.some((type) => type.id === ref.type));

const createProposal = (body: Record<string, unknown>, readable: ReturnType<typeof objectTypes>) => {
	if (!validRef(body.left) || !validRef(body.right))
		return json({ error: "left and right need type and pk" }, { status: 400 });
	if (!usable(readable, body.left, body.right))
		return json({ error: "unknown object types" }, { status: 404 });
	const left = { type: body.left.type, pk: body.left.pk };
	const right = { type: body.right.type, pk: body.right.pk };
	if (refKey(left) === refKey(right))
		return json({ error: "a record cannot be merged with itself" }, { status: 400 });
	const existing = [...proposals.values()].find(
		(proposal) => pairKey(proposal.left, proposal.right) === pairKey(left, right),
	);
	if (existing) return json(existing);
	const proposal: Proposal = {
		id: `ri.entity-resolution.main.proposal.${randomUUID()}`,
		left,
		right,
		score: typeof body.score === "number" ? body.score : null,
		attributes: Array.isArray(body.attributes)
			? (body.attributes as Proposal["attributes"])
			: [],
		status: "PENDING",
		survivor: null,
		note: typeof body.note === "string" ? body.note : "",
		createdAt: new Date().toISOString(),
		decidedAt: null,
	};
	proposals.set(proposal.id, proposal);
	save();
	return json(proposal, { status: 201 });
};

const decide = (proposal: Proposal, accept: boolean, body: Record<string, unknown>) => {
	if (proposal.status !== "PENDING")
		return json({ error: `proposal is already ${proposal.status.toLowerCase()}` }, { status: 409 });
	const survivor = validRef(body.survivor) ? body.survivor : proposal.left;
	if (accept && ![proposal.left, proposal.right].some((ref) => refKey(ref) === refKey(survivor)))
		return json({ error: "survivor must be one of the two records" }, { status: 400 });
	proposal.status = accept ? "ACCEPTED" : "REJECTED";
	proposal.survivor = accept ? { type: survivor.type, pk: survivor.pk } : null;
	proposal.decidedAt = new Date().toISOString();
	if (typeof body.note === "string") proposal.note = body.note;
	save();
	return json(proposal);
};

export const resolvedEntities = async () => {
	await load();
	return entities();
};

const entities = (readable?: ReturnType<typeof objectTypes>) => {
	const accepted = [...proposals.values()].filter(
		(proposal) =>
			proposal.status === "ACCEPTED" &&
			(!readable || usable(readable, proposal.left, proposal.right)),
	);
	return clusters(
		accepted.map((proposal) => [refKey(proposal.left), refKey(proposal.right)]),
	).map((members) => {
		const survivors = accepted
			.filter((proposal) => members.includes(refKey(proposal.left)))
			.map((proposal) => refKey(proposal.survivor as Ref));
		return {
			id: `ri.entity-resolution.main.entity.${members[0]}`,
			canonical: survivors[0] ?? members[0],
			members: members.map((member) => {
				const slash = member.indexOf("/");
				return { type: member.slice(0, slash), pk: member.slice(slash + 1) };
			}),
		};
	});
};

export default {
	name: "fossantir-entity-resolution",
	prefix,
	async handle(ctx) {
		await load();
		const path = ctx.path.slice(prefix.length) || "/";
		if (path === "/app" && ctx.method === "GET") {
			const file = Bun.file(appFile);
			if (!(await file.exists())) return json({ error: "app not found" }, { status: 404 });
			return new Response(file, { headers: { "content-type": "text/html; charset=utf-8" } });
		}
		if (path === "/object-types" && ctx.method === "GET")
			return json(typeSummaries(await readableTypes()));
		if (path === "/candidates" && ctx.method === "POST")
			return candidates((await ctx.body()) ?? {});
		if (path === "/proposals" && ctx.method === "GET") {
			const status = ctx.url.searchParams.get("status")?.toUpperCase();
			const readable = await readableTypes();
			return json(
				[...proposals.values()].filter(
					(proposal) =>
						(!status || proposal.status === status) &&
						usable(readable, proposal.left, proposal.right),
				),
			);
		}
		if (path === "/proposals" && ctx.method === "POST")
			return createProposal((await ctx.body()) ?? {}, await readableTypes());
		if (path === "/entities" && ctx.method === "GET") return json(entities(await readableTypes()));
		const match = /^\/proposals\/([^/]+)(?:\/(accept|reject))?$/.exec(path);
		if (!match) return json({ error: "not found" }, { status: 404 });
		const proposal = proposals.get(decodeURIComponent(match[1]));
		if (!proposal || !usable(await readableTypes(), proposal.left, proposal.right))
			return json({ error: "proposal not found" }, { status: 404 });
		if (!match[2] && ctx.method === "GET") return json(proposal);
		if (match[2] && ctx.method === "POST")
			return decide(proposal, match[2] === "accept", (await ctx.body()) ?? {});
		return json({ error: "method not allowed" }, { status: 405 });
	},
} satisfies Service;
