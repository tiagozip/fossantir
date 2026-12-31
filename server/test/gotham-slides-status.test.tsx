import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { SlidesStatus, SLIDES_SAVE_ERROR } from "../../web/gotham/slides-status";

test("save failures announce a retry action without displaying saved status", () => {
	const html = renderToStaticMarkup(<SlidesStatus status={SLIDES_SAVE_ERROR} onRetry={() => {}} />);
	expect(html).toContain('role="alert"');
	expect(html).toContain("Could not save changes.");
	expect(html).toContain("Retry Save");
	expect(html).not.toContain("Saved at");
});

test("successful and unsaved status announce without a retry action", () => {
	for (const status of ["Saved at 10:45", "You have unsaved changes."]) {
		const html = renderToStaticMarkup(<SlidesStatus status={status} onRetry={() => {}} />);
		expect(html).toContain("<output");
		expect(html).toContain(status);
		expect(html).not.toContain("Retry Save");
	}
	expect(renderToStaticMarkup(<SlidesStatus status="" onRetry={() => {}} />)).toBe("");
});

test("action failures announce as alerts while neutral notices stay status output", () => {
	for (const status of ["Could not export deck. Try again.", "Could not delete deck. Try again.", "Some objects could not be added to the deck.", "The slide you dropped onto was removed."]) {
		const html = renderToStaticMarkup(<SlidesStatus status={status} onRetry={() => {}} />);
		expect(html).toContain('role="alert"');
		expect(html).toContain("gx-sl-status-error");
		expect(html).not.toContain("<output");
	}
	for (const status of ["Link copied", "Saved at 10:45"]) {
		const html = renderToStaticMarkup(<SlidesStatus status={status} onRetry={() => {}} />);
		expect(html).toContain("<output");
		expect(html).not.toContain('role="alert"');
	}
});
