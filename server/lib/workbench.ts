import { currentUser } from "./current-user";
import { pg } from "../db";
import { json, type Ctx } from "../router";
import { mutateBoard, readBoard, writeBoard, type Board, type BoardData } from "./workbench-store";

const base = "/ai-fde/api";
const record = (value: unknown): BoardData => value && typeof value === "object" && !Array.isArray(value) ? value as BoardData : {};
const denied = () => json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, { status: 403 });
const missing = (id: string) => json({ errorCode: "NOT_FOUND", errorName: "Workbench:BoardNotFound", parameters: { id } }, { status: 404 });
const view = (board: Board) => ({ id: board.id, revisionId: board.revisionId, board: board.board, configuration: board.configuration });
const canEdit = (board: Board) => currentUser().isAdmin || board.owner === currentUser().id;

export const workbenchRoute = async ({ path, method, body }: Ctx) => {
	if (!path.startsWith(base) || method !== "PUT" && method !== "GET") return undefined;
	const action = path.slice(base.length);
	if (!["/create-boards", "/load-boards", "/copy-board", "/apply-operations", "/set-board-configuration", "/execute-checklist-outcome", "/load-board-membership", "/get-service-metadata"].includes(action)) return undefined;
	const input = method === "PUT" ? record(await body()) : {};
	if (method === "GET" && action === "/get-service-metadata") {
		const rows = await pg`select count(*)::int as count from kv where namespace = 'workbench'`;
		return json({ service: "workbench", boardCount: rows[0].count });
	}
	if (method !== "PUT") return undefined;
	if (action === "/create-boards") {
		const requests = Array.isArray(input.requests) ? input.requests : [];
		if (!requests.length || requests.some((request) => Object.keys(record(record(request).operation)).length === 0)) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, { status: 400 });
		const boards = [];
		for (const raw of requests) {
			const request = record(raw);
			const id = `ri.workbench.main.board.${crypto.randomUUID()}`;
			const operation = record(request.operation);
			const content = operation.type ? record(operation[String(operation.type)]) : operation;
			const board: Board = { id, revisionId: 0, board: structuredClone(content), configuration: {}, security: record(request.security), owner: currentUser().id };
			await writeBoard(board);
			boards.push(view(board));
		}
		return json({ boards });
	}
	if (action === "/load-boards") {
		const ids = Array.isArray(input.boards) ? input.boards.map(String) : [];
		const boards: Record<string, unknown> = {};
		for (const id of ids) {
			const board = await readBoard(id);
			if (board && canEdit(board)) boards[id] = view(board);
		}
		return json({ boards });
	}
	if (action === "/load-board-membership") {
		const ids = Array.isArray(input.boards) ? input.boards.map(String) : typeof input.boardGid === "string" ? [input.boardGid] : [];
		const membership: Record<string, unknown> = {};
		for (const id of ids) {
			const board = await readBoard(id);
			membership[id] = board ? { canView: canEdit(board), canEdit: canEdit(board), isOwner: board.owner === currentUser().id } : { canView: false, canEdit: false, isOwner: false };
		}
		return json({ membership });
	}
	if (action === "/copy-board") {
		const sourceId = String(input.id ?? input.boardGid ?? input.sourceBoardGid ?? "");
		const source = await readBoard(sourceId);
		if (!source) return missing(sourceId);
		if (!canEdit(source)) return denied();
		const id = `ri.workbench.main.board.${crypto.randomUUID()}`;
		const copy: Board = { ...structuredClone(source), id, revisionId: 0, owner: currentUser().id };
		await writeBoard(copy);
		return json(view(copy));
	}
	const id = String(input.id ?? input.boardGid ?? "");
	const existing = await readBoard(id);
	if (!existing) return missing(id);
	if (!canEdit(existing)) return denied();
	if (action === "/apply-operations") {
		if (input.baseRevisionId != null && Number(input.baseRevisionId) !== existing.revisionId) return json({ errorCode: "CONFLICT", errorName: "Workbench:RevisionMismatch" }, { status: 409 });
		const operations = Array.isArray(input.operations) ? input.operations.map(record) : [];
		if (!operations.length || operations.some((operation) => !["setBoardSource", "setTitle", "setDescription"].includes(String(operation.type)))) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, { status: 400 });
		const board = await mutateBoard(id, (current) => {
			if (input.baseRevisionId != null && Number(input.baseRevisionId) !== current.revisionId) return false;
			for (const operation of operations) Object.assign(current.board, record(operation[String(operation.type)]));
			return true;
		});
		if (board === false) return json({ errorCode: "CONFLICT", errorName: "Workbench:RevisionMismatch" }, { status: 409 });
		if (!board) return missing(id);
		return json(view(board));
	}
	if (action === "/execute-checklist-outcome") {
		const { outcomeId, itemId } = input;
		if (typeof outcomeId !== "string" || !outcomeId || typeof itemId !== "string" || !itemId)
			return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
		const board = await mutateBoard(id, (current) => {
			const outcomes = record(current.configuration.outcomes);
			if (!Object.hasOwn(outcomes, outcomeId)) return false;
			const outcome = record(outcomes[outcomeId]);
			const states = record(current.configuration.states);
			const target = outcome.targetState;
			if (typeof target !== "string" || !Object.hasOwn(states, target)) return false;
			const itemStates = record(current.board.itemStates);
			if (typeof outcome.sourceState === "string" && (!Object.hasOwn(itemStates, itemId) || itemStates[itemId] !== outcome.sourceState)) return false;
			current.board.itemStates = { ...itemStates, [itemId]: target };
			return true;
		});
		if (board === false) return json({ errorCode: "CONFLICT", errorName: "Workbench:ChecklistOutcomeNotApplicable" }, 409);
		if (!board) return missing(id);
		return json(view(board));
	}
	if (action === "/set-board-configuration") {
		const board = await mutateBoard(id, (current) => { current.configuration = Object.fromEntries(Object.entries(input).filter(([key]) => key !== "boardGid" && key !== "id")); return true; });
		if (!board) return missing(id);
		return json(view(board));
	}
	return undefined;
};
