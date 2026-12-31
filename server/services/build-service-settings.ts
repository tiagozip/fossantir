import { kvGet } from "../db";
import { json, type Service } from "../router";

export default {
	name: "build-service-settings",
	prefix: "/build2/api/settings",
	async handle(ctx) {
		if (ctx.method !== "POST" || ctx.path !== `${this.prefix}/info`) return undefined;
		const request = await ctx.body();
		if (!Array.isArray(request?.attributes)) return json({ errorCode: "INVALID_ARGUMENT", errorName: "BuildServiceSettings:InvalidAttributes" }, 400);
		const settings = (await kvGet<{ maxRunJobAttempts?: number; jobCheckFrequency?: number }>("build2", "settings")) ?? {};
		return json({
			...(request.attributes.includes("MAX_JOB_ATTEMPS") && { maxRunJobAttempts: settings.maxRunJobAttempts ?? 1 }),
			...(request.attributes.includes("JOB_CHECK_FREQUENCY") && { jobCheckFrequency: settings.jobCheckFrequency ?? 1000 }),
		});
	},
} satisfies Service;
