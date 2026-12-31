import { kvGet, kvSet, migrate, pg, transaction } from "../db";

type Json = Record<string, any>;
type EntityLocation = {
	projectRid?: string;
	packageRid?: string;
	publicProject: boolean;
};
type ProjectState = {
	entities: Record<string, EntityLocation>;
	packages: Record<string, string[]>;
};
const load = async (): Promise<ProjectState> =>
	(await kvGet<ProjectState>("ontology-permissions", "projects")) ?? {
		entities: {},
		packages: {},
	};
const changeProjects = async <T>(change: (state: ProjectState) => T) => {
	await migrate();
	return transaction(async () => {
		await pg`select pg_advisory_xact_lock(hashtext('ontology-permissions/projects'))`;
		const state = await load();
		const result = change(state);
		await kvSet("ontology-permissions", "projects", state);
		return result;
	});
};

export const entityRids = (input: unknown): string[] => {
	if (typeof input === "string") return input.startsWith("ri.") ? [input] : [];
	if (Array.isArray(input)) return [...new Set(input.flatMap(entityRids))];
	if (!input || typeof input !== "object") return [];
	const value = input as Json;
	if (typeof value.type === "string" && typeof value[value.type] === "string")
		return entityRids(value[value.type]);
	if (typeof value.rid === "string") return entityRids(value.rid);
	return [
		...new Set(
			Object.entries(value)
				.filter(([key]) => !/project|branch|marking/i.test(key))
				.flatMap(([, child]) => entityRids(child)),
		),
	];
};

export const locationFor = async (rid: string) => (await load()).entities[rid];
export const packageMembers = async (rid: string) =>
	(await load()).packages[rid] ?? [];

export const moveEntities = (
	destinations: Record<string, string[]>,
	migration = false,
) =>
	changeProjects((state) => {
		for (const [projectRid, rids] of Object.entries(destinations)) {
			for (const rid of rids)
				state.entities[rid] = {
					...state.entities[rid],
					projectRid,
					publicProject: true,
				};
		}
		if (!migration)
			return { movedEntityRids: Object.values(destinations).flat() };
		return {
			migrationResults: Object.fromEntries(
				Object.entries(destinations).map(([projectRid, rids]) => [
					projectRid,
					{ type: "success", success: { entityRids: rids } },
				]),
			),
		};
	});

export const migrationStatus = async (rids: string[]) => {
	const state = await load();
	return {
		migrationStatus: Object.fromEntries(
			rids.map((rid) => [
				rid,
				state.entities[rid]?.projectRid
					? { status: "MIGRATED", projectRid: state.entities[rid].projectRid }
					: { status: "NOT_MIGRATED" },
			]),
		),
	};
};

export const updatePackage = (rid: string, request: Json) =>
	changeProjects((state) => {
		const members = new Set(state.packages[rid] ?? []);
		for (const entity of entityRids(request.entitiesToRemove)) {
			members.delete(entity);
			if (state.entities[entity]?.packageRid === rid)
				delete state.entities[entity].packageRid;
		}
		for (const entity of entityRids(request.entitiesToAdd)) {
			const old = state.entities[entity]?.packageRid;
			if (old && old !== rid)
				state.packages[old] = (state.packages[old] ?? []).filter(
					(item) => item !== entity,
				);
			members.add(entity);
			state.entities[entity] = {
				...(state.entities[entity] ?? { publicProject: false }),
				packageRid: rid,
			};
		}
		state.packages[rid] = [...members];
		return { entityRids: [...members] };
	});

export const revertPublic = (request: Json) =>
	changeProjects((state) => {
		const revertedEntityRids = entityRids(request).filter(
			(rid) => state.entities[rid]?.publicProject,
		);
		for (const rid of revertedEntityRids)
			state.entities[rid].publicProject = false;
		return { revertedEntityRids };
	});
