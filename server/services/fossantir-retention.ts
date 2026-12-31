import { recordAudit } from "../lib/audit";
import { currentUser } from "../lib/current-user";
import { startRetentionSweeper, sweepRetentionPolicies } from "../lib/retention";
import { json, type Service } from "../router";

const prefix = "/fossantir/api/retention";

export const runSweep = async (
	options: { dryRun?: boolean; referenceTime?: Date; actor?: string } = {},
) => {
	const result = sweepRetentionPolicies(options.referenceTime, {
		dryRun: options.dryRun,
	});
	if (!options.dryRun && result.removedTransactions.length > 0)
		await recordAudit({
			action: "retention.sweep",
			outcome: "success",
			method: "POST",
			path: prefix,
			detail: {
				trigger: options.actor ?? "timer",
				removedTransactions: result.removedTransactions,
			},
		}).catch(() => undefined);
	return result;
};

startRetentionSweeper();

export default {
	name: "fossantir-retention",
	prefix,
	async handle(ctx) {
		const path = ctx.path.slice(prefix.length).replace(/\/$/, "");
		if (path !== "/sweep") return undefined;
		if (ctx.method !== "POST")
			return json(
				{ error: "Method not allowed" },
				{ status: 405, headers: { allow: "POST" } },
			);
		const user = currentUser();
		if (!user.isAdmin)
			return json(
				{
					errorCode: "PERMISSION_DENIED",
					errorName: "Default:PermissionDenied",
					parameters: { reason: "only admins can sweep retention policies" },
				},
				{ status: 403 },
			);
		const body = (await ctx.body()) ?? {};
		const referenceTime =
			body.referenceTime === undefined
				? undefined
				: new Date(String(body.referenceTime));
		if (referenceTime && Number.isNaN(referenceTime.getTime()))
			return json({ error: "referenceTime must be a date" }, { status: 400 });
		const result = await runSweep({
			dryRun: body.dryRun === true,
			referenceTime,
			actor: user.id,
		});
		return json({ dryRun: body.dryRun === true, ...result });
	},
} satisfies Service;
