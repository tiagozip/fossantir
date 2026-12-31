import { kvGet, kvSet, pg, transaction } from "../db";

export type BoardData = Record<string, unknown>;
export type Board = { id: string; revisionId: number; board: BoardData; configuration: BoardData; security: BoardData; owner: string };
const namespace = "workbench";
export const readBoard = (id: string) => kvGet<Board>(namespace, id);
export const writeBoard = (board: Board) => kvSet(namespace, board.id, board);
export const mutateBoard = (id: string, run: (board: Board) => boolean) => transaction(async () => {
	await pg`select pg_advisory_xact_lock(hashtextextended(${`workbench:${id}`}, 0))`;
	const board = await readBoard(id);
	if (!board) return undefined;
	if (!run(board)) return false;
	board.revisionId++;
	await writeBoard(board);
	return board;
});
