import type { Page } from "playwright";

export const pauseSoon = async (page: Page, aheadMs = 1000) => {
	for (let attempt = 0; ; attempt++) {
		const now = await page.evaluate(() => Date.now());
		try {
			await page.clock.pauseAt(new Date(now + aheadMs * (attempt + 1)));
			return;
		} catch (error) {
			if (attempt >= 4 || !String((error as Error).message).includes("fast-forward to the past")) throw error;
		}
	}
};
