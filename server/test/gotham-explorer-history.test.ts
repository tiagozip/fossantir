import { expect, test } from "bun:test";
import { rememberExplorerPath } from "../../web/gotham/explorer-history";
import type { Step } from "../../web/gotham/explorer-path";

test("only the five most recent paths remain undoable", () => {
	const paths = Array.from({ length: 7 }, (_, i): Step[] => [{ kind: "keyword", text: String(i) }]);
	const retained = paths.reduce(rememberExplorerPath, [] as Step[][]);
	expect(retained).toEqual(paths.slice(2));
	expect(rememberExplorerPath(retained.slice(0, -2), paths[0])).toEqual([paths[2], paths[3], paths[4], paths[0]]);
});
