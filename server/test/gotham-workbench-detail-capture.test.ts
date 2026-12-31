import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { captureWorkbenchDetail } from "../../scripts/capture-gotham-workbench-detail";

test("captures the unselected Workbench board and both detail tabs at native reference dimensions", async () => {
	const dir = await mkdtemp(join(tmpdir(), "wb-detail-capture-"));
	try {
		const manifest = await captureWorkbenchDetail(dir);
		expect(manifest.panelCssBounds).toEqual({ x: 1038, y: 70, width: 466, height: 770 });
		expect(manifest.fontWeights).toEqual([400, 600, 700]);
		expect(JSON.parse(await readFile(join(dir, "manifest.json"), "utf8"))).toEqual(manifest);
		const board = await readFile(join(dir, "board.png"));
		const checklist = await readFile(join(dir, "checklist.png"));
		const activity = await readFile(join(dir, "activity.png"));
		for (const image of [board, checklist, activity]) {
			expect(image.readUInt32BE(16)).toBe(2256);
			expect(image.readUInt32BE(20)).toBe(1260);
		}
		expect(board.equals(checklist)).toBe(false);
		expect(checklist.equals(activity)).toBe(false);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});
