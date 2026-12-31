import { createHash } from "node:crypto";
import { currentUser } from "../lib/current-user";
import { persistentMap } from "../lib/persistent-state";
import { json, type Ctx } from "../router";
import { countExportObjects } from "./object-set-service";

type Matrix = Record<string, unknown>;
type StoredMatrix = { matrix: Matrix; revisionId: number; security?: unknown; ownerId?: string };
const { map: matrices, save } = await persistentMap<string, StoredMatrix>("kairos", "matrices");
const canonical = (value: unknown): string => {
	if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
	if (value && typeof value === "object") return `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
	return JSON.stringify(value);
};
const digest = (value: unknown) => createHash("sha256").update(canonical(value)).digest("hex");
const notFound = (id: string) => json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound", errorInstanceId: crypto.randomUUID(), parameters: { id } }, 404);
const usable = (found: StoredMatrix | undefined) => {
	if (!found) return undefined;
	const user = currentUser();
	return user.isAdmin || found.ownerId === user.id ? found : undefined;
};
const idOf = (input: Record<string, unknown>) => String(input.matrixGid ?? input.id ?? input.sourceMatrixGid ?? input.matrixId ?? "");

export const kairosRoute = async (ctx: Ctx) => {
	const rest = ctx.path.slice("/ai-fde/api".length);
	if (!["/apply-matrix-operations", "/copy-matrix", "/create-matrix", "/load-matrix", "/materialize", "/materialize-object-set", "/materialize-with-hash"].includes(rest)) return undefined;
	if (ctx.method !== (rest === "/copy-matrix" ? "POST" : "PUT")) return undefined;
	const input = await ctx.body();
	const request = input && typeof input === "object" ? input as Record<string, unknown> : {};
	if (rest === "/create-matrix") {
		const id = `ri.kairos.main.matrix.${crypto.randomUUID()}`;
		const operation = request.operation && typeof request.operation === "object" ? request.operation as Matrix : {};
		matrices.set(id, { matrix: operation, revisionId: 1, security: request.security, ownerId: currentUser().id });
		await save();
		return json({ id });
	}
	if (rest === "/load-matrix") {
		const id = idOf(request);
		const found = usable(matrices.get(id));
		return found ? json({ matrix: found.matrix, revisionId: found.revisionId }) : notFound(id);
	}
	if (rest === "/copy-matrix") {
		const sourceId = idOf(request);
		const source = usable(matrices.get(sourceId));
		if (!source) return notFound(sourceId);
		const id = `ri.kairos.main.matrix.${crypto.randomUUID()}`;
		const matrix = structuredClone(source.matrix);
		if (typeof request.title === "string") matrix.title = request.title;
		matrices.set(id, { matrix, revisionId: 1, security: source.security, ownerId: currentUser().id });
		await save();
		return json({ id });
	}
	if (rest === "/apply-matrix-operations") {
		const id = idOf(request);
		const found = usable(matrices.get(id));
		if (!found) return notFound(id);
		if (request.baseRevisionId !== undefined && request.baseRevisionId !== found.revisionId)
			return json({ errorCode: "CONFLICT", errorName: "Default:Conflict", errorInstanceId: crypto.randomUUID(), parameters: { expectedRevisionId: found.revisionId, providedRevisionId: request.baseRevisionId } }, 409);
		const operations = Array.isArray(request.operations) ? request.operations : [];
		for (const operation of operations) {
			if (!operation || typeof operation !== "object") continue;
			const typed = operation as Record<string, unknown>;
			if (typed.type === "setMatrixState" && typed.setMatrixState && typeof typed.setMatrixState === "object") found.matrix = { ...found.matrix, ...(typed.setMatrixState as Matrix) };
			else if (typed.type === "setTitle" && typeof (typed.setTitle as { title?: unknown })?.title === "string") found.matrix.title = (typed.setTitle as { title: string }).title;
		}
		found.revisionId += 1;
		await save();
		return json({ revisionId: found.revisionId });
	}
	if (rest === "/materialize-object-set") {
		const definition = request.objectSet ?? request.definition ?? request;
		return json({ objectSet: definition, totalObjects: await countExportObjects(definition), hash: digest(definition) });
	}
	const id = idOf(request);
	const found = usable(matrices.get(id));
	if (id && !found) return notFound(id);
	const matrix = found?.matrix ?? (request.matrix && typeof request.matrix === "object" ? request.matrix as Matrix : request);
	const materialized = structuredClone(matrix);
	if (rest === "/materialize-with-hash") return json({ matrix: materialized, hash: digest(materialized) });
	return json({ matrix: materialized });
};
