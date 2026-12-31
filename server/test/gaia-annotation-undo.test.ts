import { expect, test } from "bun:test";
import { undoAnnotationRemoval } from "../../web/gotham/gaia-annotation-undo";
import { restoreMapAnnotations } from "../../web/gotham/gaia-content";

test("undo restores the original annotation order without rolling back additions or edits", () => {
	const [point, second, added] = restoreMapAnnotations(["a", "b", "c"].map(id => ({ id, kind: "point", coords: [[4, 52]], label: id, color: "orange" })));
	if (!point || !second || !added) throw new Error("Missing annotations");
	const before = [point, second];
	const edited = { ...second, label: "Updated" };
	expect(undoAnnotationRemoval([second], before, [point])).toEqual(before);
	expect(undoAnnotationRemoval([edited, added], before, [point])).toEqual([point, edited, added]);
	expect(undoAnnotationRemoval([added], before, before)).toEqual([...before, added]);
});
