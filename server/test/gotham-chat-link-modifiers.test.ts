import { expect, test } from "bun:test";
import { openInApp } from "../../web/gotham/chat-text";

const origin = "https://chat.example";
const navigations: string[] = [];

const click = (init: Partial<{ button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }>) => {
	let prevented = false;
	return {
		event: { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...init, preventDefault: () => { prevented = true; } },
		get prevented() {
			return prevented;
		},
	};
};

const run = (href: string, init: Parameters<typeof click>[0]) => {
	const probe = click(init);
	openInApp(href, probe.event as unknown as React.MouseEvent);
	return probe.prevented;
};

const withLocation = <T,>(body: () => T) => {
	const globals = globalThis as unknown as { location?: { origin: string; href: string }; history?: unknown; dispatchEvent?: unknown; PopStateEvent?: unknown };
	const previous = { location: globals.location, history: globals.history, dispatchEvent: globals.dispatchEvent, PopStateEvent: globals.PopStateEvent };
	globals.location = { origin, href: `${origin}/workspace/gothamChatApp?channel=general` };
	globals.history = { pushState: (_s: unknown, _t: unknown, path: string) => navigations.push(path) };
	globals.dispatchEvent = () => true;
	globals.PopStateEvent = class {};
	try {
		return body();
	} finally {
		globals.location = previous.location;
		globals.history = previous.history;
		globals.dispatchEvent = previous.dispatchEvent;
		globals.PopStateEvent = previous.PopStateEvent;
	}
};

test("a plain left click on a same-origin chat link navigates in place", () => {
	withLocation(() => {
		navigations.length = 0;
		expect(run("/workspace/dossier?object=map_points/p-1", {})).toBe(true);
		expect(navigations).toEqual(["/workspace/dossier?object=map_points/p-1"]);
	});
});

test("modified and middle clicks leave the browser to open a same-origin chat link", () => {
	withLocation(() => {
		for (const init of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }, { button: 2 }]) {
			navigations.length = 0;
			expect(run("/workspace/dossier?object=map_points/p-1", init)).toBe(false);
			expect(navigations).toEqual([]);
		}
	});
});

test("an external link is never handled in place", () => {
	withLocation(() => {
		navigations.length = 0;
		expect(run("https://elsewhere.example/page", {})).toBe(false);
		expect(run("mailto:someone@example.com", {})).toBe(false);
		expect(navigations).toEqual([]);
	});
});
