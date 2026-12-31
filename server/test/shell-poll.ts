import type { Page } from "playwright";

export const holdShellPoll = (page: Page) =>
	page.addInitScript(() => {
		const original = window.setInterval.bind(window);
		window.setInterval = ((handler: TimerHandler, delay?: number, ...args: unknown[]) => (delay === 30000 ? 0 : original(handler, delay, ...args))) as typeof window.setInterval;
	});
