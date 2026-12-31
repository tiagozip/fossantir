import { kvGet, kvSet, migrate, pg } from "../db";
import { invalidArgument } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

const prefix = "/ai-fde/api/notifications";

export default {
	name: "guardian-notifications",
	prefix,
	async handle({ path, method, body }) {
		const action = path.slice(prefix.length);
		if (method !== "POST" || !["/subscribe", "/unsubscribe"].includes(action)) return undefined;
		const repositoryRid = await body();
		if (typeof repositoryRid !== "string" || !repositoryRid.trim()) return invalidArgument("Default:InvalidArgument", { argument: "repositoryRid" });
		const key = JSON.stringify([repositoryRid, currentUser().id]);
		await migrate();
		if (action === "/subscribe") await kvSet("guardian-subscriptions", key, { repositoryRid, userId: currentUser().id });
		else await pg`delete from kv where namespace = 'guardian-subscriptions' and key = ${key}`;
		return json({});
	},
} satisfies Service;

export const isSubscribed = async (repositoryRid: string, userId: string) => Boolean(await kvGet("guardian-subscriptions", JSON.stringify([repositoryRid, userId])));
